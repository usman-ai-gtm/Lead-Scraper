import { NextResponse } from "next/server";
import {
  verifyStrictWhatsAppOwner,
  getWaVerifySql,
  recomputeWaBatchStats,
  logWaVerificationEvent,
} from "@/lib/whatsapp-verify-auth";
import {
  executeWhatsAppSingleVerification,
  WaProviderKey,
} from "@/lib/whatsapp-verify-providers";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const auth = await verifyStrictWhatsAppOwner(req, { isWorkerRequest: true });
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getWaVerifySql()!;
  const url = new URL(req.url);
  const workerStatus = String(url.searchParams.get("worker_status") || "IDLE").slice(0, 40);
  const workerId = String(url.searchParams.get("worker_id") || "win-wa-worker").slice(0, 80);
  const activeConc = Math.max(0, Number(url.searchParams.get("active_concurrency") || 0));
  const batchIdParam = url.searchParams.get("batch_id");

  await sql.query(
    `INSERT INTO wa_verify_worker_status (owner_user_id, token_version, worker_status, active_worker_id, active_concurrency, last_heartbeat_at, updated_at)
     VALUES ($1, 1, $2, $3, $4, NOW(), NOW())
     ON CONFLICT (owner_user_id) DO UPDATE SET
       worker_status = EXCLUDED.worker_status,
       active_worker_id = EXCLUDED.active_worker_id,
       active_concurrency = EXCLUDED.active_concurrency,
       last_heartbeat_at = NOW(),
       updated_at = NOW()`,
    [auth.ownerUser.id, workerStatus, workerId, activeConc]
  );

  const batches = batchIdParam
    ? await sql.query(
        "SELECT * FROM wa_verification_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
        [batchIdParam, auth.ownerUser.id]
      )
    : await sql.query(
        "SELECT * FROM wa_verification_batches WHERE owner_user_id = $1 AND status = 'RUNNING' ORDER BY updated_at DESC LIMIT 1",
        [auth.ownerUser.id]
      );

  const batch = batches?.[0] || null;
  if (!batch || batch.status !== "RUNNING") {
    return NextResponse.json({ connected: true, active: false, batch });
  }

  await sql.query(
    "UPDATE wa_verify_worker_status SET active_batch_id = $2, updated_at = NOW() WHERE owner_user_id = $1",
    [auth.ownerUser.id, batch.id]
  );

  return NextResponse.json({ connected: true, active: true, batch });
}

export async function POST(req: Request) {
  const auth = await verifyStrictWhatsAppOwner(req, { isWorkerRequest: true });
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON body" }, { status: 400 });
  }

  const sql = getWaVerifySql()!;
  const ownerId = auth.ownerUser.id;
  const action = String(body.action || "heartbeat").trim();
  const workerId = String(body.worker_id || "win-wa-worker").slice(0, 80);

  if (action === "heartbeat") {
    const wStatus = String(body.worker_status || "CONNECTED").slice(0, 40);
    const errMsg = body.error ? String(body.error).slice(0, 500) : null;
    await sql.query(
      `INSERT INTO wa_verify_worker_status (
         owner_user_id, token_version, worker_status, active_batch_id, active_worker_id,
         active_concurrency, last_heartbeat_at, last_error, updated_at
       ) VALUES ($1, 1, $2, $3, $4, $5, NOW(), $6, NOW())
       ON CONFLICT (owner_user_id) DO UPDATE SET
         worker_status = EXCLUDED.worker_status,
         active_batch_id = COALESCE(EXCLUDED.active_batch_id, wa_verify_worker_status.active_batch_id),
         active_worker_id = EXCLUDED.active_worker_id,
         active_concurrency = EXCLUDED.active_concurrency,
         last_heartbeat_at = NOW(),
         last_error = EXCLUDED.last_error,
         updated_at = NOW()`,
      [ownerId, wStatus, body.batch_id || null, workerId, Math.max(0, Number(body.active_concurrency || 0)), errMsg]
    );
    return NextResponse.json({ ok: true });
  }

  const batchId = String(body.batch_id || "").trim();
  if (!batchId) {
    return NextResponse.json({ detail: "batch_id is required" }, { status: 400 });
  }

  const batchRows = await sql.query(
    "SELECT * FROM wa_verification_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [batchId, ownerId]
  );
  if (!batchRows || batchRows.length === 0) {
    return NextResponse.json({ detail: "Batch not found" }, { status: 404 });
  }
  const batch = batchRows[0];

  if (action === "claim") {
    if (batch.status !== "RUNNING") {
      return NextResponse.json({ claimed: [], stopped: true, batch });
    }

    // Recover stale locks left by sudden restarts / disconnections (> 2 minutes old)
    await sql.query(
      `UPDATE wa_verification_records
       SET job_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL, updated_at = NOW()
       WHERE batch_id = $1 AND job_status = 'PROCESSING' AND locked_at < NOW() - INTERVAL '2 minutes'`,
      [batchId]
    );

    const limit = Math.max(1, Math.min(25, Number(body.limit || batch.batch_size || 10)));
    const selectedOnly = String(batch.checkpoint_json?.selected_only || "false") === "true";
    const statusFilterSql = selectedOnly ? "job_status = 'QUEUED'" : "job_status IN ('PENDING', 'QUEUED')";
    // Order QUEUED first, and duplicate_of_record_id NULLS FIRST so canonical numbers run before duplicates
    const claimed = await sql.query(
      `WITH cte AS (
         SELECT id
         FROM wa_verification_records
         WHERE batch_id = $1
           AND owner_user_id = $2
           AND ${statusFilterSql}
         ORDER BY CASE WHEN job_status = 'QUEUED' THEN 0 ELSE 1 END ASC,
                  CASE WHEN duplicate_of_record_id IS NULL THEN 0 ELSE 1 END ASC,
                  id ASC
         LIMIT $3
         FOR UPDATE SKIP LOCKED
       )
       UPDATE wa_verification_records r
       SET job_status = 'PROCESSING',
           worker_lock_id = $4,
           locked_at = NOW(),
           last_attempt_at = NOW(),
           updated_at = NOW()
       FROM cte
       WHERE r.id = cte.id
       RETURNING r.id, r.batch_id, r.original_phone, r.normalized_phone, r.country, r.website,
                 r.business_name, r.is_duplicate, r.duplicate_of_record_id`,
      [batchId, ownerId, limit, workerId]
    );

    return NextResponse.json({
      claimed: claimed || [],
      stopped: false,
      batch,
    });
  }

  if (action === "release") {
    await sql.query(
      `UPDATE wa_verification_records
       SET job_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL, updated_at = NOW()
       WHERE batch_id = $1 AND worker_lock_id = $2 AND job_status = 'PROCESSING'`,
      [batchId, workerId]
    );
    await recomputeWaBatchStats(sql, batchId);
    return NextResponse.json({ released: true });
  }

  if (action === "verify_and_save") {
    const items: Array<{ record_id: number; website_signal?: any }> = Array.isArray(body.items)
      ? body.items
      : [];
    if (items.length === 0) {
      return NextResponse.json({ detail: "items array is required" }, { status: 400 });
    }

    const providerKey = (batch.verification_provider || "e164_numbering_intel") as WaProviderKey;
    const processedResults: any[] = [];
    let haltedByControl = false;

    for (const entry of items) {
      // Check real-time Pause / Stop status before each item
      const liveBatchRows = await sql.query(
        "SELECT status FROM wa_verification_batches WHERE id = $1 LIMIT 1",
        [batchId]
      );
      const liveStatus = String(liveBatchRows?.[0]?.status || "");
      if (liveStatus !== "RUNNING") {
        haltedByControl = true;
        // Release remaining locked items of this worker cleanly
        await sql.query(
          `UPDATE wa_verification_records
           SET job_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL, updated_at = NOW()
           WHERE batch_id = $1 AND worker_lock_id = $2 AND job_status = 'PROCESSING'`,
          [batchId, workerId]
        );
        break;
      }

      const recRows = await sql.query(
        "SELECT * FROM wa_verification_records WHERE id = $1 AND batch_id = $2 AND owner_user_id = $3 LIMIT 1",
        [Number(entry.record_id), batchId, ownerId]
      );
      const rec = recRows?.[0];
      if (!rec) continue;

      let outStatus = "UNKNOWN";
      let verMethod = "";
      let verProvider = providerKey;
      let confidence = "";
      let providerRef: string | null = null;
      let errDetails: string | null = null;
      let verifiedAt = new Date().toISOString();
      let bp: any = {
        display_name: null,
        description: null,
        category: null,
        website: null,
        email: null,
        address: null,
        profile_picture_url: null,
        profile_picture_status: "Profile Picture Not Available Through Authorized Sources.",
        profile_source: null,
        profile_retrieved_at: null,
      };
      let evidenceJson: Record<string, any> = {};

      // Check duplicate canonical parent record first to preserve relationships & avoid duplicate provider calls!
      let copiedFromCanonical = false;
      if (rec.is_duplicate && rec.duplicate_of_record_id) {
        const masterRows = await sql.query(
          `SELECT * FROM wa_verification_records
           WHERE id = $1 AND owner_user_id = $2 AND job_status = 'COMPLETED'
             AND whatsapp_status != 'PENDING' AND verification_provider = $3
           LIMIT 1`,
          [rec.duplicate_of_record_id, ownerId, providerKey]
        );
        const m = masterRows?.[0];
        if (m) {
          copiedFromCanonical = true;
          outStatus = m.whatsapp_status;
          verMethod = `${m.verification_method || providerKey} (Deduplicated Match #${m.id})`;
          verProvider = m.verification_provider;
          confidence = m.confidence_classification;
          providerRef = m.provider_reference;
          errDetails = m.error_details;
          verifiedAt = m.verified_at || verifiedAt;
          bp = {
            display_name: m.wa_business_display_name,
            description: m.wa_business_description,
            category: m.wa_business_category,
            website: m.wa_business_website,
            email: m.wa_business_email,
            address: m.wa_business_address,
            profile_picture_url: m.wa_profile_picture_url,
            profile_picture_status: m.wa_profile_picture_status,
            profile_source: m.wa_profile_source,
            profile_retrieved_at: m.wa_profile_retrieved_at,
          };
          evidenceJson = {
            ...(m.verification_evidence_json || {}),
            deduplicated_from_record_id: m.id,
          };
        }
      }

      if (!copiedFromCanonical) {
        const res = await executeWhatsAppSingleVerification({
          rawPhone: rec.original_phone,
          explicitCountry: rec.country || rec.country_iso || null,
          providerKey,
          website: entry.website_signal ? null : rec.website,
          checkWebsiteSignal: !entry.website_signal && Boolean(rec.website),
        });
        outStatus = res.whatsapp_status;
        verMethod = res.verification_method;
        verProvider = res.verification_provider;
        confidence = res.confidence_classification;
        providerRef = res.provider_reference;
        errDetails = res.error_details;
        verifiedAt = res.verified_at;
        bp = res.business_profile;
        evidenceJson = {
          ...(res.evidence_json || {}),
          ...(entry.website_signal ? { website_signal: entry.website_signal } : {}),
        };
        if (entry.website_signal?.matchingNumber && outStatus === "UNKNOWN") {
          confidence = "PUBLIC_WEBSITE_WA_SIGNAL";
          verMethod = `${verMethod} + Local Website wa.me Signal`;
        }
      }

      const finalJobStatus = outStatus === "VERIFICATION_FAILED" ? "FAILED" : "COMPLETED";
      await sql.query(
        `UPDATE wa_verification_records
         SET whatsapp_status = $2,
             job_status = $3,
             verification_method = $4,
             verification_provider = $5,
             verified_at = $6::timestamptz,
             provider_reference = $7,
             confidence_classification = $8,
             error_details = $9,
             attempt_count = attempt_count + 1,
             worker_lock_id = NULL,
             locked_at = NULL,
             wa_business_display_name = $10,
             wa_business_description = $11,
             wa_business_category = $12,
             wa_business_website = $13,
             wa_business_email = $14,
             wa_business_address = $15,
             wa_profile_picture_url = $16,
             wa_profile_picture_status = $17,
             wa_profile_source = $18,
             wa_profile_retrieved_at = $19::timestamptz,
             verification_evidence_json = $20::jsonb,
             updated_at = NOW()
         WHERE id = $1`,
        [
          rec.id,
          outStatus,
          finalJobStatus,
          verMethod,
          verProvider,
          verifiedAt,
          providerRef,
          confidence,
          errDetails,
          bp.display_name,
          bp.description,
          bp.category,
          bp.website,
          bp.email,
          bp.address,
          bp.profile_picture_url,
          bp.profile_picture_status || "Profile Picture Not Available Through Authorized Sources.",
          bp.profile_source,
          bp.profile_retrieved_at,
          JSON.stringify(evidenceJson),
        ]
      );

      await sql.query(
        `UPDATE wa_verification_batches
         SET current_record_id = $2,
             current_phone = $3,
             run_processed_count = run_processed_count + 1,
             updated_at = NOW()
         WHERE id = $1`,
        [batchId, rec.id, rec.normalized_phone || rec.original_phone]
      );

      processedResults.push({
        record_id: rec.id,
        whatsapp_status: outStatus,
        confidence_classification: confidence,
        deduplicated: copiedFromCanonical,
      });
    }

    const updatedBatch = await recomputeWaBatchStats(sql, batchId);
    if (processedResults.length > 0 && !haltedByControl) {
      await logWaVerificationEvent(sql, {
        batchId,
        ownerUserId: ownerId,
        eventType: "WORKER_CHUNK_PROCESSED",
        status: "INFO",
        provider: providerKey,
        message: `Local worker verified & checkpointed ${processedResults.length} record(s) (processed=${updatedBatch?.processed_count || 0}/${updatedBatch?.total_records || 0}).`,
      });
    }

    return NextResponse.json({
      processed: processedResults,
      halted_by_control: haltedByControl,
      batch: updatedBatch,
    });
  }

  return NextResponse.json({ detail: `Unsupported worker action: ${action}` }, { status: 400 });
}
