import { NextResponse } from "next/server";
import crypto from "crypto";
import {
  getEnrichmentSql,
  verifyStrictEnrichmentOwner,
  getOrInitEnrichmentAgentStatus,
  issueEnrichmentAgentToken,
  recomputeEnrichmentBatchStats,
  getEnrichmentFilterCounts,
} from "@/lib/enrichment-auth";
import {
  buildEnrichmentWhereSql,
  normalizeEnrichmentFilterKey,
} from "@/lib/enrichment-filters";
import { validateEnrichmentMapsUrl } from "@/lib/enrichment-import-parser";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await verifyStrictEnrichmentOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getEnrichmentSql()!;
  const url = new URL(req.url);
  const batchIdParam = url.searchParams.get("batch_id");
  const filterKey = normalizeEnrichmentFilterKey(url.searchParams.get("filter"));
  const searchQuery = String(url.searchParams.get("search") || "").trim();
  const jobStatusFilter = String(url.searchParams.get("job_status") || "ALL").trim().toUpperCase();
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const pageSize = Math.max(10, Math.min(200, Number(url.searchParams.get("page_size") || 50)));
  const offset = (page - 1) * pageSize;

  const [batches, workerStatus] = await Promise.all([
    sql.query(
      `SELECT * FROM enrichment_batches
       WHERE owner_user_id = $1
       ORDER BY created_at DESC LIMIT 50`,
      [auth.ownerUser.id]
    ),
    getOrInitEnrichmentAgentStatus(auth.ownerUser.id),
  ]);

  const targetBatchId = batchIdParam || batches[0]?.id || null;
  let activeBatch: any = null;
  let items: any[] = [];
  let importErrorsPreview: any[] = [];
  let filterCounts: Record<string, number> = {
    all: 0,
    only_phone: 0,
    only_email: 0,
    only_website: 0,
    phone_email: 0,
    phone_website: 0,
    email_website: 0,
    phone_email_website: 0,
    no_contact: 0,
  };
  let totalMatching = 0;

  if (targetBatchId) {
    activeBatch = batches.find((b: any) => b.id === targetBatchId) || null;
    if (!activeBatch) {
      return NextResponse.json({ detail: "Batch not found" }, { status: 404 });
    }

    const whereClause = buildEnrichmentWhereSql({
      batchId: targetBatchId,
      filterKey,
      searchQuery,
      statusFilter: jobStatusFilter,
    });

    const limitIdx = whereClause.values.length + 1;
    const offsetIdx = whereClause.values.length + 2;
    const [statsResult, countRes, pageItems, errPreview] = await Promise.all([
      getEnrichmentFilterCounts(sql, targetBatchId),
      sql.query(
        `SELECT COUNT(*)::int AS cnt FROM enrichment_items WHERE ${whereClause.sql}`,
        whereClause.values
      ),
      sql.query(
        `SELECT * FROM enrichment_items
         WHERE ${whereClause.sql}
         ORDER BY id ASC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...whereClause.values, pageSize, offset]
      ),
      sql.query(
        `SELECT id, source_sheet, source_row_number, raw_url, raw_business_name, original_keyword, error_type, reason
         FROM enrichment_import_errors
         WHERE batch_id = $1
         ORDER BY id ASC LIMIT 50`,
        [targetBatchId]
      ),
    ]);
    filterCounts = statsResult.filterCounts;
    totalMatching = Number(countRes[0]?.cnt || 0);
    items = pageItems;
    importErrorsPreview = errPreview;
  }

  const recoverableBatch =
    batches.find(
      (b: any) =>
        (b.status === "RUNNING" || b.status === "PAUSED" || b.status === "STOPPED") &&
        Number(b.total_pending || 0) > 0
    ) || null;

  return NextResponse.json({
    batches,
    active_batch: activeBatch,
    filter_counts: filterCounts,
    items,
    import_errors_preview: importErrorsPreview,
    pagination: {
      page,
      page_size: pageSize,
      total_matching: totalMatching,
      total_pages: Math.max(1, Math.ceil(totalMatching / pageSize)),
    },
    recoverable_batch: recoverableBatch,
    worker_status: workerStatus,
    worker_token: issueEnrichmentAgentToken(auth.ownerUser, workerStatus.token_version),
  });
}

export async function POST(req: Request) {
  const auth = await verifyStrictEnrichmentOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const sql = getEnrichmentSql()!;
  const ownerId = auth.ownerUser.id;
  const action = String(body.action || "").trim();

  // 1. Revoke & Rotate Enrichment Worker Token
  if (action === "rotate_worker_token") {
    const updated = await sql.query(
      `INSERT INTO enrichment_agent_status (owner_user_id, token_version, worker_status, last_heartbeat_at)
       VALUES ($1, 2, 'DISCONNECTED', NULL)
       ON CONFLICT (owner_user_id) DO UPDATE SET
         token_version = enrichment_agent_status.token_version + 1,
         worker_status = 'DISCONNECTED',
         last_heartbeat_at = NULL,
         updated_at = NOW()
       RETURNING *`,
      [ownerId]
    );
    const st = updated[0];
    return NextResponse.json({
      rotated: true,
      worker_status: st,
      worker_token: issueEnrichmentAgentToken(auth.ownerUser, Number(st.token_version)),
    });
  }

  // 2. Create New Import Batch Header (ready for chunked URL streaming)
  if (action === "create_batch") {
    const batchId = `BCH-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    const name = String(body.name || `Business Enrichment Batch`).trim().slice(0, 180);
    const originalFilename = String(body.original_filename || "uploaded_file.xlsx").trim().slice(0, 240);
    const fileFormat = String(body.file_format || "xlsx").trim().toLowerCase().slice(0, 16);
    const concurrency = Math.max(1, Math.min(5, Number(body.concurrency_limit || 2)));
    const delayMs = Math.max(500, Math.min(10000, Number(body.delay_ms || 1500)));
    const maxRetries = Math.max(0, Math.min(5, Number(body.max_retries ?? 2)));
    const totalUploadedRows = Math.max(0, Number(body.total_uploaded_rows || 0));

    const inserted = await sql.query(
      `INSERT INTO enrichment_batches
       (id, owner_user_id, name, original_filename, file_format, status, concurrency_limit, delay_ms, max_retries, total_uploaded_rows)
       VALUES ($1, $2, $3, $4, $5, 'IMPORTING', $6, $7, $8, $9)
       RETURNING *`,
      [batchId, ownerId, name, originalFilename, fileFormat, concurrency, delayMs, maxRetries, totalUploadedRows]
    );

    return NextResponse.json({ batch: inserted[0] }, { status: 201 });
  }

  // All remaining actions operate on an owned batch_id
  const batchId = String(body.batch_id || "").trim();
  if (!batchId) {
    return NextResponse.json({ detail: "batch_id is required" }, { status: 400 });
  }

  const batchRows = await sql.query(
    "SELECT * FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [batchId, ownerId]
  );
  if (!batchRows || batchRows.length === 0) {
    return NextResponse.json({ detail: "Batch not found or access denied" }, { status: 404 });
  }

  // 3. Append Bulk Chunk (up to 1500 rows + errors cleanly inside Vercel 4.5MB / 10s budget)
  if (action === "append_rows") {
    const rawRows: any[] = Array.isArray(body.rows) ? body.rows.slice(0, 1500) : [];
    const clientErrors: any[] = Array.isArray(body.errors) ? body.errors.slice(0, 1500) : [];

    const validRecords: any[] = [];
    const serverErrors: any[] = [...clientErrors];

    for (const r of rawRows) {
      const rawUrl = String(r.google_maps_url || r.googleMapsUrl || r.rawUrl || "").trim();
      const check = validateEnrichmentMapsUrl(rawUrl);
      if (!check.valid) {
        serverErrors.push({
          source_sheet: String(r.source_sheet || r.sourceSheet || "").slice(0, 80),
          source_row_number: Number(r.source_row_number || r.sourceRowNumber || 0),
          raw_url: rawUrl.slice(0, 1000),
          raw_business_name: String(r.business_name || r.businessName || "").slice(0, 200),
          original_keyword: String(r.original_keyword || r.originalKeyword || "").slice(0, 250),
          error_type: check.errorType || "INVALID_URL",
          reason: check.reason || "Invalid URL",
        });
        continue;
      }

      const preWebsite = String(r.website || "").trim();
      const sourceMeta = r.source_meta && typeof r.source_meta === "object"
        ? r.source_meta
        : r.sourceMeta && typeof r.sourceMeta === "object"
        ? r.sourceMeta
        : {};

      validRecords.push({
        source_row_number: Number(r.source_row_number || r.sourceRowNumber || 0),
        source_sheet: String(r.source_sheet || r.sourceSheet || "").slice(0, 80),
        original_keyword: String(r.original_keyword || r.originalKeyword || "").slice(0, 300),
        source_business_name: String(r.business_name || r.businessName || "").slice(0, 300),
        source_meta: sourceMeta,
        google_maps_url: check.cleanUrl,
        normalized_url_key: check.normalizedKey,
        pre_website: /^https?:\/\//i.test(preWebsite) ? preWebsite : "",
      });
    }

    let insertedCount = 0;
    let dbDuplicateCount = 0;

    if (validRecords.length > 0) {
      // Deduplicate within same chunk first so ON CONFLICT RETURNING matches cleanly
      const chunkSeen = new Set<string>();
      const uniqueChunk: any[] = [];
      for (const rec of validRecords) {
        if (chunkSeen.has(rec.normalized_url_key)) {
          dbDuplicateCount++;
          serverErrors.push({
            source_sheet: rec.source_sheet,
            source_row_number: rec.source_row_number,
            raw_url: rec.google_maps_url.slice(0, 1000),
            raw_business_name: rec.source_business_name,
            original_keyword: rec.original_keyword,
            error_type: "DUPLICATE_URL",
            reason: "Duplicate URL within uploaded chunk",
          });
        } else {
          chunkSeen.add(rec.normalized_url_key);
          uniqueChunk.push(rec);
        }
      }

      if (uniqueChunk.length > 0) {
        const insertedRows = await sql.query(
          `INSERT INTO enrichment_items (
             batch_id, owner_user_id, source_row_number, source_sheet,
             original_keyword, source_business_name, source_meta,
             google_maps_url, normalized_url_key,
             website, has_website, website_source_url
           )
           SELECT
             $1::text, $2::integer,
             COALESCE(r.source_row_number, 0),
             COALESCE(r.source_sheet, ''),
             COALESCE(r.original_keyword, ''),
             COALESCE(r.source_business_name, ''),
             COALESCE(r.source_meta, '{}'::jsonb),
             r.google_maps_url,
             r.normalized_url_key,
             NULLIF(r.pre_website, ''),
             (NULLIF(r.pre_website, '') IS NOT NULL),
             CASE WHEN NULLIF(r.pre_website, '') IS NOT NULL THEN 'Uploaded File' ELSE NULL END
           FROM jsonb_to_recordset($3::jsonb) AS r(
             source_row_number INTEGER,
             source_sheet TEXT,
             original_keyword TEXT,
             source_business_name TEXT,
             source_meta JSONB,
             google_maps_url TEXT,
             normalized_url_key TEXT,
             pre_website TEXT
           )
           ON CONFLICT (batch_id, normalized_url_key) DO NOTHING
           RETURNING normalized_url_key`,
          [batchId, ownerId, JSON.stringify(uniqueChunk)]
        );
        const insertedKeys = new Set(insertedRows.map((x: any) => x.normalized_url_key));
        insertedCount = insertedKeys.size;

        for (const rec of uniqueChunk) {
          if (!insertedKeys.has(rec.normalized_url_key)) {
            dbDuplicateCount++;
            serverErrors.push({
              source_sheet: rec.source_sheet,
              source_row_number: rec.source_row_number,
              raw_url: rec.google_maps_url.slice(0, 1000),
              raw_business_name: rec.source_business_name,
              original_keyword: rec.original_keyword,
              error_type: "DUPLICATE_URL",
              reason: "Duplicate Google Maps listing already imported into this batch",
            });
          }
        }
      }
    }

    if (serverErrors.length > 0) {
      const normalizedErrPayload = serverErrors.map((e) => ({
        source_sheet: String(e.source_sheet || e.sourceSheet || "").slice(0, 80),
        source_row_number: Number(e.source_row_number || e.sourceRowNumber || 0),
        raw_url: String(e.raw_url || e.rawUrl || "").slice(0, 1000),
        raw_business_name: String(e.raw_business_name || e.rawBusinessName || "").slice(0, 250),
        original_keyword: String(e.original_keyword || e.originalKeyword || "").slice(0, 250),
        error_type: String(e.error_type || e.errorType || "INVALID_URL").slice(0, 40),
        reason: String(e.reason || "Invalid URL").slice(0, 500),
      }));

      await sql.query(
        `INSERT INTO enrichment_import_errors (
           batch_id, owner_user_id, source_sheet, source_row_number,
           raw_url, raw_business_name, original_keyword, error_type, reason
         )
         SELECT
           $1::text, $2::integer,
           r.source_sheet, r.source_row_number,
           r.raw_url, r.raw_business_name, r.original_keyword,
           r.error_type, r.reason
         FROM jsonb_to_recordset($3::jsonb) AS r(
           source_sheet TEXT,
           source_row_number INTEGER,
           raw_url TEXT,
           raw_business_name TEXT,
           original_keyword TEXT,
           error_type TEXT,
           reason TEXT
         )`,
        [batchId, ownerId, JSON.stringify(normalizedErrPayload)]
      );
    }

    return NextResponse.json({
      inserted_count: insertedCount,
      duplicate_count: dbDuplicateCount,
      errors_logged: serverErrors.length,
    });
  }

  // 4. Finalize chunked import and compute batch counts
  if (action === "finalize_import") {
    await sql.query(
      `UPDATE enrichment_batches
       SET status = CASE WHEN status = 'IMPORTING' THEN 'READY' ELSE status END,
           total_uploaded_rows = GREATEST(total_uploaded_rows, COALESCE($2::int, total_uploaded_rows)),
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $3`,
      [batchId, Number(body.total_uploaded_rows || 0), ownerId]
    );
    const recomputed = await recomputeEnrichmentBatchStats(sql, batchId);
    return NextResponse.json({
      batch: recomputed.batch,
      filter_counts: recomputed.filterCounts,
    });
  }

  // 5. Processing Queue Lifecycle Controls
  if (action === "start" || action === "resume") {
    const concurrency = body.concurrency_limit
      ? Math.max(1, Math.min(5, Number(body.concurrency_limit)))
      : batchRows[0].concurrency_limit;
    const delayMs = body.delay_ms
      ? Math.max(500, Math.min(10000, Number(body.delay_ms)))
      : batchRows[0].delay_ms;

    // Release any orphaned/stalled PROCESSING locks so resume/start always continues cleanly from checkpoint
    await sql.query(
      `UPDATE enrichment_items
       SET job_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL, updated_at = NOW()
       WHERE batch_id = $1 AND job_status = 'PROCESSING'`,
      [batchId]
    );
    await sql.query(
      `UPDATE enrichment_batches
       SET status = 'RUNNING',
           concurrency_limit = $2,
           delay_ms = $3,
           started_at = COALESCE(started_at, NOW()),
           completed_at = NULL,
           last_error = NULL,
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $4`,
      [batchId, concurrency, delayMs, ownerId]
    );
  } else if (action === "pause") {
    await sql.query(
      `UPDATE enrichment_batches
       SET status = 'PAUSED', paused_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $2`,
      [batchId, ownerId]
    );
    await sql.query(
      `UPDATE enrichment_items
       SET job_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL, updated_at = NOW()
       WHERE batch_id = $1 AND job_status = 'PROCESSING'`,
      [batchId]
    );
  } else if (action === "stop") {
    // Stop cleanly preserves all completed results!
    await sql.query(
      `UPDATE enrichment_batches
       SET status = 'STOPPED', updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $2`,
      [batchId, ownerId]
    );
    await sql.query(
      `UPDATE enrichment_items
       SET job_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL, updated_at = NOW()
       WHERE batch_id = $1 AND job_status = 'PROCESSING'`,
      [batchId]
    );
  } else if (action === "retry_failed") {
    await sql.query(
      `UPDATE enrichment_items
       SET job_status = 'PENDING',
           worker_lock_id = NULL,
           locked_at = NULL,
           last_error = NULL,
           attempt_count = 0,
           updated_at = NOW()
       WHERE batch_id = $1 AND job_status IN ('FAILED', 'BLOCKED_CAPTCHA')`,
      [batchId]
    );
    const startNow = body.start_now !== false;
    await sql.query(
      `UPDATE enrichment_batches
       SET status = CASE WHEN $2::boolean THEN 'RUNNING' WHEN status IN ('COMPLETED', 'ERROR', 'STOPPED') THEN 'READY' ELSE status END,
           completed_at = NULL,
           last_error = NULL,
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $3`,
      [batchId, startNow, ownerId]
    );
  } else if (action === "restart_pending") {
    await sql.query(
      `UPDATE enrichment_items
       SET job_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL, updated_at = NOW()
       WHERE batch_id = $1 AND job_status = 'PROCESSING'`,
      [batchId]
    );
    await sql.query(
      `UPDATE enrichment_batches
       SET status = 'RUNNING', completed_at = NULL, updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $2`,
      [batchId, ownerId]
    );
  } else if (action === "update_config") {
    const concurrency = Math.max(1, Math.min(5, Number(body.concurrency_limit || batchRows[0].concurrency_limit || 2)));
    const delayMs = Math.max(500, Math.min(10000, Number(body.delay_ms || batchRows[0].delay_ms || 1500)));
    const maxRetries = Math.max(0, Math.min(5, Number(body.max_retries ?? batchRows[0].max_retries ?? 2)));
    await sql.query(
      `UPDATE enrichment_batches
       SET concurrency_limit = $2, delay_ms = $3, max_retries = $4, updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $5`,
      [batchId, concurrency, delayMs, maxRetries, ownerId]
    );
  } else if (action === "delete_batch") {
    if (body.confirm_delete !== "DELETE_BATCH") {
      return NextResponse.json(
        { detail: "Explicit confirmation (confirm_delete: 'DELETE_BATCH') is required to delete a batch." },
        { status: 400 }
      );
    }
    await sql.query(
      "DELETE FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2",
      [batchId, ownerId]
    );
    return NextResponse.json({ deleted: true, batch_id: batchId });
  } else {
    return NextResponse.json({ detail: `Unsupported action "${action}"` }, { status: 400 });
  }

  const statsResult = await recomputeEnrichmentBatchStats(sql, batchId);
  return NextResponse.json({
    batch: statsResult.batch,
    filter_counts: statsResult.filterCounts,
  });
}
