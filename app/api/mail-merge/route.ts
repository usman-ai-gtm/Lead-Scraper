import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { verifyWorkspaceToolOrOwnerAccess, getEnrichmentSql } from "@/lib/enrichment-auth";
import { buildEnrichmentWhereSql, normalizeEnrichmentFilterKey } from "@/lib/enrichment-filters";
import { isValidSimpleEmail } from "@/lib/lead-distribution";
import { generatePersonalizedColdEmail } from "@/lib/enrichment-intelligence";
import {
  ensureMailMergeSchema,
  loadOrCreateMailMergeConfig,
  parseSpreadsheetIdFromUrl,
  sanitizeMailMergeConfig,
} from "@/lib/google-sheets-mail-merge";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

function getSheetsRedirectUri(req: Request): string {
  if (process.env.GOOGLE_GMAIL_REDIRECT_URI && process.env.GOOGLE_GMAIL_REDIRECT_URI.trim()) {
    return process.env.GOOGLE_GMAIL_REDIRECT_URI.trim();
  }
  const url = new URL(req.url);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
    return `${url.origin}/api/integrations/gmail/callback`;
  }
  return "https://lead-scraper-mxs5.vercel.app/api/integrations/gmail/callback";
}

export async function GET(req: Request) {
  noStore();
  const auth = await verifyWorkspaceToolOrOwnerAccess(req, "google_sheets_mail_merge", "google_sheets_mail_merge");
  if (!auth.ok || !auth.ownerUser) {
    return NextResponse.json({ detail: auth.detail || "Forbidden" }, { status: auth.status });
  }

  const sql = getEnrichmentSql();
  const workspaceId = Number(auth.ownerUser.workspace_id || 5);
  const ownerId = Number(auth.ownerUser.id);
  await ensureMailMergeSchema(sql);

  const cfgRow = await loadOrCreateMailMergeConfig(sql, workspaceId, ownerId);
  const url = new URL(req.url);
  const statusFilter = String(url.searchParams.get("pool_status") || "READY").toUpperCase();
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const pageSize = Math.max(10, Math.min(100, Number(url.searchParams.get("page_size") || 30)));
  const offset = (page - 1) * pageSize;

  const [countsRows, items, transfers, batches] = await Promise.all([
    sql.query(
      `SELECT
         COUNT(*) FILTER (WHERE pool_status = 'READY')::int AS ready_count,
         COUNT(*) FILTER (WHERE pool_status = 'MOVED_TO_SHEET')::int AS moved_count,
         COUNT(*) FILTER (WHERE pool_status = 'SKIPPED_DUPLICATE_IN_SHEET')::int AS skipped_dup_count,
         COUNT(*)::int AS total_count
       FROM google_sheets_mail_merge_pool
       WHERE workspace_id = $1 AND config_id = $2`,
      [workspaceId, cfgRow.id]
    ),
    sql.query(
      `SELECT id, source_batch_name, recipient_email, first_name, last_name, business_name,
              subject_line, email_body, website, phone, original_keyword, pool_status,
              sheet_range, moved_at, created_at
       FROM google_sheets_mail_merge_pool
       WHERE workspace_id = $1 AND config_id = $2
         AND ($3 = 'ALL' OR pool_status = $3)
       ORDER BY id ASC
       LIMIT $4 OFFSET $5`,
      [workspaceId, cfgRow.id, statusFilter, pageSize, offset]
    ),
    sql.query(
      `SELECT * FROM google_sheets_mail_merge_transfers
       WHERE workspace_id = $1 AND config_id = $2
       ORDER BY created_at DESC LIMIT 20`,
      [workspaceId, cfgRow.id]
    ),
    sql
      .query(
        `SELECT id, name, original_filename, status, with_email, created_at
         FROM enrichment_batches
         WHERE owner_user_id = $1 AND with_email > 0
         ORDER BY created_at DESC LIMIT 25`,
        [ownerId]
      )
      .catch(() => []),
  ]);

  return NextResponse.json({
    config: sanitizeMailMergeConfig(cfgRow),
    oauth_redirect_uri: getSheetsRedirectUri(req),
    pool_stats: countsRows?.[0] || { ready_count: 0, moved_count: 0, skipped_dup_count: 0, total_count: 0 },
    pool_items: items || [],
    transfers: transfers || [],
    enrichment_batches: batches || [],
    pagination: { page, page_size: pageSize, pool_status: statusFilter },
  });
}

export async function POST(req: Request) {
  noStore();
  const auth = await verifyWorkspaceToolOrOwnerAccess(req, "google_sheets_mail_merge", "google_sheets_mail_merge");
  if (!auth.ok || !auth.ownerUser) {
    return NextResponse.json({ detail: auth.detail || "Forbidden" }, { status: auth.status });
  }

  const sql = getEnrichmentSql();
  const workspaceId = Number(auth.ownerUser.workspace_id || 5);
  const ownerId = Number(auth.ownerUser.id);
  const cfgRow = await loadOrCreateMailMergeConfig(sql, workspaceId, ownerId);

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").trim();

  if (action === "save_config") {
    const rawUrl = String(body.spreadsheet_url || "").trim();
    const parsedId = rawUrl ? parseSpreadsheetIdFromUrl(rawUrl) : cfgRow.spreadsheet_id;
    if (rawUrl && !parsedId) {
      return NextResponse.json(
        { detail: "Could not find a valid Google Spreadsheet ID in that URL. Paste the full docs.google.com/spreadsheets/d/... URL." },
        { status: 400 }
      );
    }

    const sheetName = String(body.sheet_name || cfgRow.sheet_name || "Sheet1").trim().slice(0, 120) || "Sheet1";
    const profileLabel = body.chrome_profile_label !== undefined
      ? String(body.chrome_profile_label || "").trim().slice(0, 200) || null
      : cfgRow.chrome_profile_label;
    const scheduleMode = ["MANUAL", "DAILY", "WEEKLY_RAMP"].includes(String(body.schedule_mode || "").toUpperCase())
      ? String(body.schedule_mode).toUpperCase()
      : cfgRow.schedule_mode;
    const dailyQuota = Math.max(1, Math.min(2000, Number(body.daily_quota ?? cfgRow.daily_quota ?? 5)));
    const w1 = Math.max(1, Math.min(2000, Number(body.week1_daily_quota ?? cfgRow.week1_daily_quota ?? 5)));
    const w2 = Math.max(1, Math.min(2000, Number(body.week2_daily_quota ?? cfgRow.week2_daily_quota ?? 10)));
    const isPaused = body.is_paused !== undefined ? Boolean(body.is_paused) : Boolean(cfgRow.is_paused);

    const updated = await sql.query(
      `UPDATE google_sheets_mail_merge_configs
       SET spreadsheet_id = $2,
           spreadsheet_url = COALESCE(NULLIF($3, ''), spreadsheet_url),
           sheet_name = $4,
           chrome_profile_label = $5,
           campaign_subject = COALESCE($6, campaign_subject),
           sender_display_name = COALESCE($7, sender_display_name),
           schedule_mode = $8,
           daily_quota = $9,
           week1_daily_quota = $10,
           week2_daily_quota = $11,
           is_paused = $12,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        cfgRow.id,
        parsedId,
        rawUrl,
        sheetName,
        profileLabel,
        body.campaign_subject !== undefined ? String(body.campaign_subject).slice(0, 300) : null,
        body.sender_display_name !== undefined ? String(body.sender_display_name).slice(0, 200) : null,
        scheduleMode,
        dailyQuota,
        w1,
        w2,
        isPaused,
      ]
    );
    return NextResponse.json({ status: "saved", config: sanitizeMailMergeConfig(updated[0]) });
  }

  if (action === "import_enrichment_batch") {
    const batchId = String(body.batch_id || "").trim();
    if (!batchId) return NextResponse.json({ detail: "batch_id required" }, { status: 400 });

    const bRows = await sql.query(
      "SELECT * FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
      [batchId, ownerId]
    );
    if (!bRows?.length) return NextResponse.json({ detail: "Batch not found" }, { status: 404 });

    const filterKey = normalizeEnrichmentFilterKey(body.filter || "only_email");
    const whereClause = buildEnrichmentWhereSql({
      batchId,
      filterKey: filterKey === "all" ? "only_email" : filterKey,
      statusFilter: "ALL",
    });

    const dbLeads = await sql.query(
      `SELECT business_name, source_business_name, email, normalized_phone, phone, website,
              original_keyword, personalized_subject, personalized_body, review_summary
       FROM enrichment_items
       WHERE ${whereClause.sql} AND has_email = TRUE AND email IS NOT NULL
       ORDER BY id ASC
       LIMIT 10000`,
      whereClause.values
    );

    const payload = (dbLeads || [])
      .filter((r: any) => isValidSimpleEmail(r.email))
      .map((r: any) => {
        const bName = String(r.business_name || r.source_business_name || "").trim();
        let subj = String(r.personalized_subject || "").trim();
        let msgBody = String(r.personalized_body || "").trim();
        if (!subj || !msgBody) {
          const gen = generatePersonalizedColdEmail({
            businessName: bName,
            originalKeyword: r.original_keyword,
            websiteDomain: r.website,
            reviewSummary: r.review_summary,
          });
          if (!subj) subj = gen.personalized_subject;
          if (!msgBody) msgBody = gen.personalized_body;
        }
        return {
          source_batch_name: bRows[0].name,
          recipient_email: String(r.email).trim().toLowerCase(),
          first_name: bName ? bName.split(/\s+/)[0].slice(0, 80) : "Team",
          last_name: "",
          business_name: bName,
          subject_line: subj,
          email_body: msgBody,
          website: r.website || "",
          phone: r.normalized_phone || r.phone || "",
          original_keyword: r.original_keyword || "",
          review_summary: r.review_summary || "",
        };
      });

    let insertedCount = 0;
    const CHUNK = 1500;
    for (let i = 0; i < payload.length; i += CHUNK) {
      const slice = payload.slice(i, i + CHUNK);
      const res = await sql.query(
        `INSERT INTO google_sheets_mail_merge_pool (
           workspace_id, config_id, source_batch_name, recipient_email, first_name, last_name,
           business_name, subject_line, email_body, website, phone, original_keyword, review_summary, pool_status
         )
         SELECT
           $1::int4, $2::int4, r.source_batch_name, r.recipient_email, r.first_name, r.last_name,
           r.business_name, r.subject_line, r.email_body, r.website, r.phone, r.original_keyword, r.review_summary, 'READY'
         FROM jsonb_to_recordset($3::jsonb) AS r(
           source_batch_name TEXT, recipient_email TEXT, first_name TEXT, last_name TEXT,
           business_name TEXT, subject_line TEXT, email_body TEXT, website TEXT, phone TEXT,
           original_keyword TEXT, review_summary TEXT
         )
         ON CONFLICT (workspace_id, LOWER(recipient_email)) DO NOTHING
         RETURNING id`,
        [workspaceId, cfgRow.id, JSON.stringify(slice)]
      );
      insertedCount += (res || []).length;
    }

    return NextResponse.json({
      imported_count: insertedCount,
      total_scanned: payload.length,
      duplicates_skipped: payload.length - insertedCount,
    });
  }

  if (action === "import_rows") {
    const rawRows: any[] = Array.isArray(body.rows) ? body.rows : [];
    const sourceName = String(body.source_name || "Uploaded Sheet").slice(0, 200);
    const valid = rawRows
      .filter((r) => isValidSimpleEmail(r.email))
      .slice(0, 10000)
      .map((r) => {
        const bName = String(r.business_name || "").trim();
        let subj = String(r.personalized_subject || r.subject || "").trim();
        let msgBody = String(r.personalized_body || r.body || "").trim();
        if (!subj || !msgBody) {
          const gen = generatePersonalizedColdEmail({
            businessName: bName,
            originalKeyword: r.original_keyword,
            websiteDomain: r.website,
          });
          if (!subj) subj = gen.personalized_subject;
          if (!msgBody) msgBody = gen.personalized_body;
        }
        return {
          source_batch_name: sourceName,
          recipient_email: String(r.email).trim().toLowerCase(),
          first_name: String(r.first_name || (bName ? bName.split(/\s+/)[0] : "Team")).slice(0, 80),
          last_name: String(r.last_name || "").slice(0, 80),
          business_name: bName,
          subject_line: subj,
          email_body: msgBody,
          website: String(r.website || ""),
          phone: String(r.phone || ""),
          original_keyword: String(r.original_keyword || ""),
          review_summary: String(r.review_summary || ""),
        };
      });

    if (valid.length === 0) {
      return NextResponse.json({ detail: "No valid email rows provided." }, { status: 400 });
    }

    let insertedCount = 0;
    const CHUNK = 1500;
    for (let i = 0; i < valid.length; i += CHUNK) {
      const slice = valid.slice(i, i + CHUNK);
      const res = await sql.query(
        `INSERT INTO google_sheets_mail_merge_pool (
           workspace_id, config_id, source_batch_name, recipient_email, first_name, last_name,
           business_name, subject_line, email_body, website, phone, original_keyword, review_summary, pool_status
         )
         SELECT
           $1::int4, $2::int4, r.source_batch_name, r.recipient_email, r.first_name, r.last_name,
           r.business_name, r.subject_line, r.email_body, r.website, r.phone, r.original_keyword, r.review_summary, 'READY'
         FROM jsonb_to_recordset($3::jsonb) AS r(
           source_batch_name TEXT, recipient_email TEXT, first_name TEXT, last_name TEXT,
           business_name TEXT, subject_line TEXT, email_body TEXT, website TEXT, phone TEXT,
           original_keyword TEXT, review_summary TEXT
         )
         ON CONFLICT (workspace_id, LOWER(recipient_email)) DO NOTHING
         RETURNING id`,
        [workspaceId, cfgRow.id, JSON.stringify(slice)]
      );
      insertedCount += (res || []).length;
    }

    return NextResponse.json({
      imported_count: insertedCount,
      total_scanned: valid.length,
      duplicates_skipped: valid.length - insertedCount,
    });
  }

  if (action === "update_pool_item") {
    const itemId = Number(body.item_id);
    if (!itemId) return NextResponse.json({ detail: "item_id required" }, { status: 400 });
    const updated = await sql.query(
      `UPDATE google_sheets_mail_merge_pool
       SET subject_line = COALESCE($1, subject_line),
           email_body = COALESCE($2, email_body),
           first_name = COALESCE($3, first_name),
           last_name = COALESCE($4, last_name)
       WHERE id = $5 AND workspace_id = $6 AND pool_status = 'READY'
       RETURNING *`,
      [
        body.subject_line !== undefined ? String(body.subject_line).slice(0, 300) : null,
        body.email_body !== undefined ? String(body.email_body).slice(0, 6000) : null,
        body.first_name !== undefined ? String(body.first_name).slice(0, 120) : null,
        body.last_name !== undefined ? String(body.last_name).slice(0, 120) : null,
        itemId,
        workspaceId,
      ]
    );
    return NextResponse.json({ updated: updated?.[0] || null });
  }

  if (action === "disconnect_google") {
    await sql.query(
      `UPDATE google_sheets_mail_merge_configs
       SET oauth_access_token_encrypted = NULL,
           oauth_refresh_token_encrypted = NULL,
           oauth_token_expires_at = NULL,
           connected_google_email = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [cfgRow.id]
    );
    return NextResponse.json({ disconnected: true });
  }

  return NextResponse.json({ detail: "Unsupported action" }, { status: 400 });
}
