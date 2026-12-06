import { NextResponse } from "next/server";
import {
  getEnrichmentSql,
  verifyStrictEnrichmentOwner,
  recomputeEnrichmentBatchStats,
} from "@/lib/enrichment-auth";

export const dynamic = "force-dynamic";

/**
 * Local Enrichment Worker Polling & Checkpoint Endpoint
 * Authenticated ONLY via Master Owner's revocable enrichment worker JWT.
 */
export async function GET(req: Request) {
  const auth = await verifyStrictEnrichmentOwner(req, { isAgentRequest: true });
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getEnrichmentSql()!;
  const url = new URL(req.url);
  const workerStatus = String(url.searchParams.get("worker_status") || "CONNECTED").slice(0, 40);
  const browserReady = url.searchParams.get("browser_ready") === "true";
  const activeWorkers = Math.max(0, Number(url.searchParams.get("active_workers") || 0));
  const batchIdParam = url.searchParams.get("batch_id");

  // Always record persistent worker heartbeat even before START is clicked
  await sql.query(
    `INSERT INTO enrichment_agent_status (owner_user_id, token_version, worker_status, browser_ready, active_workers, last_heartbeat_at, updated_at)
     VALUES ($1, 1, $2, $3, $4, NOW(), NOW())
     ON CONFLICT (owner_user_id) DO UPDATE SET
       worker_status = EXCLUDED.worker_status,
       browser_ready = EXCLUDED.browser_ready,
       active_workers = EXCLUDED.active_workers,
       last_heartbeat_at = NOW(),
       updated_at = NOW()`,
    [auth.ownerUser.id, workerStatus, browserReady, activeWorkers]
  );

  const batches = batchIdParam
    ? await sql.query(
        "SELECT * FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
        [batchIdParam, auth.ownerUser.id]
      )
    : await sql.query(
        "SELECT * FROM enrichment_batches WHERE owner_user_id = $1 AND status = 'RUNNING' ORDER BY updated_at DESC LIMIT 1",
        [auth.ownerUser.id]
      );

  if (!batches || batches.length === 0 || batches[0].status !== "RUNNING") {
    return NextResponse.json({
      connected: true,
      active: false,
      batch: batches?.[0] || null,
    });
  }

  const batch = batches[0];
  await sql.query(
    "UPDATE enrichment_agent_status SET active_batch_id = $2, updated_at = NOW() WHERE owner_user_id = $1",
    [auth.ownerUser.id, batch.id]
  );

  return NextResponse.json({
    connected: true,
    active: true,
    batch,
  });
}

export async function POST(req: Request) {
  const auth = await verifyStrictEnrichmentOwner(req, { isAgentRequest: true });
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const sql = getEnrichmentSql()!;
  const ownerId = auth.ownerUser.id;
  const action = String(body.action || "heartbeat");
  const workerId = String(body.worker_id || "local-win-worker").slice(0, 80);

  if (action === "heartbeat") {
    const wStatus = String(body.worker_status || "CONNECTED").slice(0, 40);
    const errMsg = body.error ? String(body.error).slice(0, 500) : null;
    await sql.query(
      `INSERT INTO enrichment_agent_status (owner_user_id, token_version, worker_status, active_batch_id, browser_ready, active_workers, last_heartbeat_at, last_error, updated_at)
       VALUES ($1, 1, $2, $3, $4, $5, NOW(), $6, NOW())
       ON CONFLICT (owner_user_id) DO UPDATE SET
         worker_status = EXCLUDED.worker_status,
         active_batch_id = COALESCE(EXCLUDED.active_batch_id, enrichment_agent_status.active_batch_id),
         browser_ready = EXCLUDED.browser_ready,
         active_workers = EXCLUDED.active_workers,
         last_heartbeat_at = NOW(),
         last_error = EXCLUDED.last_error,
         updated_at = NOW()`,
      [
        ownerId,
        wStatus,
        body.batch_id ? String(body.batch_id) : null,
        body.browser_ready !== false,
        Math.max(0, Number(body.active_workers || 0)),
        errMsg,
      ]
    );

    if (wStatus === "CAPTCHA_PAUSED" && body.batch_id) {
      await sql.query(
        `UPDATE enrichment_batches
         SET status = 'PAUSED', paused_at = NOW(), last_error = $2, updated_at = NOW()
         WHERE id = $1 AND owner_user_id = $3 AND status = 'RUNNING'`,
        [String(body.batch_id), errMsg || "Human verification detected in Chrome", ownerId]
      );
    }

    let batchStatus = null;
    if (body.batch_id) {
      const br = await sql.query(
        "SELECT status FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
        [String(body.batch_id), ownerId]
      );
      batchStatus = br[0]?.status || null;
    }

    return NextResponse.json({ ok: true, batch_status: batchStatus });
  }

  const batchId = String(body.batch_id || "").trim();
  if (!batchId) return NextResponse.json({ detail: "batch_id is required" }, { status: 400 });

  const bRows = await sql.query(
    "SELECT * FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [batchId, ownerId]
  );
  if (!bRows || bRows.length === 0) {
    return NextResponse.json({ detail: "Batch not found" }, { status: 404 });
  }
  const batch = bRows[0];

  // Atomically claim next PENDING items using FOR UPDATE SKIP LOCKED
  if (action === "claim_batch") {
    if (batch.status !== "RUNNING") {
      return NextResponse.json({ active: false, batch_status: batch.status, items: [] });
    }

    // Reclaim stale locks (> 5 min) automatically after sudden crash or network drop
    await sql.query(
      `UPDATE enrichment_items
       SET job_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL, updated_at = NOW()
       WHERE batch_id = $1 AND job_status = 'PROCESSING' AND locked_at < NOW() - INTERVAL '5 minutes'`,
      [batchId]
    );

    const limit = Math.max(1, Math.min(10, Number(body.limit || batch.concurrency_limit || 2)));
    const claimed = await sql.query(
      `UPDATE enrichment_items
       SET job_status = 'PROCESSING',
           worker_lock_id = $2,
           locked_at = NOW(),
           attempt_count = attempt_count + 1,
           updated_at = NOW()
       WHERE id IN (
         SELECT id FROM enrichment_items
         WHERE batch_id = $1 AND job_status = 'PENDING'
         ORDER BY id ASC
         LIMIT $3
         FOR UPDATE SKIP LOCKED
       )
       RETURNING *`,
      [batchId, workerId, limit]
    );

    if (claimed.length === 0) {
      const pendingCheck = await sql.query(
        "SELECT COUNT(*)::int AS cnt FROM enrichment_items WHERE batch_id = $1 AND job_status IN ('PENDING', 'PROCESSING')",
        [batchId]
      );
      if (Number(pendingCheck[0]?.cnt || 0) === 0) {
        await recomputeEnrichmentBatchStats(sql, batchId);
      }
      return NextResponse.json({ active: false, batch_status: batch.status, items: [] });
    }

    return NextResponse.json({
      active: true,
      batch_status: batch.status,
      concurrency_limit: batch.concurrency_limit,
      delay_ms: batch.delay_ms,
      max_retries: batch.max_retries,
      items: claimed,
    });
  }

  // Persist immediate per-business extraction result cleanly to Neon
  if (action === "save_result") {
    const itemId = Number(body.item_id || 0);
    if (!itemId) return NextResponse.json({ detail: "item_id required" }, { status: 400 });

    const jobStatus = String(body.job_status || "COMPLETED").toUpperCase();
    const businessName = body.business_name ? String(body.business_name).trim().slice(0, 300) : null;
    const phone = body.phone ? String(body.phone).trim().slice(0, 80) : null;
    const normPhone = body.normalized_phone ? String(body.normalized_phone).trim().slice(0, 40) : null;
    const phoneStatus = String(body.phone_status || (phone ? "Source-confirmed" : "Missing")).slice(0, 40);
    const phoneSourceUrl = body.phone_source_url ? String(body.phone_source_url).trim().slice(0, 1000) : null;
    const allPhones = Array.isArray(body.all_phones) ? body.all_phones : [];

    const website = body.website ? String(body.website).trim().slice(0, 500) : null;
    const websiteDomain = body.website_domain ? String(body.website_domain).trim().toLowerCase().slice(0, 200) : null;
    const websiteSourceUrl = body.website_source_url ? String(body.website_source_url).trim().slice(0, 1000) : null;

    const address = body.address ? String(body.address).trim().slice(0, 500) : null;
    const city = body.city ? String(body.city).trim().slice(0, 150) : null;
    const stateRegion = body.state_region ? String(body.state_region).trim().slice(0, 150) : null;
    const country = body.country ? String(body.country).trim().slice(0, 150) : null;
    const category = body.business_category ? String(body.business_category).trim().slice(0, 200) : null;

    const email = body.email ? String(body.email).trim().toLowerCase().slice(0, 255) : null;
    const additionalEmails = Array.isArray(body.additional_emails) ? body.additional_emails : [];
    const emailVerStatus = String(body.email_verification_status || (email ? "Source-confirmed" : "Missing")).slice(0, 40);
    const emailSyntaxValid = Boolean(body.email_syntax_valid && email);
    const emailDomain = body.email_domain ? String(body.email_domain).trim().toLowerCase().slice(0, 200) : null;
    const emailMxChecked = Boolean(body.email_mx_checked);
    const emailMxValid = Boolean(body.email_mx_valid);
    const emailSourceUrl = body.email_source_url ? String(body.email_source_url).trim().slice(0, 1000) : null;
    const contactPageUrl = body.contact_page_url ? String(body.contact_page_url).trim().slice(0, 500) : null;

    const mapsStageStatus = String(body.maps_stage_status || "DONE").slice(0, 40);
    const websiteStageStatus = String(body.website_stage_status || (website ? "DONE" : "NO_WEBSITE")).slice(0, 40);
    const extractionStatus = String(body.extraction_status || "Enriched").slice(0, 60);
    const lastError = body.last_error ? String(body.last_error).slice(0, 500) : null;
    const sourceRefs = body.source_references && typeof body.source_references === "object" ? body.source_references : {};

    const hasPhone = Boolean(phone);
    const hasEmail = Boolean(email);
    const hasWebsite = Boolean(website);

    await sql.query(
      `UPDATE enrichment_items
       SET job_status = $1,
           worker_lock_id = NULL,
           locked_at = NULL,
           last_error = $2,
           maps_stage_status = $3,
           website_stage_status = $4,
           business_name = COALESCE($5, business_name),
           phone = $6,
           normalized_phone = $7,
           phone_status = $8,
           phone_source_url = $9,
           all_phones = $10::jsonb,
           website = $11,
           website_domain = $12,
           website_source_url = $13,
           address = $14,
           city = $15,
           state_region = $16,
           country = $17,
           business_category = $18,
           email = $19,
           additional_emails = $20::jsonb,
           email_verification_status = $21,
           email_syntax_valid = $22,
           email_domain = $23,
           email_mx_checked = $24,
           email_mx_valid = $25,
           email_source_url = $26,
           contact_page_url = $27,
           source_references = $28::jsonb,
           has_phone = $29,
           has_email = $30,
           has_website = $31,
           extraction_status = $32,
           extracted_at = NOW(),
           updated_at = NOW()
       WHERE id = $33 AND batch_id = $34 AND owner_user_id = $35`,
      [
        jobStatus,
        lastError,
        mapsStageStatus,
        websiteStageStatus,
        businessName,
        phone,
        normPhone,
        phoneStatus,
        phoneSourceUrl,
        JSON.stringify(allPhones),
        website,
        websiteDomain,
        websiteSourceUrl,
        address,
        city,
        stateRegion,
        country,
        category,
        email,
        JSON.stringify(additionalEmails),
        emailVerStatus,
        emailSyntaxValid,
        emailDomain,
        emailMxChecked,
        emailMxValid,
        emailSourceUrl,
        contactPageUrl,
        JSON.stringify(sourceRefs),
        hasPhone,
        hasEmail,
        hasWebsite,
        extractionStatus,
        itemId,
        batchId,
        ownerId,
      ]
    );

    await sql.query(
      `UPDATE enrichment_batches
       SET current_item_id = $2,
           current_business_name = $3,
           current_url = $4,
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $5`,
      [batchId, itemId, businessName || "", String(body.google_maps_url || ""), ownerId]
    );

    const recomputed = await recomputeEnrichmentBatchStats(sql, batchId);
    return NextResponse.json({
      saved: true,
      batch_status: recomputed.batch?.status || batch.status,
      batch: recomputed.batch,
    });
  }

  return NextResponse.json({ detail: `Unknown agent action "${action}"` }, { status: 400 });
}
