import { NextResponse } from "next/server";
import crypto from "crypto";
import {
  getEnrichmentSql,
  verifyWorkspaceToolOrOwnerAccess,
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
import { getOwnerPlatformSettings, updateOwnerPlatformSettings, DEFAULT_LOCAL_WORKER_DIR } from "@/lib/platform-settings-db";

export const dynamic = "force-dynamic";

type SpeedMode = "SLOW" | "BALANCED" | "FAST";

function resolveSpeedPreset(rawMode: unknown, rawConcurrency?: unknown, rawDelayMs?: unknown): {
  speedMode: SpeedMode;
  concurrency: number;
  delayMs: number;
} {
  const modeStr = String(rawMode || "").trim().toUpperCase();
  if (modeStr === "SLOW") {
    return {
      speedMode: "SLOW",
      concurrency: 1,
      delayMs: rawDelayMs ? Math.max(500, Math.min(10000, Number(rawDelayMs))) : 2500,
    };
  }
  if (modeStr === "FAST") {
    return {
      speedMode: "FAST",
      concurrency: 5,
      delayMs: rawDelayMs ? Math.max(500, Math.min(10000, Number(rawDelayMs))) : 900,
    };
  }
  if (modeStr === "BALANCED") {
    return {
      speedMode: "BALANCED",
      concurrency: 3,
      delayMs: rawDelayMs ? Math.max(500, Math.min(10000, Number(rawDelayMs))) : 1500,
    };
  }
  const cNum = Number(rawConcurrency || 0);
  if (cNum === 1) {
    return {
      speedMode: "SLOW",
      concurrency: 1,
      delayMs: rawDelayMs ? Math.max(500, Math.min(10000, Number(rawDelayMs))) : 2500,
    };
  }
  if (cNum >= 4) {
    return {
      speedMode: "FAST",
      concurrency: 5,
      delayMs: rawDelayMs ? Math.max(500, Math.min(10000, Number(rawDelayMs))) : 900,
    };
  }
  return {
    speedMode: "BALANCED",
    concurrency: 3,
    delayMs: rawDelayMs ? Math.max(500, Math.min(10000, Number(rawDelayMs))) : 1500,
  };
}

async function createEnrichmentBatchBackup(
  sql: any,
  batchRow: any,
  ownerId: number,
  backupType: "MANUAL" | "PRE_RESET" | "PRE_DELETE"
) {
  const counts = await sql.query(
    `SELECT
       COUNT(*)::int AS items_count,
       COUNT(*) FILTER (WHERE job_status = 'COMPLETED')::int AS completed_count
     FROM enrichment_items
     WHERE batch_id = $1`,
    [batchRow.id]
  );
  const errCounts = await sql.query(
    "SELECT COUNT(*)::int AS errors_count FROM enrichment_import_errors WHERE batch_id = $1",
    [batchRow.id]
  );

  const itemsCount = Number(counts[0]?.items_count || 0);
  const completedCount = Number(counts[0]?.completed_count || 0);
  const errorsCount = Number(errCounts[0]?.errors_count || 0);

  const bkRes = await sql.query(
    `INSERT INTO enrichment_batch_backups (
       batch_id, backup_type, batch_snapshot, items_count, completed_count, errors_count, created_by_user_id
     ) VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7)
     RETURNING id, batch_id, backup_type, items_count, completed_count, errors_count, created_at`,
    [batchRow.id, backupType, JSON.stringify(batchRow), itemsCount, completedCount, errorsCount, ownerId]
  );
  const backupHeader = bkRes[0];
  const backupId = Number(backupHeader.id);

  await sql.query(
    `INSERT INTO enrichment_backup_rows (backup_id, row_kind, payload)
     SELECT $1::bigint, 'item', to_jsonb(i)
     FROM enrichment_items i
     WHERE i.batch_id = $2
     ORDER BY i.id ASC`,
    [backupId, batchRow.id]
  );

  await sql.query(
    `INSERT INTO enrichment_backup_rows (backup_id, row_kind, payload)
     SELECT $1::bigint, 'import_error', to_jsonb(e)
     FROM enrichment_import_errors e
     WHERE e.batch_id = $2
     ORDER BY e.id ASC`,
    [backupId, batchRow.id]
  );

  const verifyRows = await sql.query(
    `SELECT
       COUNT(*) FILTER (WHERE row_kind = 'item')::int AS backed_items,
       COUNT(*) FILTER (WHERE row_kind = 'import_error')::int AS backed_errors
     FROM enrichment_backup_rows
     WHERE backup_id = $1`,
    [backupId]
  );

  const backedItems = Number(verifyRows[0]?.backed_items || 0);
  if (backedItems !== itemsCount) {
    throw new Error(`Backup verification mismatch: expected ${itemsCount} items, verified ${backedItems}`);
  }

  return {
    backup: backupHeader,
    backed_items: backedItems,
    backed_errors: Number(verifyRows[0]?.backed_errors || 0),
  };
}

export async function GET(req: Request) {
  const auth = await verifyWorkspaceToolOrOwnerAccess(req, "contact_enrichment", "business_contact_enrichment_studio");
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

  const [batches, workerStatus, settings, mapsSessionsSummary, backups] = await Promise.all([
    sql.query(
      `SELECT * FROM enrichment_batches
       WHERE owner_user_id = $1
       ORDER BY created_at DESC LIMIT 50`,
      [auth.ownerUser.id]
    ),
    getOrInitEnrichmentAgentStatus(auth.ownerUser.id),
    getOwnerPlatformSettings().catch(() => null),
    sql
      .query(
        `SELECT
           (SELECT COUNT(*)::int FROM maps_keyword_sessions WHERE owner_user_id = $1) AS sessions_count,
           (SELECT COALESCE(SUM(total_keywords), 0)::int FROM maps_keyword_sessions WHERE owner_user_id = $1) AS keywords_count,
           (SELECT COUNT(*)::int FROM maps_keyword_urls u INNER JOIN maps_keyword_sessions s ON s.id = u.session_id WHERE s.owner_user_id = $1) AS urls_count`,
        [auth.ownerUser.id]
      )
      .catch(() => []),
    sql
      .query(
        `SELECT id, batch_id, backup_type, items_count, completed_count, errors_count, created_at
         FROM enrichment_batch_backups
         WHERE created_by_user_id = $1
         ORDER BY created_at DESC LIMIT 20`,
        [auth.ownerUser.id]
      )
      .catch(() => []),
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
    is_master_owner: auth.isMasterOwner,
    worker_status: auth.isMasterOwner ? workerStatus : null,
    worker_token: auth.isMasterOwner ? issueEnrichmentAgentToken(auth.ownerUser, workerStatus.token_version) : null,
    local_worker_dir: auth.isMasterOwner ? (settings?.localWorkerDir || DEFAULT_LOCAL_WORKER_DIR) : null,
    maps_studio_summary: auth.isMasterOwner ? (mapsSessionsSummary?.[0] || { sessions_count: 0, keywords_count: 0, urls_count: 0 }) : null,
    backups,
  });
}

export async function POST(req: Request) {
  const auth = await verifyWorkspaceToolOrOwnerAccess(req, "contact_enrichment", "business_contact_enrichment_studio");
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

  // 1b. Update Configured Local Windows Worker Directory
  if (action === "save_worker_dir") {
    const actorEmail = String(auth.ownerUser.email || auth.ownerUser.username || "master_owner");
    const updated = await updateOwnerPlatformSettings(
      { local_worker_dir: String(body.local_worker_dir || "").trim() },
      actorEmail
    );
    return NextResponse.json({
      saved: true,
      local_worker_dir: updated.localWorkerDir,
    });
  }

  // 2. Create New Import Batch Header (ready for chunked URL streaming)
  if (action === "create_batch") {
    const batchId = `BCH-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    const name = String(body.name || `Business Enrichment Batch`).trim().slice(0, 180);
    const originalFilename = String(body.original_filename || "uploaded_file.xlsx").trim().slice(0, 240);
    const fileFormat = String(body.file_format || "xlsx").trim().toLowerCase().slice(0, 16);
    const preset = resolveSpeedPreset(body.speed_mode || "BALANCED", body.concurrency_limit, body.delay_ms);
    const maxRetries = Math.max(0, Math.min(5, Number(body.max_retries ?? 2)));
    const totalUploadedRows = Math.max(0, Number(body.total_uploaded_rows || 0));

    const inserted = await sql.query(
      `INSERT INTO enrichment_batches
       (id, owner_user_id, name, original_filename, file_format, status, speed_mode, concurrency_limit, effective_concurrency, delay_ms, max_retries, total_uploaded_rows)
       VALUES ($1, $2, $3, $4, $5, 'IMPORTING', $6, $7, $7, $8, $9, $10)
       RETURNING *`,
      [
        batchId,
        ownerId,
        name,
        originalFilename,
        fileFormat,
        preset.speedMode,
        preset.concurrency,
        preset.delayMs,
        maxRetries,
        totalUploadedRows,
      ]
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
    const preset = resolveSpeedPreset(
      body.speed_mode || batchRows[0].speed_mode || "BALANCED",
      body.concurrency_limit ?? batchRows[0].concurrency_limit,
      body.delay_ms ?? batchRows[0].delay_ms
    );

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
           speed_mode = $2,
           concurrency_limit = $3,
           effective_concurrency = $3,
           delay_ms = $4,
           started_at = COALESCE(started_at, NOW()),
           completed_at = NULL,
           last_error = NULL,
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $5`,
      [batchId, preset.speedMode, preset.concurrency, preset.delayMs, ownerId]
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
    const preset = resolveSpeedPreset(
      body.speed_mode,
      body.concurrency_limit ?? batchRows[0].concurrency_limit,
      body.delay_ms ?? batchRows[0].delay_ms
    );
    const maxRetries = Math.max(0, Math.min(5, Number(body.max_retries ?? batchRows[0].max_retries ?? 2)));
    await sql.query(
      `UPDATE enrichment_batches
       SET speed_mode = $2, concurrency_limit = $3, effective_concurrency = $3, delay_ms = $4, max_retries = $5, updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $6`,
      [batchId, preset.speedMode, preset.concurrency, preset.delayMs, maxRetries, ownerId]
    );
  } else if (action === "backup_batch") {
    const bk = await createEnrichmentBatchBackup(sql, batchRows[0], ownerId, "MANUAL");
    return NextResponse.json({
      backed_up: true,
      backup: bk.backup,
      backed_items: bk.backed_items,
      backed_errors: bk.backed_errors,
    });
  } else if (action === "backup_and_reset") {
    if (String(body.confirm_phrase || "").trim() !== "RESET_BATCH") {
      return NextResponse.json(
        { detail: 'Explicit confirmation phrase "RESET_BATCH" is required before backing up and resetting batch results.' },
        { status: 400 }
      );
    }
    const bk = await createEnrichmentBatchBackup(sql, batchRows[0], ownerId, "PRE_RESET");
    await sql.query(
      `UPDATE enrichment_items
       SET job_status = 'PENDING',
           worker_lock_id = NULL,
           locked_at = NULL,
           attempt_count = 0,
           last_error = NULL,
           maps_stage_status = 'PENDING',
           website_stage_status = 'PENDING',
           business_name = COALESCE(NULLIF(source_business_name, ''), NULL),
           phone = NULL,
           normalized_phone = NULL,
           phone_status = 'Missing',
           phone_source_url = NULL,
           all_phones = '[]'::jsonb,
           website = NULL,
           website_domain = NULL,
           website_source_url = NULL,
           address = NULL,
           city = NULL,
           state_region = NULL,
           country = NULL,
           business_category = NULL,
           email = NULL,
           additional_emails = '[]'::jsonb,
           email_verification_status = 'Missing',
           email_syntax_valid = FALSE,
           email_domain = NULL,
           email_mx_checked = FALSE,
           email_mx_valid = FALSE,
           email_source_url = NULL,
           contact_page_url = NULL,
           source_references = '{}'::jsonb,
           has_phone = FALSE,
           has_email = FALSE,
           has_website = FALSE,
           extraction_status = 'Pending',
           extracted_at = NULL,
           review_total_examined = 0,
           review_negative_count = 0,
           review_themes = '[]'::jsonb,
           review_problems = '[]'::jsonb,
           review_summary = NULL,
           review_confidence = 'Unavailable',
           review_status = 'Unavailable',
           review_evidence = '[]'::jsonb,
           review_source_url = NULL,
           opportunity_analysis = NULL,
           recommended_modules = '[]'::jsonb,
           personalized_subject = NULL,
           personalized_body = NULL,
           personalization_confidence = 'Pending',
           has_review_insights = FALSE,
           has_personalized_email = FALSE,
           updated_at = NOW()
       WHERE batch_id = $1 AND owner_user_id = $2`,
      [batchId, ownerId]
    );
    await sql.query(
      `UPDATE enrichment_batches
       SET status = 'READY',
           completed_at = NULL,
           paused_at = NULL,
           current_item_id = NULL,
           current_business_name = NULL,
           current_url = NULL,
           last_error = NULL,
           auto_throttle_events = 0,
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $2`,
      [batchId, ownerId]
    );
    const recomputed = await recomputeEnrichmentBatchStats(sql, batchId);
    return NextResponse.json({
      reset: true,
      backup: bk.backup,
      backed_items: bk.backed_items,
      batch: recomputed.batch,
      filter_counts: recomputed.filterCounts,
    });
  } else if (action === "backup_and_delete" || action === "delete_batch") {
    const confirmToken = String(body.confirm_phrase || body.confirm_delete || "").trim();
    if (confirmToken !== "DELETE_BATCH") {
      return NextResponse.json(
        { detail: 'Explicit confirmation phrase "DELETE_BATCH" is required to backup and remove a batch.' },
        { status: 400 }
      );
    }
    const bk = await createEnrichmentBatchBackup(sql, batchRows[0], ownerId, "PRE_DELETE");
    await sql.query(
      "DELETE FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2",
      [batchId, ownerId]
    );
    return NextResponse.json({
      deleted: true,
      batch_id: batchId,
      backup: bk.backup,
      backed_items: bk.backed_items,
    });
  } else {
    return NextResponse.json({ detail: `Unsupported action "${action}"` }, { status: 400 });
  }

  const statsResult = await recomputeEnrichmentBatchStats(sql, batchId);
  return NextResponse.json({
    batch: statsResult.batch,
    filter_counts: statsResult.filterCounts,
  });
}
