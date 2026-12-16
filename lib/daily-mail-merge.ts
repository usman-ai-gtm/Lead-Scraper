/**
 * USMAN AI GTM — Owner-Only Daily Mail Merge Scheduler, One-by-One Review & Google Sheets Approval Engine
 *
 * Strictly integrated with Main Mail Merge (google_sheets_mail_merge_configs/pool/transfers),
 * Business Contact Enrichment, Lead Distributor, and Evidence Personalization.
 */

import crypto from "node:crypto";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { isValidSimpleEmail } from "@/lib/lead-distribution";
import {
  cleanDomain,
} from "@/lib/enrichment-website-researcher";
import {
  ensureMailMergeSchema,
  loadOrCreateMailMergeConfig,
  normalizeSheetNameA1,
  parseSpreadsheetIdFromUrl,
  resolveSheetsAccessToken,
  sanitizeMailMergeConfig,
} from "@/lib/google-sheets-mail-merge";
import {
  generateUniqueEvidenceBackedEmail,
  inspectBusinessEvidenceReal,
} from "@/lib/evidence-personalization";

export const MAPPABLE_MAIL_MERGE_FIELDS = [
  { key: "unique_record_id", label: "Unique Record ID", defaultHeader: "Unique Record ID", required: true },
  { key: "email_address", label: "Email Address", defaultHeader: "Email Address", required: true },
  { key: "business_name", label: "Business Name", defaultHeader: "Business Name", required: true },
  { key: "contact_name", label: "Contact Name", defaultHeader: "Contact Name", required: false },
  { key: "subject", label: "Subject", defaultHeader: "Subject", required: true },
  { key: "personalized_email_body", label: "Personalized Email Body", defaultHeader: "Personalized Email Body", required: true },
  { key: "website", label: "Website", defaultHeader: "Website", required: false },
  { key: "phone", label: "Phone", defaultHeader: "Phone", required: false },
  { key: "country", label: "Country", defaultHeader: "Country", required: false },
  { key: "city", label: "City", defaultHeader: "City", required: false },
  { key: "lead_source", label: "Lead Source", defaultHeader: "Lead Source", required: false },
  { key: "personalization_evidence", label: "Personalization Evidence", defaultHeader: "Personalization Evidence", required: false },
  { key: "evidence_url", label: "Evidence URL", defaultHeader: "Evidence URL", required: false },
  { key: "email_generation_reason", label: "Email Generation Reason", defaultHeader: "Email Generation Reason", required: false },
  { key: "scheduled_date", label: "Scheduled Date", defaultHeader: "Scheduled Date", required: false },
  { key: "scheduled_time", label: "Scheduled Time", defaultHeader: "Scheduled Time", required: false },
  { key: "approval_status", label: "Approval Status", defaultHeader: "Approval Status", required: false },
  { key: "import_timestamp", label: "Import Timestamp", defaultHeader: "Import Timestamp", required: false },
  { key: "lead_id", label: "Lead ID", defaultHeader: "Lead ID", required: false },
] as const;

export type MappableFieldKey = (typeof MAPPABLE_MAIL_MERGE_FIELDS)[number]["key"];

export interface DateRangeQuotaRule {
  id: string;
  label?: string;
  start_date: string; // YYYY-MM-DD in Asia/Karachi
  end_date: string;   // YYYY-MM-DD in Asia/Karachi
  daily_limit: number;
}

export interface WeeklyQuotaRule {
  week: number;
  daily_limit: number;
}

export interface DailySheetsAdapter {
  getSpreadsheetMeta: (
    spreadsheetId: string,
    accessToken: string
  ) => Promise<{
    title: string;
    worksheets: Array<{ sheetId: number; title: string; rowCount: number }>;
  }>;
  readSheetValues: (
    spreadsheetId: string,
    sheetName: string,
    rangeA1: string,
    accessToken: string
  ) => Promise<string[][]>;
  updateRowValues: (
    spreadsheetId: string,
    sheetName: string,
    rangeA1: string,
    values: string[][],
    accessToken: string
  ) => Promise<{ updatedRange: string }>;
  appendRows: (
    spreadsheetId: string,
    sheetName: string,
    values: string[][],
    accessToken: string
  ) => Promise<{ updatedRange: string }>;
}

export function getDefaultColumnMapping(): Record<MappableFieldKey, string> {
  const out: Record<string, string> = {};
  for (const f of MAPPABLE_MAIL_MERGE_FIELDS) {
    out[f.key] = f.defaultHeader;
  }
  return out as Record<MappableFieldKey, string>;
}

export function getKarachiDateParts(nowInput?: Date): {
  pktDate: string;
  pktTime: string;
  pktDateTimeLabel: string;
} {
  const d = nowInput || new Date();
  const ymdFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const timeFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const humanFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  return {
    pktDate: ymdFmt.format(d),
    pktTime: `${timeFmt.format(d)} PKT`,
    pktDateTimeLabel: `${humanFmt.format(d)} PKT`,
  };
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export function diffDaysYmd(startYmd: string, endYmd: string): number {
  const [y1, m1, d1] = startYmd.split("-").map(Number);
  const [y2, m2, d2] = endYmd.split("-").map(Number);
  const t1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const t2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.floor((t2 - t1) / 86400000);
}

export function indexToColumnLetter(idxZeroBased: number): string {
  let n = idxZeroBased + 1;
  let col = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col || "A";
}

export function parseRowNumberFromRange(updatedRange: string): number | null {
  const m = String(updatedRange || "").match(/![A-Z]+(\d+)(?::[A-Z]+(\d+))?/i);
  if (m?.[1]) return Number(m[1]);
  return null;
}

export const liveDailySheetsAdapter: DailySheetsAdapter = {
  async getSpreadsheetMeta(spreadsheetId, accessToken) {
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=properties.title,sheets.properties(sheetId,title,gridProperties.rowCount)`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Google Sheets read error (HTTP ${res.status}): ${txt.slice(0, 220)}`);
    }
    const json = await res.json();
    const title = String(json?.properties?.title || "Untitled Spreadsheet");
    const worksheets = (Array.isArray(json?.sheets) ? json.sheets : []).map((s: any) => ({
      sheetId: Number(s?.properties?.sheetId || 0),
      title: String(s?.properties?.title || "Sheet1"),
      rowCount: Number(s?.properties?.gridProperties?.rowCount || 1000),
    }));
    return { title, worksheets };
  },

  async readSheetValues(spreadsheetId, sheetName, rangeA1, accessToken) {
    const sheet = normalizeSheetNameA1(sheetName);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${sheet}!${rangeA1}`)}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Google Sheets header/row read failed (HTTP ${res.status}): ${txt.slice(0, 220)}`);
    }
    const json = await res.json();
    return Array.isArray(json?.values) ? json.values : [];
  },

  async updateRowValues(spreadsheetId, sheetName, rangeA1, values, accessToken) {
    const sheet = normalizeSheetNameA1(sheetName);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${sheet}!${rangeA1}`)}?valueInputOption=USER_ENTERED`;
    const res = await fetch(url, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Google Sheets write verification failed (HTTP ${res.status}): ${txt.slice(0, 220)}`);
    }
    const json = await res.json();
    return { updatedRange: String(json?.updatedRange || `${sheetName}!${rangeA1}`) };
  },

  async appendRows(spreadsheetId, sheetName, values, accessToken) {
    const sheet = normalizeSheetNameA1(sheetName);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${sheet}!A1`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Google Sheets insert failed (HTTP ${res.status}): ${txt.slice(0, 220)}`);
    }
    const json = await res.json();
    return { updatedRange: String(json?.updates?.updatedRange || `${sheetName}!A:S`) };
  },
};

export async function ensureDailyMailMergeSchema(sqlClient?: any) {
  const sql = sqlClient || (isNeonConfigured() ? getNeonSql() : null);
  if (!sql) return;
  await ensureMailMergeSchema(sql);
  await sql.query(`
    CREATE TABLE IF NOT EXISTS daily_mail_merge_schedules (
      id SERIAL PRIMARY KEY,
      workspace_id INTEGER NOT NULL UNIQUE,
      owner_user_id INTEGER NOT NULL,
      source_type VARCHAR(40) NOT NULL DEFAULT 'ENRICHMENT_BATCH',
      source_batch_id TEXT,
      source_name TEXT,
      schedule_status VARCHAR(24) NOT NULL DEFAULT 'PAUSED',
      schedule_mode VARCHAR(30) NOT NULL DEFAULT 'MANUAL_DAILY',
      manual_daily_limit INTEGER NOT NULL DEFAULT 5,
      today_override_limit INTEGER,
      today_override_date VARCHAR(16),
      today_override_reason TEXT,
      today_counter_reset_date VARCHAR(16),
      today_counter_reset_at TIMESTAMPTZ,
      weekly_start_date VARCHAR(16),
      weekly_length_days INTEGER NOT NULL DEFAULT 7,
      weekly_rules_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      date_ranges_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      column_mapping_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      spreadsheet_id VARCHAR(200),
      spreadsheet_title TEXT,
      spreadsheet_url TEXT,
      sheet_name VARCHAR(200) NOT NULL DEFAULT 'Sheet1',
      detected_headers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      last_connection_status VARCHAR(40) DEFAULT 'NOT_TESTED',
      last_connection_verified_at TIMESTAMPTZ,
      last_connection_error TEXT,
      last_worker_run_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await sql
    .query(`ALTER TABLE daily_mail_merge_schedules ADD COLUMN IF NOT EXISTS today_counter_reset_date VARCHAR(16)`)
    .catch(() => {});
  await sql
    .query(`ALTER TABLE daily_mail_merge_schedules ADD COLUMN IF NOT EXISTS today_counter_reset_at TIMESTAMPTZ`)
    .catch(() => {});

  await sql.query(`
    CREATE TABLE IF NOT EXISTS daily_mail_merge_items (
      id SERIAL PRIMARY KEY,
      schedule_id INTEGER NOT NULL REFERENCES daily_mail_merge_schedules(id) ON DELETE CASCADE,
      workspace_id INTEGER NOT NULL,
      owner_user_id INTEGER NOT NULL,
      unique_record_id VARCHAR(80) NOT NULL UNIQUE,
      source_type VARCHAR(40) NOT NULL DEFAULT 'ENRICHMENT_BATCH',
      source_record_id TEXT,
      lead_id INTEGER,
      source_batch_name TEXT,
      business_name TEXT,
      contact_name TEXT,
      recipient_email VARCHAR(255) NOT NULL,
      normalized_email VARCHAR(255) NOT NULL,
      website TEXT,
      normalized_domain VARCHAR(255),
      phone VARCHAR(100),
      country VARCHAR(120),
      city VARCHAR(120),
      lead_source TEXT,
      google_maps_url TEXT,
      rating REAL,
      review_count INTEGER,
      review_total_examined INTEGER DEFAULT 0,
      review_negative_count INTEGER DEFAULT 0,
      review_summary TEXT,
      website_findings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      evidence_items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      explanation_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      primary_evidence_url TEXT,
      personalization_reason TEXT,
      evidence_status VARCHAR(40) NOT NULL DEFAULT 'PENDING',
      subject_line TEXT,
      email_body TEXT,
      email_fingerprint VARCHAR(64),
      subject_fingerprint VARCHAR(64),
      similarity_score NUMERIC(6,4) DEFAULT 0,
      uniqueness_status VARCHAR(40) NOT NULL DEFAULT 'PENDING',
      review_status VARCHAR(40) NOT NULL DEFAULT 'PENDING_EXTRACT',
      import_status VARCHAR(40) NOT NULL DEFAULT 'NOT_IMPORTED',
      duplicate_reason TEXT,
      assigned_account_id INTEGER,
      assigned_account_email VARCHAR(255),
      locked_by VARCHAR(100),
      locked_at TIMESTAMPTZ,
      reviewed_by_user_id INTEGER,
      reviewed_at TIMESTAMPTZ,
      approved_by_user_id INTEGER,
      approved_at TIMESTAMPTZ,
      edited_by_user_id INTEGER,
      edited_at TIMESTAMPTZ,
      target_spreadsheet_id VARCHAR(200),
      target_spreadsheet_title TEXT,
      target_worksheet_name VARCHAR(200),
      sheet_row_number INTEGER,
      sheet_range VARCHAR(160),
      import_idempotency_key VARCHAR(120) UNIQUE,
      imported_pkt_date VARCHAR(20),
      imported_pkt_time VARCHAR(20),
      imported_at TIMESTAMPTZ,
      import_error TEXT,
      import_retry_count INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await sql
    .query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_mm_ws_email ON daily_mail_merge_items (workspace_id, normalized_email)`)
    .catch(() => {});

  await sql.query(`
    CREATE TABLE IF NOT EXISTS daily_mail_merge_audit_logs (
      id SERIAL PRIMARY KEY,
      schedule_id INTEGER REFERENCES daily_mail_merge_schedules(id) ON DELETE CASCADE,
      item_id INTEGER,
      workspace_id INTEGER NOT NULL,
      actor_user_id INTEGER,
      actor_label TEXT,
      action VARCHAR(64) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'SUCCESS',
      detail TEXT,
      meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      pkt_date VARCHAR(20),
      pkt_time VARCHAR(20),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

export async function loadOrCreateDailySchedule(sql: any, workspaceId: number, ownerUserId: number) {
  await ensureDailyMailMergeSchema(sql);
  const { pktDate } = getKarachiDateParts();
  const defaultWeeks: WeeklyQuotaRule[] = [
    { week: 1, daily_limit: 5 },
    { week: 2, daily_limit: 10 },
    { week: 3, daily_limit: 15 },
    { week: 4, daily_limit: 20 },
  ];
  const rows = await sql.query(
    `INSERT INTO daily_mail_merge_schedules (
       workspace_id, owner_user_id, weekly_start_date, weekly_rules_json, column_mapping_json
     ) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
     ON CONFLICT (workspace_id) DO UPDATE SET updated_at = daily_mail_merge_schedules.updated_at
     RETURNING *`,
    [workspaceId, ownerUserId, pktDate, JSON.stringify(defaultWeeks), JSON.stringify(getDefaultColumnMapping())]
  );
  return rows[0];
}

export async function logDailyAudit(
  sql: any,
  params: {
    scheduleId?: number | null;
    itemId?: number | null;
    workspaceId: number;
    actorUserId?: number | null;
    actorLabel?: string | null;
    action: string;
    status?: string;
    detail?: string | null;
    meta?: Record<string, any>;
  }
) {
  const pkt = getKarachiDateParts();
  await sql
    .query(
      `INSERT INTO daily_mail_merge_audit_logs (
         schedule_id, item_id, workspace_id, actor_user_id, actor_label,
         action, status, detail, meta_json, pkt_date, pkt_time
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)`,
      [
        params.scheduleId ?? null,
        params.itemId ?? null,
        params.workspaceId,
        params.actorUserId ?? null,
        params.actorLabel || "Master Owner",
        params.action,
        params.status || "SUCCESS",
        params.detail || null,
        JSON.stringify(params.meta || {}),
        pkt.pktDate,
        pkt.pktTime,
      ]
    )
    .catch(() => {});
}

export function resolveDailyQuotaForPktDate(
  schedule: any,
  targetPktDate: string
): {
  target_limit: number;
  source: "TODAY_OVERRIDE" | "DATE_RANGE" | "WEEKLY_SCHEDULE" | "MANUAL_DAILY";
  rule_label: string;
  week_number: number | null;
} {
  if (
    schedule?.today_override_date === targetPktDate &&
    schedule?.today_override_limit != null &&
    Number(schedule.today_override_limit) >= 0
  ) {
    return {
      target_limit: Math.max(0, Math.min(2000, Number(schedule.today_override_limit))),
      source: "TODAY_OVERRIDE",
      rule_label: schedule.today_override_reason || `Manual override for ${targetPktDate}`,
      week_number: null,
    };
  }

  const mode = String(schedule?.schedule_mode || "MANUAL_DAILY").toUpperCase();
  const manualDefault = Math.max(0, Math.min(2000, Number(schedule?.manual_daily_limit ?? 5)));

  if (mode === "DATE_RANGE") {
    const ranges: DateRangeQuotaRule[] = Array.isArray(schedule?.date_ranges_json) ? schedule.date_ranges_json : [];
    const matched = ranges.find(
      (r) =>
        r?.start_date &&
        r?.end_date &&
        targetPktDate >= String(r.start_date) &&
        targetPktDate <= String(r.end_date)
    );
    if (matched) {
      return {
        target_limit: Math.max(0, Math.min(2000, Number(matched.daily_limit ?? manualDefault))),
        source: "DATE_RANGE",
        rule_label: matched.label || `${matched.start_date} to ${matched.end_date}`,
        week_number: null,
      };
    }
    return {
      target_limit: manualDefault,
      source: "DATE_RANGE",
      rule_label: `Default daily fallback (${targetPktDate} outside configured ranges)`,
      week_number: null,
    };
  }

  if (mode === "WEEKLY_SCHEDULE") {
    const startYmd = String(schedule?.weekly_start_date || targetPktDate);
    const weekLen = Math.max(1, Math.min(31, Number(schedule?.weekly_length_days || 7)));
    const elapsedDays = Math.max(0, diffDaysYmd(startYmd, targetPktDate));
    const weekNumber = Math.floor(elapsedDays / weekLen) + 1;
    const rules: WeeklyQuotaRule[] = Array.isArray(schedule?.weekly_rules_json) ? schedule.weekly_rules_json : [];
    const sorted = [...rules].sort((a, b) => Number(a.week) - Number(b.week));
    const exact = sorted.find((r) => Number(r.week) === weekNumber);
    const fallbackRule = sorted.length > 0 ? sorted[sorted.length - 1] : null;
    const chosenLimit = exact
      ? Number(exact.daily_limit)
      : fallbackRule
      ? Number(fallbackRule.daily_limit)
      : manualDefault;
    return {
      target_limit: Math.max(0, Math.min(2000, chosenLimit)),
      source: "WEEKLY_SCHEDULE",
      rule_label: `Week ${weekNumber} (${weekLen}-day cycle from ${startYmd})`,
      week_number: weekNumber,
    };
  }

  return {
    target_limit: manualDefault,
    source: "MANUAL_DAILY",
    rule_label: `Manual daily mode (${manualDefault}/day)`,
    week_number: null,
  };
}

export function buildWeeklyProgressSummary(schedule: any, allItems: any[]) {
  const { pktDate } = getKarachiDateParts();
  const startYmd = String(schedule?.weekly_start_date || pktDate);
  const weekLen = Math.max(1, Math.min(31, Number(schedule?.weekly_length_days || 7)));
  const rules: WeeklyQuotaRule[] = Array.isArray(schedule?.weekly_rules_json) && schedule.weekly_rules_json.length > 0
    ? schedule.weekly_rules_json
    : [
        { week: 1, daily_limit: 5 },
        { week: 2, daily_limit: 10 },
        { week: 3, daily_limit: 15 },
        { week: 4, daily_limit: 20 },
      ];

  const sortedRules = [...rules].sort((a, b) => Number(a.week) - Number(b.week));
  const pendingApprovalCount = allItems.filter((it) => it.review_status === "READY_FOR_REVIEW").length;

  return sortedRules.map((rule) => {
    const wk = Number(rule.week);
    const wStart = addDaysYmd(startYmd, (wk - 1) * weekLen);
    const wEnd = addDaysYmd(wStart, weekLen - 1);
    const dailyLimit = Math.max(0, Number(rule.daily_limit || 0));
    const plannedQty = dailyLimit * weekLen;
    const importedInWeek = allItems.filter(
      (it) =>
        it.import_status === "IMPORTED" &&
        it.imported_pkt_date &&
        String(it.imported_pkt_date) >= wStart &&
        String(it.imported_pkt_date) <= wEnd
    ).length;

    return {
      week: wk,
      start_date: wStart,
      end_date: wEnd,
      daily_limit: dailyLimit,
      planned_quantity: plannedQty,
      completed_quantity: importedInWeek,
      remaining_quantity: Math.max(0, plannedQty - importedInWeek),
      pending_approvals: pktDate >= wStart && pktDate <= wEnd ? pendingApprovalCount : 0,
      imported_records: importedInWeek,
      is_current_week: pktDate >= wStart && pktDate <= wEnd,
    };
  });
}

export function suggestHeaderMapping(headers: string[], currentMapping?: Record<string, string>) {
  const existing = { ...getDefaultColumnMapping(), ...(currentMapping || {}) };
  const cleanHeaders = headers.map((h) => String(h || "").trim()).filter(Boolean);
  if (cleanHeaders.length === 0) return existing;

  const normHeaderMap = new Map<string, string>();
  for (const h of cleanHeaders) {
    normHeaderMap.set(h.toLowerCase().replace(/[^a-z0-9]/g, ""), h);
  }

  const aliases: Record<MappableFieldKey, string[]> = {
    unique_record_id: ["uniquerecordid", "recordid", "uniqueid"],
    email_address: ["emailaddress", "email", "recipientemail", "businessemail"],
    business_name: ["businessname", "companyname", "company", "organization"],
    contact_name: ["contactname", "firstname", "name", "contact"],
    subject: ["subject", "subjectline", "emailsubject"],
    personalized_email_body: ["personalizedemailbody", "emailbody", "body", "personalizedbody", "message"],
    website: ["website", "websiteurl", "url", "domain"],
    phone: ["phone", "phonenumber", "mobile", "telephone"],
    country: ["country"],
    city: ["city", "location"],
    lead_source: ["leadsource", "source", "keyword", "originalkeyword"],
    personalization_evidence: ["personalizationevidence", "evidence", "observedfinding"],
    evidence_url: ["evidenceurl", "sourceurl", "proofurl"],
    email_generation_reason: ["emailgenerationreason", "personalizationreason", "reason", "whycreated"],
    scheduled_date: ["scheduleddate", "date", "importdate"],
    scheduled_time: ["scheduledtime", "time", "importtime"],
    approval_status: ["approvalstatus", "status"],
    import_timestamp: ["importtimestamp", "timestamp", "importedat"],
    lead_id: ["leadid"],
  };

  for (const field of MAPPABLE_MAIL_MERGE_FIELDS) {
    const curVal = existing[field.key];
    // Preserve explicit match if it already exists in sheet headers
    if (curVal && cleanHeaders.includes(curVal)) continue;
    for (const a of aliases[field.key] || []) {
      const hit = normHeaderMap.get(a);
      if (hit) {
        existing[field.key] = hit;
        break;
      }
    }
  }
  return existing;
}

export async function inspectAndVerifySheetConnection(
  sql: any,
  schedule: any,
  cfgRow: any,
  opts: {
    spreadsheetUrlOrId?: string;
    sheetName?: string;
    testWrite?: boolean;
    adapter?: DailySheetsAdapter;
  }
) {
  const rawUrl = String(opts.spreadsheetUrlOrId || schedule?.spreadsheet_url || cfgRow?.spreadsheet_url || "").trim();
  const sheetId = rawUrl
    ? parseSpreadsheetIdFromUrl(rawUrl)
    : schedule?.spreadsheet_id || cfgRow?.spreadsheet_id;

  if (!sheetId) {
    throw new Error("Paste a valid Google Spreadsheet URL (https://docs.google.com/spreadsheets/d/...) first.");
  }

  const adapter = opts.adapter || liveDailySheetsAdapter;
  let token = "TEST_TOKEN";
  if (!opts.adapter) {
    const resolved = await resolveSheetsAccessToken(sql, cfgRow);
    if (!resolved) {
      throw new Error(
        "Google OAuth authorization is required. Click 'Connect Google Account' so the app has spreadsheets access."
      );
    }
    token = resolved;
  }

  const meta = await adapter.getSpreadsheetMeta(sheetId, token);
  const requestedTab = String(opts.sheetName || schedule?.sheet_name || cfgRow?.sheet_name || "").trim();
  const chosenTab =
    requestedTab && meta.worksheets.some((w) => w.title === requestedTab)
      ? requestedTab
      : requestedTab || meta.worksheets[0]?.title || "Sheet1";

  const rows = await adapter.readSheetValues(sheetId, chosenTab, "A1:Z5000", token);
  const rawHeaders = Array.isArray(rows[0]) ? rows[0].map((c) => String(c || "").trim()) : [];
  const hasExistingHeaders = rawHeaders.some((h) => h.length > 0);
  const nextMapping = suggestHeaderMapping(rawHeaders, schedule?.column_mapping_json);

  let writeVerified = false;
  let writeNotice = "Read verified. Click 'Test Read & Write' to confirm edit permission.";
  if (opts.testWrite) {
    if (!hasExistingHeaders) {
      const orderedHeaders = MAPPABLE_MAIL_MERGE_FIELDS.map(
        (f) => nextMapping[f.key] || f.defaultHeader
      );
      const endCol = indexToColumnLetter(orderedHeaders.length - 1);
      await adapter.updateRowValues(sheetId, chosenTab, `A1:${endCol}1`, [orderedHeaders], token);
      writeVerified = true;
      writeNotice = `Read & Write verified — initialized ${orderedHeaders.length} column headers cleanly in Row 1 of "${chosenTab}".`;
    } else {
      const endCol = indexToColumnLetter(rawHeaders.length - 1);
      await adapter.updateRowValues(sheetId, chosenTab, `A1:${endCol}1`, [rawHeaders], token);
      writeVerified = true;
      writeNotice = `Read & Write verified cleanly against existing headers (${rawHeaders.length} column(s)) in "${chosenTab}" without altering sheet data.`;
    }
  }

  const finalHeaders =
    hasExistingHeaders
      ? rawHeaders
      : opts.testWrite
      ? MAPPABLE_MAIL_MERGE_FIELDS.map((f) => nextMapping[f.key] || f.defaultHeader)
      : [];

  await sql.query(
    `UPDATE daily_mail_merge_schedules
     SET spreadsheet_id = $2,
         spreadsheet_title = $3,
         spreadsheet_url = COALESCE(NULLIF($4, ''), spreadsheet_url),
         sheet_name = $5,
         detected_headers_json = $6::jsonb,
         column_mapping_json = $7::jsonb,
         last_connection_status = $8,
         last_connection_verified_at = NOW(),
         last_connection_error = NULL,
         updated_at = NOW()
     WHERE id = $1`,
    [
      schedule.id,
      sheetId,
      meta.title,
      rawUrl || `https://docs.google.com/spreadsheets/d/${sheetId}/edit`,
      chosenTab,
      JSON.stringify(finalHeaders),
      JSON.stringify(nextMapping),
      writeVerified ? "READ_WRITE_VERIFIED" : "READ_VERIFIED",
    ]
  );

  // Sync Main Mail Merge config identically
  await sql.query(
    `UPDATE google_sheets_mail_merge_configs
     SET spreadsheet_id = $2,
         spreadsheet_url = COALESCE(NULLIF($3, ''), spreadsheet_url),
         sheet_name = $4,
         last_error = NULL,
         updated_at = NOW()
     WHERE id = $1`,
    [cfgRow.id, sheetId, rawUrl || `https://docs.google.com/spreadsheets/d/${sheetId}/edit`, chosenTab]
  );

  return {
    spreadsheet_id: sheetId,
    spreadsheet_title: meta.title,
    worksheets: meta.worksheets,
    selected_worksheet: chosenTab,
    detected_headers: finalHeaders,
    column_mapping: nextMapping,
    existing_row_count: Math.max(0, rows.length - (hasExistingHeaders ? 1 : 0)),
    read_verified: true,
    write_verified: writeVerified,
    message: writeNotice,
  };
}

function buildMappedRowForSheet(params: {
  item: any;
  sheetHeaders: string[];
  columnMapping: Record<string, string>;
  pktDate: string;
  pktTime: string;
  importedIso: string;
}): { rowValues: string[]; effectiveHeaders: string[] } {
  const { item, sheetHeaders, columnMapping, pktDate, pktTime, importedIso } = params;
  const mapping = { ...getDefaultColumnMapping(), ...(columnMapping || {}) };
  const evItems: any[] = Array.isArray(item.evidence_items_json) ? item.evidence_items_json : [];
  const evSummary = evItems
    .slice(0, 3)
    .map((e) => `${e.evidence_type}: ${e.finding} (${e.source_url})`)
    .join(" | ");

  const fieldValueByKey: Record<MappableFieldKey, string> = {
    unique_record_id: String(item.unique_record_id || ""),
    email_address: String(item.normalized_email || item.recipient_email || "").trim().toLowerCase(),
    business_name: String(item.business_name || ""),
    contact_name: String(item.contact_name || ""),
    subject: String(item.subject_line || ""),
    personalized_email_body: String(item.email_body || ""),
    website: String(item.website || ""),
    phone: String(item.phone || ""),
    country: String(item.country || ""),
    city: String(item.city || ""),
    lead_source: String(item.lead_source || item.source_batch_name || ""),
    personalization_evidence: evSummary || String(item.review_summary || ""),
    evidence_url: String(item.primary_evidence_url || item.website || item.google_maps_url || ""),
    email_generation_reason: String(item.personalization_reason || item.explanation_json?.summary_reason || ""),
    scheduled_date: pktDate,
    scheduled_time: pktTime,
    approval_status: "APPROVED",
    import_timestamp: `${pktDate} ${pktTime} (${importedIso})`,
    lead_id: item.lead_id ? String(item.lead_id) : item.source_record_id ? String(item.source_record_id) : "",
  };

  const effectiveHeaders =
    sheetHeaders.length > 0
      ? [...sheetHeaders]
      : MAPPABLE_MAIL_MERGE_FIELDS.map((f) => mapping[f.key] || f.defaultHeader);

  // Reverse index header -> mappable field key
  const headerToKey = new Map<string, MappableFieldKey>();
  for (const f of MAPPABLE_MAIL_MERGE_FIELDS) {
    const targetHeader = String(mapping[f.key] || f.defaultHeader).trim();
    if (targetHeader) headerToKey.set(targetHeader.toLowerCase(), f.key);
  }

  const rowValues = effectiveHeaders.map((hdr) => {
    const matchedKey = headerToKey.get(String(hdr || "").trim().toLowerCase());
    if (matchedKey) return fieldValueByKey[matchedKey] ?? "";
    // Also fallback if sheet header itself matches canonical field label/key directly
    const norm = String(hdr || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
    if (norm === "email" || norm === "emailaddress") return fieldValueByKey.email_address;
    if (norm === "businessname" || norm === "company" || norm === "companyname") return fieldValueByKey.business_name;
    if (norm === "firstname" || norm === "contactname") return fieldValueByKey.contact_name;
    if (norm === "subject" || norm === "subjectline") return fieldValueByKey.subject;
    if (norm === "emailbody" || norm === "personalizedemailbody" || norm === "body") return fieldValueByKey.personalized_email_body;
    if (norm === "uniquerecordid" || norm === "recordid") return fieldValueByKey.unique_record_id;
    return "";
  });

  return { rowValues, effectiveHeaders };
}

function findDuplicateInSheetRows(
  rows: string[][],
  headers: string[],
  columnMapping: Record<string, string>,
  targetEmail: string,
  targetUniqueId: string
): { found: boolean; rowNumber: number | null; reason: string | null } {
  if (!rows || rows.length <= 1) return { found: false, rowNumber: null, reason: null };
  const hdrs = headers.length > 0 ? headers : rows[0] || [];
  const mapping = { ...getDefaultColumnMapping(), ...(columnMapping || {}) };
  const emailColHeader = String(mapping.email_address || "Email Address").toLowerCase();
  const uidColHeader = String(mapping.unique_record_id || "Unique Record ID").toLowerCase();

  let emailIdx = hdrs.findIndex((h) => String(h || "").trim().toLowerCase() === emailColHeader);
  if (emailIdx < 0) emailIdx = hdrs.findIndex((h) => String(h || "").toLowerCase().includes("email"));
  let uidIdx = hdrs.findIndex((h) => String(h || "").trim().toLowerCase() === uidColHeader);
  if (uidIdx < 0) uidIdx = hdrs.findIndex((h) => String(h || "").toLowerCase().includes("unique"));

  const cleanEmail = targetEmail.trim().toLowerCase();
  const cleanUid = targetUniqueId.trim();

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const rowEmail = emailIdx >= 0 ? String(r[emailIdx] || "").trim().toLowerCase() : "";
    const rowUid = uidIdx >= 0 ? String(r[uidIdx] || "").trim() : "";
    if (cleanUid && rowUid && rowUid === cleanUid) {
      return { found: true, rowNumber: i + 1, reason: `Unique Record ID ${cleanUid} already exists at Sheet row ${i + 1}` };
    }
    if (cleanEmail && rowEmail && rowEmail === cleanEmail) {
      return { found: true, rowNumber: i + 1, reason: `Email ${cleanEmail} already exists at Sheet row ${i + 1}` };
    }
    // Fallback full-row scan if headers didn't align cleanly
    if (emailIdx < 0 && r.some((cell) => String(cell || "").trim().toLowerCase() === cleanEmail)) {
      return { found: true, rowNumber: i + 1, reason: `Email ${cleanEmail} found in Sheet row ${i + 1}` };
    }
  }
  return { found: false, rowNumber: null, reason: null };
}

export async function getImportedTodayPktCount(sql: any, workspaceId: number, schedule: any): Promise<number> {
  const { pktDate } = getKarachiDateParts();
  const resetMatchesToday = schedule?.today_counter_reset_date === pktDate && schedule?.today_counter_reset_at;
  const rows = resetMatchesToday
    ? await sql.query(
        `SELECT COUNT(*)::int AS cnt FROM daily_mail_merge_items
         WHERE workspace_id = $1 AND import_status = 'IMPORTED'
           AND imported_pkt_date = $2 AND imported_at > $3`,
        [workspaceId, pktDate, schedule.today_counter_reset_at]
      )
    : await sql.query(
        `SELECT COUNT(*)::int AS cnt FROM daily_mail_merge_items
         WHERE workspace_id = $1 AND import_status = 'IMPORTED' AND imported_pkt_date = $2`,
        [workspaceId, pktDate]
      );
  return Number(rows?.[0]?.cnt || 0);
}

/**
 * Extracts raw leads cleanly into daily_mail_merge_items queue with upfront email/domain deduplication.
 * Never alters original enrichment batches or sends unapproved items.
 */
export async function extractSourceRecordsToDailyQueue(
  sql: any,
  params: {
    schedule: any;
    workspaceId: number;
    ownerId: number;
    sourceType: "ENRICHMENT_BATCH" | "DISTRIBUTOR" | "SAVED_LEADS" | "MAIN_POOL" | "FILE_ROWS";
    sourceBatchId?: string;
    sourceName?: string;
    rows?: any[];
    limit?: number;
  }
) {
  const { schedule, workspaceId, ownerId, sourceType } = params;
  const cap = Math.max(1, Math.min(2000, Number(params.limit || 250)));
  let rawCandidates: any[] = [];
  let sourceLabel = params.sourceName || sourceType;

  if (sourceType === "FILE_ROWS") {
    rawCandidates = Array.isArray(params.rows) ? params.rows.slice(0, cap) : [];
  } else if (sourceType === "ENRICHMENT_BATCH") {
    const batchId = String(params.sourceBatchId || schedule.source_batch_id || "").trim();
    if (!batchId) throw new Error("Select an Enrichment Batch first.");
    const bRows = await sql.query("SELECT id, name FROM enrichment_batches WHERE id = $1 LIMIT 1", [batchId]);
    sourceLabel = bRows?.[0]?.name || batchId;
    rawCandidates = await sql.query(
      `SELECT id AS source_record_id, business_name, source_business_name, email, normalized_phone, phone,
              website, country, city, original_keyword, google_maps_url, email_source_url, rating,
              review_count, review_total_examined, review_negative_count, review_summary,
              review_evidence, opportunity_analysis
       FROM enrichment_items
       WHERE batch_id = $1 AND has_email = TRUE AND email IS NOT NULL
       ORDER BY id ASC
       LIMIT $2`,
      [batchId, cap]
    );
  } else if (sourceType === "DISTRIBUTOR") {
    const distId = String(params.sourceBatchId || "").trim();
    if (!distId) throw new Error("Select a Lead Distribution batch first.");
    const dRows = await sql.query("SELECT id, name FROM lead_distributions WHERE id = $1 LIMIT 1", [distId]);
    sourceLabel = dRows?.[0]?.name || distId;
    rawCandidates = await sql.query(
      `SELECT id AS source_record_id, lead_id, business_name, contact_name, email, phone, website,
              original_keyword, review_summary, opportunity_analysis, source_urls_json,
              sender_account_id AS assigned_account_id, sender_email AS assigned_account_email
       FROM lead_distribution_items
       WHERE distribution_id = $1 AND owner_user_id = $2
       ORDER BY id ASC
       LIMIT $3`,
      [distId, ownerId, cap]
    );
  } else if (sourceType === "SAVED_LEADS") {
    sourceLabel = "Workspace Discovered & Saved Leads";
    rawCandidates = await sql.query(
      `SELECT id AS lead_id, id AS source_record_id, business_name, email, phone, website, country, city,
              search_keyword AS original_keyword, source AS lead_source, source_url AS email_source_url,
              rating, review_count, pain_points AS review_summary
       FROM leads
       WHERE workspace_id = $1 AND email IS NOT NULL AND TRIM(email) != ''
       ORDER BY id DESC
       LIMIT $2`,
      [workspaceId, cap]
    );
  } else if (sourceType === "MAIN_POOL") {
    sourceLabel = "Main Mail Merge READY Pool";
    rawCandidates = await sql.query(
      `SELECT id AS source_record_id, business_name, first_name, last_name, recipient_email AS email,
              phone, website, original_keyword, review_summary, source_batch_name AS lead_source
       FROM google_sheets_mail_merge_pool
       WHERE workspace_id = $1 AND pool_status = 'READY'
       ORDER BY id ASC
       LIMIT $2`,
      [workspaceId, cap]
    );
  }

  // Load cross-module exclusion / duplicate sets cleanly
  const [existingDaily, existingMovedPool, suppressedRows, sentCampaignRows] = await Promise.all([
    sql.query("SELECT normalized_email, normalized_domain FROM daily_mail_merge_items WHERE workspace_id = $1", [workspaceId]),
    sql.query("SELECT LOWER(TRIM(recipient_email)) AS e FROM google_sheets_mail_merge_pool WHERE workspace_id = $1 AND pool_status = 'MOVED_TO_SHEET'", [workspaceId]).catch(() => []),
    sql.query("SELECT LOWER(TRIM(email)) AS e FROM email_suppressions WHERE workspace_id = $1", [workspaceId]).catch(() => []),
    sql.query("SELECT LOWER(TRIM(email)) AS e FROM cold_campaign_recipients WHERE workspace_id = $1 AND status IN ('Sent', 'OptedOut')", [workspaceId]).catch(() => []),
  ]);

  const seenEmails = new Set<string>();
  const seenDomains = new Set<string>();
  for (const r of existingDaily || []) {
    if (r.normalized_email) seenEmails.add(String(r.normalized_email).toLowerCase());
    if (r.normalized_domain) seenDomains.add(String(r.normalized_domain).toLowerCase());
  }
  const blockedCrossModule = new Set<string>([
    ...(existingMovedPool || []).map((r: any) => String(r.e || "").toLowerCase()),
    ...(suppressedRows || []).map((r: any) => String(r.e || "").toLowerCase()),
    ...(sentCampaignRows || []).map((r: any) => String(r.e || "").toLowerCase()),
  ]);

  let extractedCount = 0;
  let duplicateSkippedCount = 0;
  let invalidSkippedCount = 0;
  let suppressedSkippedCount = 0;

  for (const c of rawCandidates) {
    const rawEmail = String(c.email || c.recipient_email || "").trim().toLowerCase();
    if (!isValidSimpleEmail(rawEmail)) {
      invalidSkippedCount++;
      continue;
    }
    if (blockedCrossModule.has(rawEmail)) {
      suppressedSkippedCount++;
      continue;
    }
    if (seenEmails.has(rawEmail)) {
      duplicateSkippedCount++;
      continue;
    }

    const dom = cleanDomain(String(c.website || "")) || "";
    const emailDom = rawEmail.split("@")[1] || "";
    const effectiveDomain = dom || (/^(gmail|yahoo|outlook|hotmail|icloud|aol|proton)/i.test(emailDom) ? "" : emailDom);
    const domainAlreadyUsed = Boolean(effectiveDomain && seenDomains.has(effectiveDomain));

    seenEmails.add(rawEmail);
    if (effectiveDomain) seenDomains.add(effectiveDomain);

    const uniqueRecordId = `DMM-${crypto
      .createHash("sha256")
      .update(`${workspaceId}:${rawEmail}`)
      .digest("hex")
      .slice(0, 14)
      .toUpperCase()}`;

    const urlsJson = c.source_urls_json && typeof c.source_urls_json === "object" ? c.source_urls_json : {};
    const contactName = String(
      c.contact_name || [c.first_name, c.last_name].filter(Boolean).join(" ") || ""
    ).trim();

    const ins = await sql.query(
      `INSERT INTO daily_mail_merge_items (
         schedule_id, workspace_id, owner_user_id, unique_record_id, source_type, source_record_id,
         lead_id, source_batch_name, business_name, contact_name, recipient_email, normalized_email,
         website, normalized_domain, phone, country, city, lead_source, google_maps_url,
         rating, review_count, review_total_examined, review_negative_count, review_summary,
         primary_evidence_url, review_status, duplicate_reason, assigned_account_id, assigned_account_email
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29)
       ON CONFLICT (workspace_id, normalized_email) DO NOTHING
       RETURNING id`,
      [
        schedule.id,
        workspaceId,
        ownerId,
        uniqueRecordId,
        sourceType,
        c.source_record_id ? String(c.source_record_id) : null,
        c.lead_id ? Number(c.lead_id) : null,
        sourceLabel.slice(0, 240),
        String(c.business_name || c.source_business_name || "").trim() || null,
        contactName || null,
        rawEmail,
        rawEmail,
        String(c.website || "").trim() || null,
        effectiveDomain || null,
        String(c.normalized_phone || c.phone || "").trim() || null,
        String(c.country || "").trim() || null,
        String(c.city || "").trim() || null,
        String(c.lead_source || sourceLabel).trim() || null,
        String(c.google_maps_url || urlsJson.google_maps_url || "").trim() || null,
        c.rating != null ? Number(c.rating) : null,
        c.review_count != null ? Number(c.review_count) : null,
        Number(c.review_total_examined || 0),
        Number(c.review_negative_count || 0),
        c.review_summary ? String(c.review_summary) : null,
        String(c.email_source_url || urlsJson.email_source_url || c.google_maps_url || c.website || "").trim() || null,
        domainAlreadyUsed ? "DUPLICATE_DETECTED" : "PENDING_EXTRACT",
        domainAlreadyUsed ? `Same business domain "${effectiveDomain}" is already queued or processed in this schedule.` : null,
        c.assigned_account_id ? Number(c.assigned_account_id) : null,
        c.assigned_account_email ? String(c.assigned_account_email) : null,
      ]
    );
    if (ins?.length) {
      if (domainAlreadyUsed) duplicateSkippedCount++;
      else extractedCount++;
    } else {
      duplicateSkippedCount++;
    }
  }

  await sql.query(
    `UPDATE daily_mail_merge_schedules
     SET source_type = $2,
         source_batch_id = COALESCE($3, source_batch_id),
         source_name = $4,
         updated_at = NOW()
     WHERE id = $1`,
    [schedule.id, sourceType, params.sourceBatchId || null, sourceLabel.slice(0, 240)]
  );

  await logDailyAudit(sql, {
    scheduleId: schedule.id,
    workspaceId,
    actorUserId: ownerId,
    action: "IMPORT_SOURCE_RECORDS",
    status: "SUCCESS",
    detail: `Extracted ${extractedCount} eligible records from ${sourceLabel} (${duplicateSkippedCount} duplicates, ${suppressedSkippedCount} suppressed, ${invalidSkippedCount} invalid skipped).`,
  });

  return {
    total_scanned: rawCandidates.length,
    extracted_eligible: extractedCount,
    duplicates_detected: duplicateSkippedCount,
    suppressed_skipped: suppressedSkippedCount,
    invalid_skipped: invalidSkippedCount,
    source_label: sourceLabel,
  };
}

/**
 * Atomically claims ONE queued record (FOR UPDATE SKIP LOCKED), inspects live evidence,
 * generates a unique personalized email + Roman English explanation report, and leaves
 * it at READY_FOR_REVIEW (NEVER inserts into Google Sheets before explicit approval).
 */
export async function prepareNextOneByOneItem(
  sql: any,
  params: {
    schedule: any;
    workspaceId: number;
    workerId?: string;
    targetItemId?: number;
    skipLiveHttp?: boolean;
    allowAiPolish?: boolean;
    regenerationCount?: number;
  }
) {
  const { schedule, workspaceId } = params;
  const workerId = String(params.workerId || `dmm-worker-${workspaceId}`);

  // Release any crashed locks older than 5 minutes cleanly
  await sql
    .query(
      `UPDATE daily_mail_merge_items
       SET review_status = 'PENDING_EXTRACT', locked_by = NULL, locked_at = NULL, updated_at = NOW()
       WHERE workspace_id = $1 AND review_status = 'GENERATING' AND locked_at < NOW() - INTERVAL '5 minutes'`,
      [workspaceId]
    )
    .catch(() => {});

  const claimedRows = params.targetItemId
    ? await sql.query(
        `UPDATE daily_mail_merge_items
         SET review_status = 'GENERATING', locked_by = $2, locked_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND workspace_id = $3 AND import_status != 'IMPORTED'
         RETURNING *`,
        [params.targetItemId, workerId, workspaceId]
      )
    : await sql.query(
        `UPDATE daily_mail_merge_items
         SET review_status = 'GENERATING', locked_by = $2, locked_at = NOW(), updated_at = NOW()
         WHERE id = (
           SELECT id FROM daily_mail_merge_items
           WHERE workspace_id = $1 AND review_status = 'PENDING_EXTRACT'
           ORDER BY id ASC
           LIMIT 1
           FOR UPDATE SKIP LOCKED
         )
         RETURNING *`,
        [workspaceId, workerId]
      );

  if (!claimedRows?.length) {
    return { item: null, reason: "NO_PENDING_RECORDS" };
  }

  const item = claimedRows[0];

  // Fetch recent email samples in workspace for multi-layer duplicate & semantic similarity comparison
  const [recentDailySamples, enrichmentExtra] = await Promise.all([
    sql.query(
      `SELECT subject_line AS subject, email_body AS body, email_fingerprint
       FROM daily_mail_merge_items
       WHERE workspace_id = $1 AND id != $2 AND email_body IS NOT NULL
       ORDER BY id DESC LIMIT 120`,
      [workspaceId, item.id]
    ),
    item.source_type === "ENRICHMENT_BATCH" && item.source_record_id
      ? sql
          .query(
            `SELECT email_source_url, review_evidence, review_total_examined, review_negative_count, review_summary,
                    opportunity_analysis, google_maps_url
             FROM enrichment_items WHERE id = $1 LIMIT 1`,
            [Number(item.source_record_id)]
          )
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const enrichRow = enrichmentExtra?.[0] || null;
  const inspection = await inspectBusinessEvidenceReal(
    {
      ...item,
      email_source_url: enrichRow?.email_source_url || item.primary_evidence_url,
      review_evidence: enrichRow?.review_evidence || [],
      review_total_examined: enrichRow?.review_total_examined ?? item.review_total_examined,
      review_negative_count: enrichRow?.review_negative_count ?? item.review_negative_count,
      review_summary: enrichRow?.review_summary || item.review_summary,
      opportunity_analysis: enrichRow?.opportunity_analysis || null,
      google_maps_url: enrichRow?.google_maps_url || item.google_maps_url,
    },
    { skipLiveHttp: params.skipLiveHttp }
  );

  const prevAngle = item.explanation_json?.angle_key || null;
  const generated = await generateUniqueEvidenceBackedEmail(
    {
      ...item,
      email_source_url: enrichRow?.email_source_url || item.primary_evidence_url,
      review_evidence: enrichRow?.review_evidence || [],
      review_summary: enrichRow?.review_summary || item.review_summary,
      google_maps_url: enrichRow?.google_maps_url || item.google_maps_url,
    },
    inspection,
    recentDailySamples || [],
    {
      regenerationCount: Number(params.regenerationCount || 0),
      avoidAngleKey: params.targetItemId ? prevAngle : null,
      allowAiPolish: params.allowAiPolish,
    }
  );

  const nextDuplicateReason =
    generated.uniqueness_status === "NEEDS_NEW_EVIDENCE"
      ? generated.personalization_reason
      : item.duplicate_reason ?? null;

  const updatedRows = await sql.query(
    `UPDATE daily_mail_merge_items
     SET website_findings_json = $2::jsonb,
         evidence_items_json = $3::jsonb,
         explanation_json = $4::jsonb,
         primary_evidence_url = COALESCE($5::text, primary_evidence_url),
         personalization_reason = $6::text,
         evidence_status = $7::varchar,
         subject_line = $8::text,
         email_body = $9::text,
         email_fingerprint = $10::varchar,
         subject_fingerprint = $11::varchar,
         similarity_score = $12::numeric,
         uniqueness_status = $13::varchar,
         review_status = $14::varchar,
         duplicate_reason = $15::text,
         locked_by = NULL,
         locked_at = NULL,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      item.id,
      JSON.stringify(inspection.website_findings || []),
      JSON.stringify(inspection.evidence_items || []),
      JSON.stringify({ ...generated.explanation, angle_key: generated.angle_key, ai_assisted: generated.ai_assisted }),
      inspection.primary_evidence_url,
      generated.personalization_reason,
      inspection.evidence_status,
      generated.subject_line,
      generated.email_body,
      generated.email_fingerprint,
      generated.subject_fingerprint,
      generated.similarity_score,
      generated.uniqueness_status,
      generated.status,
      nextDuplicateReason,
    ]
  );

  await sql
    .query("UPDATE daily_mail_merge_schedules SET last_worker_run_at = NOW(), updated_at = NOW() WHERE id = $1", [schedule.id])
    .catch(() => {});

  return { item: updatedRows[0], inspection, generated };
}

/**
 * Individually approves and idempotently inserts ONE approved record into the connected Google Sheet.
 * Also supports safe retry for previously APPROVED items stuck in IMPORT_PENDING/IMPORT_FAILED.
 */
export async function approveAndImportSingleDailyItem(
  sql: any,
  params: {
    schedule: any;
    cfgRow: any;
    workspaceId: number;
    actorUserId: number;
    itemId: number;
    allowQuotaOverride?: boolean;
    retryOnly?: boolean;
    adapter?: DailySheetsAdapter;
  }
) {
  const { schedule, cfgRow, workspaceId, actorUserId, itemId } = params;
  const rows = await sql.query(
    "SELECT * FROM daily_mail_merge_items WHERE id = $1 AND workspace_id = $2 LIMIT 1",
    [itemId, workspaceId]
  );
  const item = rows?.[0];
  if (!item) throw new Error("Mail merge item not found.");

  if (item.import_status === "IMPORTED") {
    return {
      already_imported: true,
      idempotent_replay: true,
      item,
      message: `Already imported to Google Sheet row ${item.sheet_row_number || "?"} on ${item.imported_pkt_date} ${item.imported_pkt_time}.`,
    };
  }

  if (item.review_status === "REJECTED") {
    throw new Error("Rejected records cannot be imported into Google Sheets.");
  }
  if (params.retryOnly && item.review_status !== "APPROVED") {
    throw new Error("Only Owner-approved items can be retried for Google Sheets import.");
  }
  if (!item.subject_line || !item.email_body) {
    throw new Error("Generate or write a unique personalized subject and email body before approving.");
  }

  const pkt = getKarachiDateParts();
  const quotaInfo = resolveDailyQuotaForPktDate(schedule, pkt.pktDate);
  const importedToday = await getImportedTodayPktCount(sql, workspaceId, schedule);

  if (importedToday >= quotaInfo.target_limit && !params.allowQuotaOverride) {
    throw new Error(
      `Today's PKT quota (${importedToday}/${quotaInfo.target_limit}) is already completed. Enable manual quota override or wait until tomorrow (Asia/Karachi).`
    );
  }

  const spreadsheetId = schedule.spreadsheet_id || cfgRow?.spreadsheet_id;
  const sheetName = schedule.sheet_name || cfgRow?.sheet_name || "Sheet1";
  if (!spreadsheetId) {
    throw new Error("Connect and verify a Google Sheet URL before approving/importing.");
  }

  // Record explicit Owner approval first (preserves approved email even if Sheets network call fails!)
  const idempKey = item.import_idempotency_key || `dmm-${workspaceId}-${item.id}-${item.unique_record_id}`;
  await sql.query(
    `UPDATE daily_mail_merge_items
     SET review_status = 'APPROVED',
         approved_by_user_id = COALESCE(approved_by_user_id, $2),
         approved_at = COALESCE(approved_at, NOW()),
         reviewed_by_user_id = $2,
         reviewed_at = NOW(),
         import_status = 'IMPORTING',
         import_idempotency_key = $3,
         import_error = NULL,
         updated_at = NOW()
     WHERE id = $1`,
    [item.id, actorUserId, idempKey]
  );

  if (params.allowQuotaOverride && importedToday >= quotaInfo.target_limit) {
    await logDailyAudit(sql, {
      scheduleId: schedule.id,
      itemId: item.id,
      workspaceId,
      actorUserId,
      action: "MANUAL_QUOTA_OVERRIDE_IMPORT",
      status: "INFO",
      detail: `Owner overrode today's limit (${importedToday}/${quotaInfo.target_limit}) to import ${item.normalized_email}.`,
    });
  }

  const adapter = params.adapter || liveDailySheetsAdapter;
  let token = "TEST_TOKEN";
  if (!params.adapter) {
    const resolved = await resolveSheetsAccessToken(sql, cfgRow);
    if (!resolved) {
      await sql.query(
        `UPDATE daily_mail_merge_items
         SET import_status = 'IMPORT_PENDING',
             import_error = 'Google OAuth token missing or expired. Reconnect Google Sheets and click Retry Import.',
             import_retry_count = import_retry_count + 1,
             updated_at = NOW()
         WHERE id = $1`,
        [item.id]
      );
      throw new Error("Google Sheets authorization required — approved email saved safely as IMPORT_PENDING.");
    }
    token = resolved;
  }

  try {
    const existingRows = await adapter.readSheetValues(spreadsheetId, sheetName, "A1:Z5000", token);
    const sheetHeaders = Array.isArray(existingRows[0])
      ? existingRows[0].map((c) => String(c || "").trim()).filter(Boolean)
      : [];

    // Pre-insert duplicate check directly against live Google Sheet!
    const dupCheck = findDuplicateInSheetRows(
      existingRows,
      sheetHeaders,
      schedule.column_mapping_json || {},
      item.normalized_email,
      item.unique_record_id
    );
    if (dupCheck.found) {
      const reconciled = await sql.query(
        `UPDATE daily_mail_merge_items
         SET import_status = 'IMPORTED',
             target_spreadsheet_id = $2,
             target_spreadsheet_title = $3,
             target_worksheet_name = $4,
             sheet_row_number = $5,
             sheet_range = $6,
             imported_pkt_date = COALESCE(imported_pkt_date, $7),
             imported_pkt_time = COALESCE(imported_pkt_time, $8),
             imported_at = COALESCE(imported_at, NOW()),
             duplicate_reason = $9,
             import_error = NULL,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [
          item.id,
          spreadsheetId,
          schedule.spreadsheet_title || null,
          sheetName,
          dupCheck.rowNumber,
          `${sheetName}!Row ${dupCheck.rowNumber || "?"}`,
          pkt.pktDate,
          pkt.pktTime,
          dupCheck.reason,
        ]
      );
      return {
        already_imported: true,
        idempotent_replay: true,
        item: reconciled[0],
        message: `Prevented duplicate Sheet insert: ${dupCheck.reason}. Reconciled record status safely.`,
      };
    }

    const { rowValues, effectiveHeaders } = buildMappedRowForSheet({
      item,
      sheetHeaders,
      columnMapping: schedule.column_mapping_json || {},
      pktDate: pkt.pktDate,
      pktTime: pkt.pktTime,
      importedIso: new Date().toISOString(),
    });

    const valuesToAppend: string[][] = [];
    if (sheetHeaders.length === 0) valuesToAppend.push(effectiveHeaders);
    valuesToAppend.push(rowValues);

    const appendRes = await adapter.appendRows(spreadsheetId, sheetName, valuesToAppend, token);
    const rowNum = parseRowNumberFromRange(appendRes.updatedRange);

    const savedRows = await sql.query(
      `UPDATE daily_mail_merge_items
       SET import_status = 'IMPORTED',
           target_spreadsheet_id = $2,
           target_spreadsheet_title = $3,
           target_worksheet_name = $4,
           sheet_row_number = $5,
           sheet_range = $6,
           imported_pkt_date = $7,
           imported_pkt_time = $8,
           imported_at = NOW(),
           import_error = NULL,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        item.id,
        spreadsheetId,
        schedule.spreadsheet_title || null,
        sheetName,
        rowNum,
        appendRes.updatedRange,
        pkt.pktDate,
        pkt.pktTime,
      ]
    );

    // Integrate cleanly into Main Mail Merge Pool + Transfer History!
    if (cfgRow?.id) {
      const fName = String(item.contact_name || item.business_name || "Team").split(/\s+/)[0].slice(0, 80);
      await sql
        .query(
          `INSERT INTO google_sheets_mail_merge_pool (
             workspace_id, config_id, source_batch_name, recipient_email, first_name, business_name,
             subject_line, email_body, website, phone, original_keyword, review_summary,
             pool_status, target_spreadsheet_id, sheet_range, moved_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'MOVED_TO_SHEET',$13,$14,NOW())
           ON CONFLICT (workspace_id, LOWER(recipient_email)) DO UPDATE SET
             subject_line = EXCLUDED.subject_line,
             email_body = EXCLUDED.email_body,
             pool_status = 'MOVED_TO_SHEET',
             target_spreadsheet_id = EXCLUDED.target_spreadsheet_id,
             sheet_range = EXCLUDED.sheet_range,
             moved_at = NOW()`,
          [
            workspaceId,
            cfgRow.id,
            item.source_batch_name || "Daily Mail Merge Manager",
            item.normalized_email,
            fName,
            item.business_name || "",
            item.subject_line,
            item.email_body,
            item.website || "",
            item.phone || "",
            item.lead_source || "",
            item.review_summary || "",
            spreadsheetId,
            appendRes.updatedRange,
          ]
        )
        .catch(() => {});

      await sql
        .query(
          `INSERT INTO google_sheets_mail_merge_transfers (
             config_id, workspace_id, actor_user_id, idempotency_key, requested_count,
             transferred_count, skipped_duplicate_count, status, sheet_range
           ) VALUES ($1,$2,$3,$4,1,1,0,'COMPLETED',$5)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [cfgRow.id, workspaceId, actorUserId, idempKey, appendRes.updatedRange]
        )
        .catch(() => {});

      await sql
        .query(
          `UPDATE google_sheets_mail_merge_configs
           SET total_transferred = total_transferred + 1, last_transfer_at = NOW(), updated_at = NOW()
           WHERE id = $1`,
          [cfgRow.id]
        )
        .catch(() => {});
    }

    await logDailyAudit(sql, {
      scheduleId: schedule.id,
      itemId: item.id,
      workspaceId,
      actorUserId,
      action: params.retryOnly ? "RETRY_SHEET_IMPORT" : "APPROVE_AND_IMPORT",
      status: "SUCCESS",
      detail: `Inserted approved lead ${item.normalized_email} to ${schedule.spreadsheet_title || spreadsheetId} (${sheetName} row ${rowNum || appendRes.updatedRange}) at ${pkt.pktDate} ${pkt.pktTime}.`,
      meta: { sheet_range: appendRes.updatedRange, row_number: rowNum, unique_record_id: item.unique_record_id },
    });

    return {
      already_imported: false,
      idempotent_replay: false,
      item: savedRows[0],
      sheet_range: appendRes.updatedRange,
      row_number: rowNum,
      pkt_date: pkt.pktDate,
      pkt_time: pkt.pktTime,
      message: `Approved & inserted into "${sheetName}" (${appendRes.updatedRange}) at ${pkt.pktTime}.`,
    };
  } catch (err: any) {
    // Recovery verification in case Google appended before connection failed!
    let recoveredItem: any = null;
    try {
      const checkRows = await adapter.readSheetValues(spreadsheetId, sheetName, "A1:Z5000", token);
      const checkHeaders = Array.isArray(checkRows[0]) ? checkRows[0].map((c) => String(c || "")) : [];
      const dupAfterErr = findDuplicateInSheetRows(
        checkRows,
        checkHeaders,
        schedule.column_mapping_json || {},
        item.normalized_email,
        item.unique_record_id
      );
      if (dupAfterErr.found) {
        const rec = await sql.query(
          `UPDATE daily_mail_merge_items
           SET import_status = 'IMPORTED',
               target_spreadsheet_id = $2,
               target_worksheet_name = $3,
               sheet_row_number = $4,
               sheet_range = $5,
               imported_pkt_date = $6,
               imported_pkt_time = $7,
               imported_at = NOW(),
               import_error = NULL,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [
            item.id,
            spreadsheetId,
            sheetName,
            dupAfterErr.rowNumber,
            `${sheetName}!Row ${dupAfterErr.rowNumber || "?"}`,
            pkt.pktDate,
            pkt.pktTime,
          ]
        );
        recoveredItem = rec[0];
      }
    } catch {}

    if (recoveredItem) {
      await logDailyAudit(sql, {
        scheduleId: schedule.id,
        itemId: item.id,
        workspaceId,
        actorUserId,
        action: "IMPORT_RECOVERY_RECONCILED",
        status: "SUCCESS",
        detail: `Recovered verified write in ${sheetName} row ${recoveredItem.sheet_row_number} without creating a duplicate row.`,
      });
      return {
        already_imported: false,
        recovered_after_network_error: true,
        item: recoveredItem,
        message: `Verified row landed safely in "${sheetName}" row ${recoveredItem.sheet_row_number}.`,
      };
    }

    const errMsg = String(err?.message || "Google Sheets insert error").slice(0, 400);
    await sql.query(
      `UPDATE daily_mail_merge_items
       SET import_status = 'IMPORT_PENDING',
           import_error = $2,
           import_retry_count = import_retry_count + 1,
           updated_at = NOW()
       WHERE id = $1`,
      [item.id, errMsg]
    );
    await logDailyAudit(sql, {
      scheduleId: schedule.id,
      itemId: item.id,
      workspaceId,
      actorUserId,
      action: "IMPORT_PENDING_SAVED",
      status: "FAILED",
      detail: `Google Sheets unavailable; kept approved email safely as IMPORT_PENDING. Error: ${errMsg}`,
    });
    throw new Error(`Approved email preserved safely (IMPORT_PENDING) — Google Sheets error: ${errMsg}`);
  }
}

export async function buildDailyMailMergeWorkspacePayload(sql: any, workspaceId: number, ownerId: number) {
  const schedule = await loadOrCreateDailySchedule(sql, workspaceId, ownerId);
  const cfgRow = await loadOrCreateMailMergeConfig(sql, workspaceId, ownerId);
  const pkt = getKarachiDateParts();

  const [allStatsRows, importedToday, items, auditLogs, enrichBatches, distributions, leadsCnt] = await Promise.all([
    sql.query(
      `SELECT
         COUNT(*)::int AS total_source_records,
         COUNT(*) FILTER (WHERE review_status != 'DUPLICATE_DETECTED')::int AS total_eligible_records,
         COUNT(*) FILTER (WHERE review_status = 'DUPLICATE_DETECTED' OR uniqueness_status = 'NEEDS_NEW_EVIDENCE')::int AS total_duplicates_detected,
         COUNT(*) FILTER (WHERE email_body IS NOT NULL)::int AS total_emails_generated,
         COUNT(*) FILTER (WHERE review_status = 'READY_FOR_REVIEW')::int AS total_awaiting_review,
         COUNT(*) FILTER (WHERE review_status = 'PENDING_EXTRACT')::int AS total_queued,
         COUNT(*) FILTER (WHERE review_status = 'APPROVED')::int AS total_approved,
         COUNT(*) FILTER (WHERE review_status = 'REJECTED')::int AS total_rejected,
         COUNT(*) FILTER (WHERE review_status = 'SKIPPED')::int AS total_skipped,
         COUNT(*) FILTER (WHERE review_status = 'NEEDS_EVIDENCE')::int AS total_needs_evidence,
         COUNT(*) FILTER (WHERE import_status = 'IMPORTED')::int AS total_imported,
         COUNT(*) FILTER (WHERE import_status IN ('IMPORT_PENDING', 'IMPORT_FAILED'))::int AS total_failed_imports
       FROM daily_mail_merge_items
       WHERE workspace_id = $1`,
      [workspaceId]
    ),
    getImportedTodayPktCount(sql, workspaceId, schedule),
    sql.query(
      `SELECT * FROM daily_mail_merge_items
       WHERE workspace_id = $1
       ORDER BY CASE review_status
         WHEN 'READY_FOR_REVIEW' THEN 0
         WHEN 'APPROVED' THEN 1
         WHEN 'PENDING_EXTRACT' THEN 2
         ELSE 3 END ASC, id DESC
       LIMIT 200`,
      [workspaceId]
    ),
    sql.query(
      `SELECT * FROM daily_mail_merge_audit_logs
       WHERE workspace_id = $1
       ORDER BY id DESC LIMIT 60`,
      [workspaceId]
    ),
    sql
      .query(
        `SELECT id, name, original_filename, status, total_valid_urls, total_processed, with_email, created_at
         FROM enrichment_batches
         WHERE owner_user_id = $1 AND with_email > 0
         ORDER BY created_at DESC LIMIT 20`,
        [ownerId]
      )
      .catch(() => []),
    sql
      .query(
        `SELECT id, name, total_valid_leads, sender_count, created_at
         FROM lead_distributions
         WHERE owner_user_id = $1
         ORDER BY created_at DESC LIMIT 20`,
        [ownerId]
      )
      .catch(() => []),
    sql
      .query(
        `SELECT COUNT(*)::int AS cnt FROM leads WHERE workspace_id = $1 AND email IS NOT NULL AND TRIM(email) != ''`,
        [workspaceId]
      )
      .catch(() => [{ cnt: 0 }]),
  ]);

  const stats = allStatsRows?.[0] || {};
  const quotaToday = resolveDailyQuotaForPktDate(schedule, pkt.pktDate);
  const remainingToday = Math.max(0, quotaToday.target_limit - importedToday);
  const availableReadyCount = Number(stats.total_awaiting_review || 0) + Number(stats.total_approved || 0) - Number(stats.total_imported || 0);
  const waitingPoolCount = Math.max(0, Number(stats.total_awaiting_review || 0) + Number(stats.total_approved || 0) + Number(stats.total_queued || 0) - Number(stats.total_imported || 0));

  let dailyStatus: "DONE" | "WAITING FOR MORE APPROVED RECORDS" | "PAUSED" | "STOPPED" | "READY" = "READY";
  if (schedule.schedule_status === "STOPPED") dailyStatus = "STOPPED";
  else if (schedule.schedule_status === "PAUSED" && importedToday < quotaToday.target_limit) dailyStatus = "PAUSED";
  else if (quotaToday.target_limit > 0 && importedToday >= quotaToday.target_limit) dailyStatus = "DONE";
  else if (remainingToday > 0 && waitingPoolCount < remainingToday && availableReadyCount < remainingToday) {
    dailyStatus = "WAITING FOR MORE APPROVED RECORDS";
  }

  const nextReviewItem =
    items.find((it: any) => it.review_status === "READY_FOR_REVIEW") ||
    items.find((it: any) => it.review_status === "APPROVED" && it.import_status !== "IMPORTED") ||
    null;

  const upcomingDates = Array.from({ length: 7 }, (_, i) => {
    const dt = addDaysYmd(pkt.pktDate, i);
    const q = resolveDailyQuotaForPktDate(schedule, dt);
    return { date: dt, target_limit: q.target_limit, rule_label: q.rule_label, source: q.source };
  });

  const weeklySummary = buildWeeklyProgressSummary(schedule, items);

  return {
    timezone: "Asia/Karachi",
    pkt_now: pkt,
    schedule,
    google_config: sanitizeMailMergeConfig(cfgRow),
    mappable_fields: MAPPABLE_MAIL_MERGE_FIELDS,
    stats: {
      ...stats,
      today_target: quotaToday.target_limit,
      today_imported: importedToday,
      today_remaining: remainingToday,
      today_rule_label: quotaToday.rule_label,
      today_rule_source: quotaToday.source,
      daily_completion_status: dailyStatus,
      daily_completion_banner:
        dailyStatus === "DONE"
          ? "Today's quota completed."
          : dailyStatus === "WAITING FOR MORE APPROVED RECORDS"
          ? `WAITING FOR MORE APPROVED RECORDS (${importedToday}/${quotaToday.target_limit} imported; ${remainingToday} remaining today).`
          : `Ready for individual review (${importedToday}/${quotaToday.target_limit} imported today in PKT).`,
    },
    next_review_item: nextReviewItem,
    items,
    audit_logs: auditLogs,
    weekly_summary: weeklySummary,
    upcoming_dates: upcomingDates,
    sources: {
      enrichment_batches: enrichBatches,
      distributions,
      saved_leads_with_email: Number(leadsCnt?.[0]?.cnt || 0),
    },
  };
}
