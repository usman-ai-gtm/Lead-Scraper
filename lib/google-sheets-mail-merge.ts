/**
 * USMAN AI GTM — Google Sheets Native Mail Merge Studio Engine
 *
 * Implements:
 * - Strict workspace & Owner-controlled feature isolation
 * - Google OAuth (spreadsheets + userinfo.email) with AES-256-GCM encrypted token storage
 * - Idempotent Transactional CUT into Google Sheets:
 *     1. Reads sheet headers / existing emails in column A for live de-duplication
 *     2. Appends leads via Google Sheets API v4 spreadsheets.values.append
 *     3. ONLY AFTER verified HTTP 200 OK from Google Sheets API updates
 *        google_sheets_mail_merge_pool.pool_status = 'MOVED_TO_SHEET'
 * - Safe Weekly Warmup Ramp / Daily quota calculation
 */

import crypto from "node:crypto";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { encryptToken, decryptToken } from "@/lib/token-crypto";
import { resolveWorkspaceGmailOAuthCredentials } from "@/lib/platform-settings-db";

export interface MailMergeConfigPublic {
  id: number;
  workspace_id: number;
  spreadsheet_id: string | null;
  spreadsheet_url: string | null;
  sheet_name: string;
  connected_google_email: string | null;
  chrome_profile_label: string | null;
  google_connected: boolean;
  campaign_subject: string | null;
  sender_display_name: string | null;
  schedule_mode: "MANUAL" | "DAILY" | "WEEKLY_RAMP";
  daily_quota: number;
  week1_daily_quota: number;
  week2_daily_quota: number;
  effective_daily_quota: number;
  schedule_started_at: string | null;
  last_transfer_at: string | null;
  is_paused: boolean;
  total_transferred: number;
  last_error: string | null;
}

export async function ensureMailMergeSchema(sqlClient?: any) {
  const sql = sqlClient || (isNeonConfigured() ? getNeonSql() : null);
  if (!sql) return;
  await sql.query(`
    CREATE TABLE IF NOT EXISTS google_sheets_mail_merge_configs (
      id SERIAL PRIMARY KEY,
      workspace_id INTEGER NOT NULL,
      owner_user_id INTEGER NOT NULL,
      spreadsheet_id VARCHAR(200),
      spreadsheet_url TEXT,
      sheet_name VARCHAR(200) NOT NULL DEFAULT 'Sheet1',
      connected_google_email VARCHAR(255),
      chrome_profile_label VARCHAR(255),
      oauth_access_token_encrypted TEXT,
      oauth_refresh_token_encrypted TEXT,
      oauth_token_expires_at TIMESTAMPTZ,
      oauth_scopes TEXT,
      campaign_subject TEXT,
      sender_display_name VARCHAR(255),
      schedule_mode VARCHAR(30) NOT NULL DEFAULT 'MANUAL',
      daily_quota INTEGER NOT NULL DEFAULT 5,
      week1_daily_quota INTEGER NOT NULL DEFAULT 5,
      week2_daily_quota INTEGER NOT NULL DEFAULT 10,
      schedule_started_at TIMESTAMPTZ,
      last_transfer_at TIMESTAMPTZ,
      is_paused BOOLEAN NOT NULL DEFAULT FALSE,
      total_transferred INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await sql
    .query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_mail_merge_ws_unique ON google_sheets_mail_merge_configs (workspace_id)`)
    .catch(() => {});

  await sql.query(`
    CREATE TABLE IF NOT EXISTS google_sheets_mail_merge_pool (
      id SERIAL PRIMARY KEY,
      workspace_id INTEGER NOT NULL,
      config_id INTEGER NOT NULL REFERENCES google_sheets_mail_merge_configs(id) ON DELETE CASCADE,
      source_batch_name VARCHAR(255),
      recipient_email VARCHAR(255) NOT NULL,
      first_name VARCHAR(200),
      last_name VARCHAR(200),
      business_name VARCHAR(255),
      subject_line TEXT,
      email_body TEXT,
      website TEXT,
      phone VARCHAR(100),
      original_keyword VARCHAR(255),
      review_summary TEXT,
      pool_status VARCHAR(30) NOT NULL DEFAULT 'READY',
      target_spreadsheet_id VARCHAR(200),
      sheet_range VARCHAR(120),
      transfer_batch_id INTEGER,
      moved_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await sql
    .query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_mail_merge_pool_unique_email ON google_sheets_mail_merge_pool (workspace_id, LOWER(recipient_email))`)
    .catch(() => {});
  await sql
    .query(`CREATE INDEX IF NOT EXISTS idx_mail_merge_pool_status ON google_sheets_mail_merge_pool (workspace_id, pool_status, id)`)
    .catch(() => {});

  await sql.query(`
    CREATE TABLE IF NOT EXISTS google_sheets_mail_merge_transfers (
      id SERIAL PRIMARY KEY,
      config_id INTEGER NOT NULL REFERENCES google_sheets_mail_merge_configs(id) ON DELETE CASCADE,
      workspace_id INTEGER NOT NULL,
      actor_user_id INTEGER NOT NULL,
      idempotency_key VARCHAR(120) UNIQUE NOT NULL,
      requested_count INTEGER NOT NULL DEFAULT 0,
      transferred_count INTEGER NOT NULL DEFAULT 0,
      skipped_duplicate_count INTEGER NOT NULL DEFAULT 0,
      status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
      sheet_range VARCHAR(160),
      error_detail TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

export function parseSpreadsheetIdFromUrl(input: string): string | null {
  const s = String(input || "").trim();
  if (!s) return null;
  const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{15,120})/);
  if (m?.[1]) return m[1];
  if (/^[a-zA-Z0-9-_]{20,120}$/.test(s)) return s;
  return null;
}

export function computeEffectiveDailyQuota(cfg: any): number {
  const mode = String(cfg?.schedule_mode || "MANUAL").toUpperCase();
  if (mode === "WEEKLY_RAMP") {
    const startMs = cfg?.schedule_started_at ? new Date(cfg.schedule_started_at).getTime() : Date.now();
    const daysElapsed = Math.max(0, (Date.now() - startMs) / (1000 * 60 * 60 * 24));
    if (daysElapsed < 7) {
      return Math.max(1, Math.min(2000, Number(cfg?.week1_daily_quota || 5)));
    }
    return Math.max(1, Math.min(2000, Number(cfg?.week2_daily_quota || 10)));
  }
  return Math.max(1, Math.min(2000, Number(cfg?.daily_quota || 5)));
}

export function sanitizeMailMergeConfig(row: any): MailMergeConfigPublic {
  return {
    id: Number(row.id),
    workspace_id: Number(row.workspace_id),
    spreadsheet_id: row.spreadsheet_id || null,
    spreadsheet_url: row.spreadsheet_url || null,
    sheet_name: row.sheet_name || "Sheet1",
    connected_google_email: row.connected_google_email || null,
    chrome_profile_label: row.chrome_profile_label || null,
    google_connected: Boolean(row.oauth_access_token_encrypted || row.oauth_refresh_token_encrypted),
    campaign_subject: row.campaign_subject || null,
    sender_display_name: row.sender_display_name || null,
    schedule_mode: (String(row.schedule_mode || "MANUAL").toUpperCase() as any),
    daily_quota: Number(row.daily_quota || 5),
    week1_daily_quota: Number(row.week1_daily_quota || 5),
    week2_daily_quota: Number(row.week2_daily_quota || 10),
    effective_daily_quota: computeEffectiveDailyQuota(row),
    schedule_started_at: row.schedule_started_at || null,
    last_transfer_at: row.last_transfer_at || null,
    is_paused: Boolean(row.is_paused),
    total_transferred: Number(row.total_transferred || 0),
    last_error: row.last_error || null,
  };
}

export async function loadOrCreateMailMergeConfig(sql: any, workspaceId: number, ownerUserId: number) {
  await ensureMailMergeSchema(sql);
  const rows = await sql.query(
    `INSERT INTO google_sheets_mail_merge_configs (workspace_id, owner_user_id)
     VALUES ($1, $2)
     ON CONFLICT (workspace_id) DO UPDATE SET updated_at = google_sheets_mail_merge_configs.updated_at
     RETURNING *`,
    [workspaceId, ownerUserId]
  );
  return rows[0];
}

export async function resolveSheetsAccessToken(sql: any, cfgRow: any): Promise<string | null> {
  const encAccess = cfgRow?.oauth_access_token_encrypted;
  const encRefresh = cfgRow?.oauth_refresh_token_encrypted;
  const accessToken = encAccess ? decryptToken(String(encAccess)) : null;
  const refreshToken = encRefresh ? decryptToken(String(encRefresh)) : null;

  const expiresAt = cfgRow?.oauth_token_expires_at ? new Date(cfgRow.oauth_token_expires_at).getTime() : 0;
  const isExpiredOrSoon = !expiresAt || Date.now() > expiresAt - 120_000;

  if (accessToken && typeof accessToken === "string" && !isExpiredOrSoon) {
    return accessToken;
  }

  if (refreshToken && typeof refreshToken === "string") {
    const creds = await resolveWorkspaceGmailOAuthCredentials(Number(cfgRow.workspace_id || 1));
    if (creds.clientId && creds.clientSecret) {
      const refRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          refresh_token: refreshToken,
          grant_type: "refresh_token",
        }),
      });
      if (refRes.ok) {
        const refData = await refRes.json();
        const newAccess = String(refData.access_token || "");
        if (newAccess) {
          const expiresInSec = Number(refData.expires_in || 3500);
          await sql.query(
            `UPDATE google_sheets_mail_merge_configs
             SET oauth_access_token_encrypted = $2,
                 oauth_token_expires_at = NOW() + ($3::int4 * INTERVAL '1 second'),
                 last_error = NULL,
                 updated_at = NOW()
             WHERE id = $1`,
            [cfgRow.id, encryptToken(newAccess), Math.max(60, Math.floor(expiresInSec))]
          );
          return newAccess;
        }
      }
    }
  }

  return typeof accessToken === "string" ? accessToken : null;
}

export function normalizeSheetNameA1(rawSheetName: string): string {
  const clean = String(rawSheetName || "Sheet1").trim().replace(/['!\r\n]/g, "") || "Sheet1";
  return `'${clean}'`;
}

export const MAIL_MERGE_SHEET_HEADERS = [
  "Email",
  "First Name",
  "Last Name",
  "Business Name",
  "Subject",
  "Email Body",
  "Website",
  "Phone",
  "Keyword",
];

/**
 * Pure helper mapping Mail Merge pool rows + campaign defaults to Google Sheets rows.
 */
export function formatMailMergeSheetRows(poolItems: any[], configRow: any): string[][] {
  const defaultSubj = String(configRow?.campaign_subject || "Quick question for {{business_name}}").trim();
  return poolItems.map((it) => {
    const bName = String(it.business_name || "").trim();
    const fName = String(it.first_name || bName.split(/\s+/)[0] || "Team").trim();
    const lName = String(it.last_name || "").trim();
    const subj = String(it.subject_line || defaultSubj).replace(/\{\{business_name\}\}/gi, bName || "your team");
    const body = String(it.email_body || "").trim();
    return [
      String(it.recipient_email || "").trim().toLowerCase(),
      fName,
      lName,
      bName,
      subj,
      body,
      String(it.website || "").trim(),
      String(it.phone || "").trim(),
      String(it.original_keyword || "").trim(),
    ];
  });
}

export interface SheetsAppendAdapter {
  readColumnAAndHeaders: (spreadsheetId: string, sheetName: string, accessToken: string) => Promise<{
    hasHeaders: boolean;
    existingEmails: Set<string>;
  }>;
  appendRows: (spreadsheetId: string, sheetName: string, values: string[][], accessToken: string) => Promise<{
    updatedRange: string;
  }>;
}

export const liveGoogleSheetsAdapter: SheetsAppendAdapter = {
  async readColumnAAndHeaders(spreadsheetId, sheetName, accessToken) {
    const a1Sheet = normalizeSheetNameA1(sheetName);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(a1Sheet + "!A1:B2000")}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Google Sheets read failed (HTTP ${res.status}): ${txt.slice(0, 180)}`);
    }
    const json = await res.json();
    const rows: any[][] = Array.isArray(json?.values) ? json.values : [];
    const hasHeaders = rows.length > 0 && String(rows[0]?.[0] || "").toLowerCase().includes("email");
    const existingEmails = new Set<string>();
    for (const r of rows) {
      const e = String(r?.[0] || "").trim().toLowerCase();
      if (e.includes("@")) existingEmails.add(e);
    }
    return { hasHeaders, existingEmails };
  },

  async appendRows(spreadsheetId, sheetName, values, accessToken) {
    const a1Sheet = normalizeSheetNameA1(sheetName);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(a1Sheet + "!A1")}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values }),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      throw new Error(`Google Sheets append failed (HTTP ${res.status}): ${errTxt.slice(0, 200)}`);
    }
    const json = await res.json();
    const updatedRange = String(json?.updates?.updatedRange || `${sheetName}!A:I`);
    return { updatedRange };
  },
};

/**
 * Execute an idempotent Transactional CUT into Google Sheets.
 * Strictly ONLY updates pool_status = 'MOVED_TO_SHEET' AFTER verified Sheets append success!
 */
export async function executeTransactionalCutToGoogleSheet(
  sql: any,
  params: {
    workspaceId: number;
    actorUserId: number;
    requestedCount?: number;
    idempotencyKey?: string;
    adapter?: SheetsAppendAdapter;
  }
) {
  await ensureMailMergeSchema(sql);
  const cfg = await loadOrCreateMailMergeConfig(sql, params.workspaceId, params.actorUserId);
  if (!cfg.spreadsheet_id) {
    throw new Error("Configure a valid Google Sheet URL first.");
  }

  const adapter = params.adapter || liveGoogleSheetsAdapter;
  const idempKey =
    params.idempotencyKey?.trim() ||
    `mm-${params.workspaceId}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

  // 1. Idempotency check
  const prevTransfer = await sql
    .query("SELECT * FROM google_sheets_mail_merge_transfers WHERE idempotency_key = $1 LIMIT 1", [idempKey])
    .catch(() => []);
  if (prevTransfer?.[0] && prevTransfer[0].status === "COMPLETED") {
    return {
      idempotent_replay: true,
      transfer: prevTransfer[0],
      transferred_count: Number(prevTransfer[0].transferred_count || 0),
      skipped_duplicate_count: Number(prevTransfer[0].skipped_duplicate_count || 0),
      sheet_range: prevTransfer[0].sheet_range,
    };
  }

  let accessToken = "TEST_MODE_TOKEN";
  if (!params.adapter) {
    const resolved = await resolveSheetsAccessToken(sql, cfg);
    if (!resolved) {
      throw new Error("Connect Google account for Google Sheets access before transferring leads.");
    }
    accessToken = resolved;
  }

  const effectiveQuota = computeEffectiveDailyQuota(cfg);
  const limitCount = Math.max(1, Math.min(500, Number(params.requestedCount || effectiveQuota)));

  const readyRows = await sql.query(
    `SELECT * FROM google_sheets_mail_merge_pool
     WHERE workspace_id = $1 AND config_id = $2 AND pool_status = 'READY'
     ORDER BY id ASC
     LIMIT $3`,
    [params.workspaceId, cfg.id, limitCount]
  );

  if (!readyRows || readyRows.length === 0) {
    throw new Error("No READY leads remaining in the Mail Merge Pool.");
  }

  const transferInsert = await sql.query(
    `INSERT INTO google_sheets_mail_merge_transfers
       (config_id, workspace_id, actor_user_id, idempotency_key, requested_count, status)
     VALUES ($1, $2, $3, $4, $5, 'PENDING')
     ON CONFLICT (idempotency_key) DO UPDATE SET requested_count = EXCLUDED.requested_count
     RETURNING *`,
    [cfg.id, params.workspaceId, params.actorUserId, idempKey, readyRows.length]
  );
  const transferRow = transferInsert[0];

  try {
    const { hasHeaders, existingEmails } = await adapter.readColumnAAndHeaders(
      cfg.spreadsheet_id,
      cfg.sheet_name || "Sheet1",
      accessToken
    );

    const dupIds: number[] = [];
    const newItems: any[] = [];
    for (const r of readyRows) {
      const em = String(r.recipient_email || "").trim().toLowerCase();
      if (existingEmails.has(em)) {
        dupIds.push(Number(r.id));
      } else {
        newItems.push(r);
        existingEmails.add(em);
      }
    }

    const valuesToAppend: string[][] = [];
    if (!hasHeaders) valuesToAppend.push(MAIL_MERGE_SHEET_HEADERS);
    valuesToAppend.push(...formatMailMergeSheetRows(newItems, cfg));

    let updatedRange = `${cfg.sheet_name || "Sheet1"}!A:I`;
    if (newItems.length > 0) {
      const appendRes = await adapter.appendRows(
        cfg.spreadsheet_id,
        cfg.sheet_name || "Sheet1",
        valuesToAppend,
        accessToken
      );
      updatedRange = appendRes.updatedRange;
    }

    // ONLY AFTER verified Google Sheets API success do we mark READY -> MOVED_TO_SHEET
    if (newItems.length > 0) {
      const movedIds = newItems.map((x) => Number(x.id));
      await sql.query(
        `UPDATE google_sheets_mail_merge_pool
         SET pool_status = 'MOVED_TO_SHEET',
             target_spreadsheet_id = $2,
             sheet_range = $3,
             transfer_batch_id = $4,
             moved_at = NOW()
         WHERE id = ANY($1::int4[]) AND workspace_id = $5`,
        [movedIds, cfg.spreadsheet_id, updatedRange, transferRow.id, params.workspaceId]
      );
    }

    if (dupIds.length > 0) {
      await sql.query(
        `UPDATE google_sheets_mail_merge_pool
         SET pool_status = 'SKIPPED_DUPLICATE_IN_SHEET',
             target_spreadsheet_id = $2,
             transfer_batch_id = $3,
             moved_at = NOW()
         WHERE id = ANY($1::int4[]) AND workspace_id = $4`,
        [dupIds, cfg.spreadsheet_id, transferRow.id, params.workspaceId]
      );
    }

    await sql.query(
      `UPDATE google_sheets_mail_merge_configs
       SET total_transferred = total_transferred + $2,
           last_transfer_at = NOW(),
           schedule_started_at = COALESCE(schedule_started_at, NOW()),
           last_error = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [cfg.id, newItems.length]
    );

    const finished = await sql.query(
      `UPDATE google_sheets_mail_merge_transfers
       SET status = 'COMPLETED',
           transferred_count = $2,
           skipped_duplicate_count = $3,
           sheet_range = $4
       WHERE id = $1
       RETURNING *`,
      [transferRow.id, newItems.length, dupIds.length, updatedRange]
    );

    return {
      idempotent_replay: false,
      transfer: finished[0],
      transferred_count: newItems.length,
      skipped_duplicate_count: dupIds.length,
      sheet_range: updatedRange,
    };
  } catch (err: any) {
    const errMsg = String(err?.message || "Google Sheets transfer failed").slice(0, 450);
    await sql
      .query(
        "UPDATE google_sheets_mail_merge_transfers SET status = 'FAILED', error_detail = $2 WHERE id = $1",
        [transferRow.id, errMsg]
      )
      .catch(() => {});
    await sql
      .query("UPDATE google_sheets_mail_merge_configs SET last_error = $2, updated_at = NOW() WHERE id = $1", [
        cfg.id,
        errMsg,
      ])
      .catch(() => {});
    throw err;
  }
}
