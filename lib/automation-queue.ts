/**
 * USMAN AI GTM — Automation Control Center Queue, Checkpointing & Pipeline Orchestrator
 *
 * Connects the end-to-end GTM pipeline durably via PostgreSQL:
 * KEYWORDS -> LEAD_DISCOVERY -> CONTACT_ENRICHMENT -> WEBSITE_ANALYSIS
 * -> REVIEW_INTELLIGENCE -> AI_PERSONALIZATION -> CRM_SYNC -> CAMPAIGN_STAGE
 */

import crypto from "node:crypto";
import * as XLSX from "xlsx";
import { parseColdEmailCsv } from "@/lib/cold-csv";
import {
  extractSourceBackedEmailsFromHtml,
  verifyStrictSourceBackedEmail,
  persistEmailEvidence,
  ApprovedEmailSourceType,
} from "@/lib/strict-email-engine";
import {
  generateVerifiedSequenceSteps,
  SenderBusinessContext,
} from "@/lib/personalized-email-v2";
import {
  getIsolatedSenderProfileForWorkspace,
} from "@/lib/owner-profile-autofill";
import { isEmailOrDomainSuppressed } from "@/lib/campaign-safety";
import { cleanDomain, isSocialOrDirectoryHost } from "@/lib/enrichment-website-researcher";
import { sanitizeSnippet } from "@/lib/enrichment-intelligence";
import { executeMultiProviderSearch } from "@/lib/search-providers";
import {
  normalizeLinkedInProfileUrl,
  generateLinkedInSearchQueries,
  parseIndexedLinkedInSnippet,
  executeLinkedInSearchQuery,
  enrichLinkedInProfileFromAuthorizedSources,
} from "@/lib/linkedin-core";
import { scoreAutopilotLead } from "@/lib/autopilot-engine";

export type AutomationPipelineStage =
  | "KEYWORDS"
  | "LEAD_DISCOVERY"
  | "CONTACT_ENRICHMENT"
  | "WEBSITE_ANALYSIS"
  | "REVIEW_INTELLIGENCE"
  | "AI_PERSONALIZATION"
  | "CRM"
  | "CRM_SYNC"
  | "KEYWORD_DISCOVERY"
  | "CAMPAIGN_QUEUE";

export type AutomationJobStatus =
  | "QUEUED"
  | "PROCESSING"
  | "COMPLETED"
  | "FAILED"
  | "PAUSED"
  | "CANCELLED"
  | "RETRYING";

export const DEFAULT_PIPELINE_STAGES: AutomationPipelineStage[] = [
  "KEYWORDS",
  "LEAD_DISCOVERY",
  "CONTACT_ENRICHMENT",
  "WEBSITE_ANALYSIS",
  "REVIEW_INTELLIGENCE",
  "AI_PERSONALIZATION",
  "CRM",
  "CAMPAIGN_QUEUE",
];

export interface ParsedKeywordResult {
  totalRows: number;
  validKeywords: Array<{ rowNumber: number; keyword: string; targetCount: number; location?: string }>;
  duplicatesRemoved: number;
  invalidRows: Array<{ rowNumber: number; rawValue: string; reason: string }>;
}

/**
 * Parses CSV, XLSX, TXT, or newline-delimited manual keyword entries safely.
 * Removes duplicates case-insensitively while preserving original order & reporting row-level errors.
 */
export function parseAndValidateKeywords(input: {
  manualKeywords?: string;
  fileName?: string;
  fileBase64OrText?: string;
  maxKeywordsAllowed?: number;
}): ParsedKeywordResult {
  const rawItems: Array<{ rowNumber: number; keyword: string; targetCount: number; location?: string }> = [];
  const invalidRows: Array<{ rowNumber: number; rawValue: string; reason: string }> = [];
  const seen = new Set<string>();
  let totalRows = 0;
  let duplicatesRemoved = 0;

  const pushCandidate = (rowNumber: number, rawKw: string, rawTarget?: unknown, rawLocation?: string) => {
    totalRows++;
    const kw = String(rawKw || "").replace(/\s+/g, " ").trim();
    if (!kw) {
      invalidRows.push({ rowNumber, rawValue: "", reason: "Empty keyword cell" });
      return;
    }
    if (kw.length < 2) {
      invalidRows.push({ rowNumber, rawValue: kw, reason: "Keyword must be at least 2 characters" });
      return;
    }
    if (kw.length > 240) {
      invalidRows.push({ rowNumber, rawValue: kw.slice(0, 80), reason: "Keyword exceeds 240 character limit" });
      return;
    }
    if (/[<>]/.test(kw) || /^(SELECT|DROP|DELETE|INSERT)\s+/i.test(kw)) {
      invalidRows.push({ rowNumber, rawValue: kw.slice(0, 80), reason: "Malformed or unsafe characters in keyword" });
      return;
    }

    const combinedKey = [kw.toLowerCase(), String(rawLocation || "").trim().toLowerCase()]
      .filter(Boolean)
      .join("|");
    if (seen.has(combinedKey)) {
      duplicatesRemoved++;
      return;
    }
    seen.add(combinedKey);
    const parsedTarget = Math.max(1, Math.min(200, Number(rawTarget) || 10));
    rawItems.push({
      rowNumber,
      keyword: rawLocation ? `${kw} in ${rawLocation.trim()}` : kw,
      targetCount: parsedTarget,
      ...(rawLocation ? { location: rawLocation.trim() } : {}),
    });
  };

  // 1. Parse uploaded file (CSV / XLSX / TXT)
  if (input.fileBase64OrText && input.fileBase64OrText.trim().length > 0) {
    const fname = String(input.fileName || "keywords.csv").toLowerCase();
    if (fname.endsWith(".xlsx") || fname.endsWith(".xls")) {
      try {
        const cleanB64 = input.fileBase64OrText.replace(/^data:[^;]+;base64,/, "");
        const buf = Buffer.from(cleanB64, "base64");
        const wb = XLSX.read(buf, { type: "buffer" });
        const sheetName = wb.SheetNames[0];
        if (!sheetName) {
          invalidRows.push({ rowNumber: 1, rawValue: fname, reason: "Workbook contains no readable worksheet" });
        } else {
          const rows = XLSX.utils.sheet_to_json<any[]>(wb.Sheets[sheetName], { header: 1, defval: "" });
          if (rows.length > 0) {
            const firstRow = rows[0].map((c) => String(c || "").trim().toLowerCase());
            const kwIdx = firstRow.findIndex((h) => h.includes("keyword") || h === "query" || h === "niche" || h === "search");
            const locIdx = firstRow.findIndex((h) => h.includes("location") || h.includes("city") || h.includes("country"));
            const tgtIdx = firstRow.findIndex((h) => h.includes("max") || h.includes("target") || h.includes("limit") || h.includes("count"));
            const hasHeader = kwIdx >= 0;
            const startIdx = hasHeader ? 1 : 0;
            for (let i = startIdx; i < rows.length; i++) {
              const r = rows[i] || [];
              if (r.every((cell: any) => !String(cell || "").trim())) continue;
              const kw = r[hasHeader ? kwIdx : 0];
              const loc = locIdx >= 0 ? String(r[locIdx] || "").trim() : undefined;
              const tgt = tgtIdx >= 0 ? r[tgtIdx] : 10;
              pushCandidate(i + 1, String(kw || ""), tgt, loc);
            }
          }
        }
      } catch (err: any) {
        invalidRows.push({ rowNumber: 1, rawValue: fname, reason: `Malformed XLSX file: ${err?.message || "parse error"}` });
      }
    } else if (fname.endsWith(".csv")) {
      const rawText = input.fileBase64OrText.startsWith("data:")
        ? Buffer.from(input.fileBase64OrText.split(",")[1] || "", "base64").toString("utf8")
        : input.fileBase64OrText;
      const matrix = parseColdEmailCsv(rawText);
      if (matrix.length > 0) {
        const hdr = matrix[0].map((h) => h.trim().toLowerCase());
        const kwIdx = hdr.findIndex((h) => h.includes("keyword") || h === "query" || h === "search");
        const locIdx = hdr.findIndex((h) => h.includes("location") || h.includes("city"));
        const tgtIdx = hdr.findIndex((h) => h.includes("max") || h.includes("target") || h.includes("limit"));
        const hasHeader = kwIdx >= 0;
        const startIdx = hasHeader ? 1 : 0;
        for (let i = startIdx; i < matrix.length; i++) {
          const r = matrix[i] || [];
          if (r.every((cell) => !String(cell || "").trim())) continue;
          pushCandidate(i + 1, r[hasHeader ? kwIdx : 0] || "", tgtIdx >= 0 ? r[tgtIdx] : 10, locIdx >= 0 ? r[locIdx] : undefined);
        }
      }
    } else {
      // Plain .txt file: one keyword per line
      const rawText = input.fileBase64OrText.startsWith("data:")
        ? Buffer.from(input.fileBase64OrText.split(",")[1] || "", "base64").toString("utf8")
        : input.fileBase64OrText;
      const lines = rawText.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (!line.trim()) return;
        pushCandidate(idx + 1, line, 10);
      });
    }
  }

  // 2. Manual textarea lines
  if (input.manualKeywords && input.manualKeywords.trim().length > 0) {
    const lines = input.manualKeywords.split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (!line.trim()) return;
      pushCandidate(idx + 1, line, 10);
    });
  }

  const maxCap = Math.max(1, Math.min(5000, Number(input.maxKeywordsAllowed || 500)));
  const bounded = rawItems.slice(0, maxCap);
  if (rawItems.length > maxCap) {
    invalidRows.push({
      rowNumber: maxCap + 1,
      rawValue: `${rawItems.length - maxCap} extra rows`,
      reason: `Batch truncated at safe quota limit of ${maxCap} keywords.`,
    });
  }

  return {
    totalRows,
    validKeywords: bounded,
    duplicatesRemoved,
    invalidRows,
  };
}

export async function logAutomationEvent(
  sql: any,
  params: {
    workspaceId: number;
    runId?: string | null;
    jobId?: string | null;
    actorUserId?: number | null;
    eventType: string;
    status?: string | null;
    message: string;
    metadata?: Record<string, any>;
  }
) {
  if (!sql) return;
  await sql
    .query(
      `INSERT INTO automation_job_events (run_id, job_id, workspace_id, actor_user_id, event_type, status, message, metadata_json)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
      [
        params.runId ?? null,
        params.jobId ?? null,
        params.workspaceId,
        params.actorUserId ?? null,
        params.eventType,
        params.status ?? null,
        String(params.message || "").slice(0, 600),
        JSON.stringify(params.metadata || {}),
      ]
    )
    .catch(() => {});
}

export async function recomputeAutomationRunCounters(sql: any, runId: string) {
  if (!sql || !runId) return null;
  const updated = await sql.query(
    `WITH agg AS (
       SELECT
         COUNT(*)::int AS total_jobs,
         COUNT(*) FILTER (WHERE status = 'QUEUED')::int AS queued_jobs,
         COUNT(*) FILTER (WHERE status = 'PROCESSING')::int AS processing_jobs,
         COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed_jobs,
         COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed_jobs,
         COUNT(*) FILTER (WHERE status = 'PAUSED')::int AS paused_jobs,
         COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled_jobs,
         COUNT(*) FILTER (WHERE status = 'RETRYING')::int AS retrying_jobs,
         COUNT(*) FILTER (WHERE requires_local_chrome = TRUE AND status IN ('QUEUED', 'RETRYING'))::int AS local_pending_jobs
       FROM automation_jobs
       WHERE run_id = $1
     ),
     hb AS (
       SELECT EXISTS (
         SELECT 1 FROM automation_worker_heartbeats
         WHERE worker_kind IN ('CLOUD_WORKER', 'SERVERLESS_TICK')
           AND status IN ('ONLINE', 'PROCESSING', 'IDLE')
           AND last_heartbeat_at >= NOW() - INTERVAL '90 seconds'
       ) AS has_cloud_worker,
       EXISTS (
         SELECT 1 FROM maps_agent_status
         WHERE browser_status = 'CONNECTED'
           AND last_heartbeat_at >= NOW() - INTERVAL '45 seconds'
       ) AS has_local_worker
     )
     UPDATE automation_runs r
     SET total_jobs = agg.total_jobs,
         queued_jobs = agg.queued_jobs,
         processing_jobs = agg.processing_jobs,
         completed_jobs = agg.completed_jobs,
         failed_jobs = agg.failed_jobs,
         cancelled_jobs = agg.cancelled_jobs,
         retrying_jobs = agg.retrying_jobs,
         waiting_reason = CASE
           WHEN r.status IN ('CANCELLED', 'PAUSED') THEN NULL
           WHEN agg.processing_jobs > 0 THEN NULL
           WHEN agg.local_pending_jobs > 0 AND NOT hb.has_local_worker THEN 'Waiting for Local Chrome Agent on owner PC (local Maps tasks queued).'
           WHEN (agg.queued_jobs > 0 OR agg.retrying_jobs > 0) AND NOT hb.has_cloud_worker THEN 'Queued for background batch execution — click Process Next Batch or wait for worker.'
           ELSE NULL
         END,
         status = CASE
           WHEN r.status IN ('CANCELLED', 'PAUSED') THEN r.status
           WHEN agg.processing_jobs > 0 THEN 'PROCESSING'
           WHEN agg.local_pending_jobs > 0 AND NOT hb.has_local_worker AND agg.queued_jobs = agg.local_pending_jobs THEN 'WAITING_FOR_WORKER'
           WHEN agg.queued_jobs > 0 OR agg.retrying_jobs > 0 THEN
             CASE
               WHEN agg.completed_jobs > 0 THEN 'PROCESSING'
               WHEN NOT hb.has_cloud_worker THEN 'WAITING_FOR_WORKER'
               ELSE 'QUEUED'
             END
           WHEN agg.total_jobs > 0 AND agg.paused_jobs = 0 THEN
             CASE
               WHEN agg.cancelled_jobs > 0 AND agg.completed_jobs = 0 AND agg.failed_jobs = 0 THEN 'CANCELLED'
               WHEN agg.failed_jobs > 0 AND agg.completed_jobs = 0 THEN 'FAILED'
               WHEN agg.failed_jobs > 0 AND agg.completed_jobs > 0 THEN 'COMPLETED_WITH_ERRORS'
               WHEN agg.completed_jobs > 0 THEN 'COMPLETED'
               ELSE 'CANCELLED'
             END
           ELSE r.status
         END,
         completed_at = CASE
           WHEN r.status = 'CANCELLED' THEN COALESCE(r.completed_at, NOW())
           WHEN r.status != 'PAUSED' AND agg.total_jobs > 0 AND agg.processing_jobs = 0 AND agg.queued_jobs = 0 AND agg.retrying_jobs = 0 AND agg.paused_jobs = 0
             THEN COALESCE(r.completed_at, NOW())
           ELSE NULL
         END,
         updated_at = NOW()
     FROM agg, hb
     WHERE r.id = $1
     RETURNING r.*`,
    [runId]
  );
  return updated?.[0] || null;
}

export async function createAutomationRunWithJobs(
  sql: any,
  params: {
    workspaceId: number;
    userId: number;
    name: string;
    triggerSource: "MANUAL_KEYWORDS" | "CSV_UPLOAD" | "API";
    executionMode: "CLOUD" | "LOCAL_CHROME" | "HYBRID";
    sourceFilename?: string | null;
    parsed: ParsedKeywordResult;
    targetStages?: AutomationPipelineStage[];
    concurrencyLimit?: number;
    batchSize?: number;
    settings?: Record<string, any>;
  }
) {
  const runId = `run_${crypto.randomBytes(6).toString("hex")}`;
  const stages =
    params.targetStages && params.targetStages.length > 0 ? params.targetStages : DEFAULT_PIPELINE_STAGES;
  const conc = Math.max(1, Math.min(5, Number(params.concurrencyLimit || 2)));
  const bSize = Math.max(1, Math.min(50, Number(params.batchSize || 10)));

  await sql.query(
    `INSERT INTO automation_runs (
      id, workspace_id, user_id, name, status, trigger_source, target_stages,
      execution_mode, source_filename, total_keywords, unique_keywords,
      duplicate_keywords_removed, invalid_rows_rejected, total_jobs, queued_jobs,
      concurrency_limit, batch_size, settings_json, started_at, updated_at
    ) VALUES (
      $1,$2,$3,$4,'QUEUED',$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$13,$14,$15,$16::jsonb,NOW(),NOW()
    )`,
    [
      runId,
      params.workspaceId,
      params.userId,
      params.name.slice(0, 180),
      params.triggerSource,
      JSON.stringify(stages),
      params.executionMode,
      params.sourceFilename || null,
      params.parsed.totalRows,
      params.parsed.validKeywords.length,
      params.parsed.duplicatesRemoved,
      params.parsed.invalidRows.length,
      params.parsed.validKeywords.length,
      conc,
      bSize,
      JSON.stringify({ ...(params.settings || {}), invalid_rows_preview: params.parsed.invalidRows.slice(0, 25) }),
    ]
  );

  const requiresLocalChrome = params.executionMode === "LOCAL_CHROME";
  const initialJobType = requiresLocalChrome ? "MAPS_LOCAL_CAPTURE" : "KEYWORD_DISCOVERY";
  const initialStage = "LEAD_DISCOVERY";

  for (let i = 0; i < params.parsed.validKeywords.length; i++) {
    const item = params.parsed.validKeywords[i];
    const jobId = `job_${crypto.randomBytes(8).toString("hex")}`;
    const idemKey = `run:${runId}:stage:${initialStage}:kw:${item.keyword.toLowerCase()}`;
    await sql.query(
      `INSERT INTO automation_jobs (
        id, run_id, workspace_id, user_id, job_type, stage, status, priority,
        max_retries, idempotency_key, keyword, requires_local_chrome, payload_json
      ) VALUES (
        $1,$2,$3,$4,$5,$6,'QUEUED',$7,3,$8,$9,$10,$11::jsonb
      ) ON CONFLICT (workspace_id, idempotency_key) DO NOTHING`,
      [
        jobId,
        runId,
        params.workspaceId,
        params.userId,
        initialJobType,
        initialStage,
        100 + i,
        idemKey,
        item.keyword,
        requiresLocalChrome,
        JSON.stringify({
          keyword: item.keyword,
          targetCount: item.targetCount,
          rowNumber: item.rowNumber,
        }),
      ]
    );

    if (params.settings?.includeLinkedInSource) {
      const liJobId = `job_${crypto.randomBytes(8).toString("hex")}`;
      const liIdemKey = `run:${runId}:stage:LINKEDIN_DISCOVERY:kw:${item.keyword.toLowerCase()}`;
      await sql.query(
        `INSERT INTO automation_jobs (
          id, run_id, workspace_id, user_id, job_type, stage, status, priority,
          max_retries, idempotency_key, keyword, requires_local_chrome, payload_json
        ) VALUES (
          $1,$2,$3,$4,'LINKEDIN_DISCOVERY','LEAD_DISCOVERY','QUEUED',$5,3,$6,$7,FALSE,$8::jsonb
        ) ON CONFLICT (workspace_id, idempotency_key) DO NOTHING`,
        [
          liJobId,
          runId,
          params.workspaceId,
          params.userId,
          150 + i,
          liIdemKey,
          item.keyword,
          JSON.stringify({ keyword: item.keyword, targetCount: Math.min(15, item.targetCount || 10) }),
        ]
      );
    }
  }

  await logAutomationEvent(sql, {
    workspaceId: params.workspaceId,
    runId,
    actorUserId: params.userId,
    eventType: "CREATED",
    status: "QUEUED",
    message: `Created automation run "${params.name}" with ${params.parsed.validKeywords.length} unique keyword(s) (${params.parsed.duplicatesRemoved} duplicates removed, ${params.parsed.invalidRows.length} invalid rows skipped).`,
    metadata: { executionMode: params.executionMode, stages },
  });

  return recomputeAutomationRunCounters(sql, runId);
}

/**
 * Reclaims stale crashed worker locks safely (crash recovery without duplicating COMPLETED jobs)
 * and atomically claims the next eligible job via SKIP LOCKED.
 */
export async function claimNextAutomationJob(
  sql: any,
  workerId: string,
  options?: { workspaceId?: number | null; runId?: string | null; includeLocalChrome?: boolean }
) {
  if (!sql) return null;

  // 1. Recover abandoned PROCESSING locks older than 3 minutes cleanly
  await sql
    .query(
      `UPDATE automation_jobs
       SET status = CASE WHEN retry_count < max_retries THEN 'RETRYING' ELSE 'FAILED' END,
           retry_count = retry_count + 1,
           next_run_at = NOW() + INTERVAL '5 seconds',
           locked_by = NULL,
           locked_at = NULL,
           error_message = COALESCE(error_message, 'Worker lock expired before completion; recovered automatically'),
           updated_at = NOW()
       WHERE status = 'PROCESSING'
         AND COALESCE(heartbeat_at, locked_at, updated_at) < NOW() - INTERVAL '3 minutes'`,
      []
    )
    .catch(() => {});

  // 2. Atomic single-row claim
  const rows = await sql.query(
    `WITH candidate AS (
       SELECT j.id
       FROM automation_jobs j
       JOIN automation_runs r ON r.id = j.run_id
       WHERE j.status IN ('QUEUED', 'RETRYING')
         AND j.next_run_at <= NOW()
         AND r.status IN ('QUEUED', 'PROCESSING', 'WAITING_FOR_WORKER')
         AND ($2::integer IS NULL OR j.workspace_id = $2)
         AND ($3::text IS NULL OR j.run_id = $3)
         AND ($4::boolean = TRUE OR j.requires_local_chrome = FALSE)
       ORDER BY j.priority ASC, j.next_run_at ASC, j.created_at ASC
       LIMIT 1
       FOR UPDATE OF j SKIP LOCKED
     )
     UPDATE automation_jobs aj
     SET status = 'PROCESSING',
         locked_by = $1,
         locked_at = NOW(),
         heartbeat_at = NOW(),
         started_at = COALESCE(aj.started_at, NOW()),
         updated_at = NOW()
     FROM candidate
     WHERE aj.id = candidate.id
     RETURNING aj.*`,
    [
      workerId,
      options?.workspaceId ?? null,
      options?.runId ?? null,
      Boolean(options?.includeLocalChrome),
    ]
  );

  const job = rows?.[0] || null;
  if (job) {
    await sql.query(
      "UPDATE automation_runs SET status = 'PROCESSING', waiting_reason = NULL, updated_at = NOW() WHERE id = $1 AND status IN ('QUEUED', 'WAITING_FOR_WORKER')",
      [job.run_id]
    ).catch(() => {});
    await logAutomationEvent(sql, {
      workspaceId: Number(job.workspace_id),
      runId: job.run_id,
      jobId: job.id,
      eventType: "CLAIMED",
      status: "PROCESSING",
      message: `Worker ${workerId} claimed ${job.job_type} (${job.keyword || job.lead_id || "task"}).`,
    });
    await recomputeAutomationRunCounters(sql, job.run_id);
  }
  return job;
}

/**
 * Enqueues next pipeline stage idempotently after a job finishes.
 */
async function enqueueStageJobIdempotent(
  sql: any,
  params: {
    runId: string;
    workspaceId: number;
    userId: number;
    jobType: string;
    stage: string;
    idempotencyKey: string;
    leadId?: number | null;
    campaignId?: number | null;
    keyword?: string | null;
    priority?: number;
    payload?: Record<string, any>;
  }
): Promise<string | null> {
  const jobId = `job_${crypto.randomBytes(8).toString("hex")}`;
  const res = await sql.query(
    `INSERT INTO automation_jobs (
      id, run_id, workspace_id, user_id, job_type, stage, status, priority,
      max_retries, idempotency_key, lead_id, campaign_id, keyword, requires_local_chrome, payload_json
    ) VALUES (
      $1,$2,$3,$4,$5,$6,'QUEUED',$7,3,$8,$9,$10,$11,FALSE,$12::jsonb
    )
    ON CONFLICT (workspace_id, idempotency_key) DO NOTHING
    RETURNING id`,
    [
      jobId,
      params.runId,
      params.workspaceId,
      params.userId,
      params.jobType,
      params.stage,
      params.priority ?? 200,
      params.idempotencyKey,
      params.leadId ?? null,
      params.campaignId ?? null,
      params.keyword ?? null,
      JSON.stringify(params.payload || {}),
    ]
  );
  return res?.[0]?.id || null;
}

async function fetchPublicWebsiteForAutomation(rawUrl: string): Promise<{
  ok: boolean;
  finalUrl: string;
  title: string;
  metaDescription: string;
  snippet: string;
  contactUrl: string;
  emails: Array<{ email: string; sourceUrl: string; sourcePageType: ApprovedEmailSourceType; evidenceText: string }>;
  error?: string;
}> {
  const cleanUrl = rawUrl.startsWith("http") ? rawUrl : `https://${rawUrl}`;
  const bizDomain = cleanDomain(cleanUrl);
  if (!bizDomain || isSocialOrDirectoryHost(bizDomain)) {
    return { ok: false, finalUrl: cleanUrl, title: "", metaDescription: "", snippet: "", contactUrl: "", emails: [], error: "Platform/invalid domain skipped" };
  }

  const fetchOne = async (target: string) => {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 7000);
    try {
      const r = await fetch(target, {
        signal: controller.signal,
        redirect: "follow",
        headers: {
          "User-Agent": "UsmanAIGTM-AutomationResearch/1.0 (+https://lead-scraper-mxs5.vercel.app)",
          Accept: "text/html,application/xhtml+xml",
        },
      });
      clearTimeout(t);
      if (!r.ok) return { ok: false, url: r.url || target, html: "", status: r.status };
      const html = (await r.text()).slice(0, 220000);
      return { ok: true, url: r.url || target, html, status: r.status };
    } catch (e: any) {
      clearTimeout(t);
      return { ok: false, url: target, html: "", status: 0, error: e?.message };
    }
  };

  const home = await fetchOne(cleanUrl);
  if (!home.ok) {
    return { ok: false, finalUrl: cleanUrl, title: "", metaDescription: "", snippet: "", contactUrl: "", emails: [], error: home.error || `HTTP ${home.status}` };
  }

  const titleMatch = home.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch = home.html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
  const visible = home.html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const allEmails = extractSourceBackedEmailsFromHtml(home.html, home.url, bizDomain);
  let contactUrl = "";

  // Check up to 2 Contact / About links cleanly
  const linkRe = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const subTargets: string[] = [];
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(home.html)) !== null && subTargets.length < 3) {
    try {
      const abs = new URL(lm[1], home.url);
      if (cleanDomain(abs.toString()) !== bizDomain) continue;
      if (/\b(contact|contact-us|about|about-us|team)\b/i.test(`${abs.pathname} ${lm[2]}`)) {
        const s = abs.toString();
        if (!subTargets.includes(s) && s !== home.url) subTargets.push(s);
      }
    } catch {}
  }

  for (const sub of subTargets.slice(0, 2)) {
    const page = await fetchOne(sub);
    if (page.ok) {
      if (!contactUrl && /contact/i.test(sub)) contactUrl = page.url;
      for (const em of extractSourceBackedEmailsFromHtml(page.html, page.url, bizDomain)) {
        if (!allEmails.some((x) => x.email === em.email)) {
          allEmails.push(em);
        }
      }
    }
  }

  return {
    ok: true,
    finalUrl: home.url,
    title: sanitizeSnippet(titleMatch?.[1] || ""),
    metaDescription: sanitizeSnippet(descMatch?.[1] || ""),
    snippet: sanitizeSnippet(visible.slice(0, 350)),
    contactUrl,
    emails: allEmails,
  };
}

/**
 * Executes a single claimed automation job cleanly with checkpointing and next-stage chaining.
 */
export async function executeAutomationJob(
  sql: any,
  job: any,
  options?: { allowRoleBasedEmails?: boolean; customWebsiteFetcher?: typeof fetchPublicWebsiteForAutomation }
): Promise<{ status: "COMPLETED" | "RETRYING" | "FAILED"; result: Record<string, any>; error?: string }> {
  const wsId = Number(job.workspace_id);
  const userId = Number(job.user_id);
  const [runRows, settingsRows] = await Promise.all([
    sql.query("SELECT * FROM automation_runs WHERE id = $1 LIMIT 1", [job.run_id]),
    sql.query("SELECT * FROM automation_settings WHERE workspace_id = $1 LIMIT 1", [wsId]).catch(() => []),
  ]);
  const run = runRows?.[0];
  const stages: string[] = Array.isArray(run?.target_stages) ? run.target_stages : DEFAULT_PIPELINE_STAGES;
  const allowRoleBased = options?.allowRoleBasedEmails ?? Boolean(settingsRows?.[0]?.allow_role_based_emails);
  const payload = typeof job.payload_json === "object" && job.payload_json ? job.payload_json : {};

  try {
    let result: Record<string, any> = {};

    if (job.job_type === "KEYWORD_DISCOVERY") {
      const kw = String(job.keyword || payload.keyword || "").trim();
      const targetCount = Math.max(1, Math.min(50, Number(payload.targetCount || 10)));

      // Check existing offline/seed candidates in payload first (helps offline/QA tests!) OR query search providers
      let candidates: Array<{ business_name: string; website: string; snippet?: string; source_url?: string }> =
        Array.isArray(payload.seedLeads) ? payload.seedLeads : [];
      let providerUsed = candidates.length > 0 ? "SeedPayload" : "Fallback";
      let searchError = "";

      const runSettings = typeof run?.settings_json === "object" && run.settings_json ? run.settings_json : {};
      const exclusions = String(runSettings.exclusions || "")
        .split(/[\n,]/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const effectiveCountryCode = String(payload.countryCode || runSettings.countryCode || "us").toLowerCase();

      if (candidates.length === 0) {
        const searchRes = await executeMultiProviderSearch(kw, {
          numResults: Math.min(20, targetCount),
          countryCode: effectiveCountryCode,
        });
        providerUsed = searchRes.providerUsed;
        searchError = String(searchRes.error || "");
        for (const r of searchRes.results || []) {
          const dom = cleanDomain(r.link);
          if (!dom || isSocialOrDirectoryHost(dom)) continue;
          const hay = `${dom} ${r.title || ""} ${r.snippet || ""}`.toLowerCase();
          if (exclusions.some((ex) => ex && hay.includes(ex))) continue;
          candidates.push({
            business_name: sanitizeSnippet(r.title).split(/[-|]/)[0].trim() || dom,
            website: `https://${dom}`,
            snippet: r.snippet || "",
            source_url: r.link,
          });
        }
      }

      if (candidates.length === 0) {
        throw new Error(
          searchError
            ? `No usable business websites discovered for "${kw}". Search service is currently unavailable or exhausted.`
            : `No valid business websites returned for "${kw}". Try broadening keywords or location.`
        );
      }

      const createdLeadIds: number[] = [];
      let createdCount = 0;
      let existingCount = 0;
      for (const c of candidates.slice(0, targetCount)) {
        const dom = cleanDomain(c.website);
        const existingLead = dom
          ? await sql
              .query("SELECT id FROM leads WHERE workspace_id = $1 AND domain = $2 LIMIT 1", [wsId, dom])
              .catch(() => [])
          : [];

        let leadId: number;
        if (existingLead?.[0]?.id) {
          leadId = Number(existingLead[0].id);
          existingCount++;
        } else {
          const ins = await sql.query(
            `INSERT INTO leads (
               workspace_id, business_name, website, domain, search_keyword, snippet,
               source_url, automation_run_id, created_at, updated_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW()::text,NOW()::text)
             RETURNING id`,
            [
              wsId,
              c.business_name.slice(0, 180),
              c.website,
              dom || null,
              kw,
              c.snippet || null,
              c.source_url || c.website,
              job.run_id,
            ]
          );
          leadId = Number(ins[0].id);
          createdCount++;
        }
        createdLeadIds.push(leadId);

        if (stages.includes("CONTACT_ENRICHMENT") || stages.includes("WEBSITE_ANALYSIS")) {
          await enqueueStageJobIdempotent(sql, {
            runId: job.run_id,
            workspaceId: wsId,
            userId,
            jobType: "CONTACT_ENRICHMENT",
            stage: "CONTACT_ENRICHMENT",
            idempotencyKey: `run:${job.run_id}:stage:CONTACT_ENRICHMENT:lead:${leadId}`,
            leadId,
            keyword: kw,
            priority: 200,
            payload: {
              leadId,
              website: c.website,
              businessName: c.business_name,
              snippet: c.snippet || "",
              seedHtml: (c as any).seedHtml || null,
            },
          });
        }
      }

      result = {
        keyword: kw,
        provider: providerUsed,
        discovered_leads: createdLeadIds.length,
        created_leads: createdCount,
        existing_leads: existingCount,
        lead_ids: createdLeadIds,
      };
    } else if (job.job_type === "CONTACT_ENRICHMENT" || job.job_type === "WEBSITE_ANALYSIS") {
      const leadId = Number(job.lead_id || payload.leadId);
      const leadRows = await sql.query("SELECT * FROM leads WHERE id = $1 AND workspace_id = $2 LIMIT 1", [leadId, wsId]);
      const lead = leadRows?.[0];
      if (!lead) throw new Error(`Lead #${leadId} not found in workspace`);

      const website = String(payload.website || lead.website || "").trim();
      const bizDom = cleanDomain(website || lead.domain || "");

      let metaTitle = "";
      let metaDescription = "";
      let snippet = String(payload.snippet || lead.snippet || "");
      let contactUrl = "";
      let rawEmails: Array<{ email: string; sourceUrl: string; sourcePageType: ApprovedEmailSourceType; evidenceText: string }> = [];

      if (payload.seedHtml) {
        rawEmails = extractSourceBackedEmailsFromHtml(payload.seedHtml, website || "https://example.org", bizDom);
        snippet = payload.seedSnippet || snippet || sanitizeSnippet(String(payload.seedHtml).replace(/<[^>]+>/g, " "));
      } else if (website) {
        const fetcher = options?.customWebsiteFetcher || fetchPublicWebsiteForAutomation;
        const webRes = await fetcher(website);
        if (webRes.ok) {
          metaTitle = webRes.title;
          metaDescription = webRes.metaDescription;
          snippet = webRes.snippet || snippet;
          contactUrl = webRes.contactUrl;
          rawEmails = webRes.emails;
        }
      }

      // Evaluate candidates strictly (pick first ELIGIBLE candidate if available, else store first audited record or NOT_FOUND)
      let chosenEvidence = null;
      for (const candidate of rawEmails) {
        const evaluated = await verifyStrictSourceBackedEmail({
          rawEmail: candidate.email,
          sourceUrl: candidate.sourceUrl,
          sourcePageType: candidate.sourcePageType,
          evidenceText: candidate.evidenceText,
          expectedBusinessDomain: bizDom || undefined,
          allowRoleBasedEmails: allowRoleBased,
          resolveMx: payload.skipMx ? false : true,
        });
        await persistEmailEvidence(sql, wsId, evaluated, {
          leadId,
          businessName: lead.business_name,
          businessDomain: bizDom || null,
        });
        if (!chosenEvidence || (!chosenEvidence.sendingEligible && evaluated.sendingEligible)) {
          chosenEvidence = evaluated;
        }
      }

      if (!chosenEvidence) {
        chosenEvidence = await verifyStrictSourceBackedEmail({
          rawEmail: null,
          sourceUrl: website || null,
          sourcePageType: website ? "HOMEPAGE" : "NONE",
          allowRoleBasedEmails: allowRoleBased,
        });
        await persistEmailEvidence(sql, wsId, chosenEvidence, {
          leadId,
          businessName: lead.business_name,
          businessDomain: bizDom || null,
        });
      }

      const enrichPayload = {
        ...(typeof lead.enrichment_data === "object" && lead.enrichment_data ? lead.enrichment_data : {}),
        meta_title: metaTitle || null,
        meta_description: metaDescription || null,
        homepage_snippet: snippet || null,
        contact_page_url: contactUrl || null,
        email_verification_status: chosenEvidence.verificationStatus,
        sending_eligible: chosenEvidence.sendingEligible,
      };
      // Real evidence-based website audit & lead score when WEBSITE_ANALYSIS stage is active
      if (stages.includes("WEBSITE_ANALYSIS") && website) {
        const auditId = `aud_${crypto.randomBytes(6).toString("hex")}`;
        const issues: Array<{ issue: string; evidence: string; suggestion: string }> = [];
        if (!metaTitle) issues.push({ issue: "Missing <title> tag", evidence: website, suggestion: "Add clear service + location title tag" });
        if (!metaDescription) issues.push({ issue: "Missing meta description", evidence: website, suggestion: "Add concise B2B summary meta description" });
        if (!contactUrl && !chosenEvidence.email) issues.push({ issue: "No clear public contact channel or email found", evidence: website, suggestion: "Expose a dedicated Contact page and public inquiry email" });
        const score = Math.min(100, 35 + (website ? 20 : 0) + (chosenEvidence.email ? 25 : 0) + (chosenEvidence.sendingEligible ? 15 : 0) + (contactUrl ? 5 : 0));
        await sql.query(
          `INSERT INTO website_audit_reports (
             id, workspace_id, lead_id, website_url, normalized_domain, page_title, meta_description,
             has_cta, has_contact_link, has_email_or_phone, observed_issues_json, audit_summary, confidence_level
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13)`,
          [
            auditId,
            wsId,
            leadId,
            website,
            bizDom || null,
            metaTitle || null,
            metaDescription || null,
            Boolean(contactUrl || /book|schedule|contact|quote/i.test(snippet)),
            Boolean(contactUrl),
            Boolean(chosenEvidence.email || lead.phone),
            JSON.stringify(issues),
            `Audited ${website}: ${issues.length} observable issue(s), email status ${chosenEvidence.verificationStatus}.`,
            metaTitle || snippet ? "HIGH" : "LOW",
          ]
        ).catch(() => {});
        (enrichPayload as any).audit_report_id = auditId;
        (enrichPayload as any).observed_issues_count = issues.length;
        await sql.query(
          "UPDATE leads SET final_lead_score = $1, qualification_level = $2, updated_at = NOW()::text WHERE id = $3",
          [score, score >= 75 ? "High" : score >= 55 ? "Good" : "Medium", leadId]
        ).catch(() => {});
      }

      await sql.query(
        `UPDATE leads
         SET enrichment_data = $1::jsonb,
             snippet = COALESCE(NULLIF($2, ''), snippet),
             email = COALESCE(NULLIF($3, ''), email),
             source_url = COALESCE($4, source_url),
             email_status = $5,
             email_status_v2 = $5,
             updated_at = NOW()::text
         WHERE id = $6 AND workspace_id = $7`,
        [
          JSON.stringify(enrichPayload),
          snippet || "",
          chosenEvidence.email,
          chosenEvidence.sourceUrl,
          chosenEvidence.sendingEligible ? chosenEvidence.verificationStatus : chosenEvidence.eligibilityStatus,
          leadId,
          wsId,
        ]
      );

      // Enqueue next enabled stage strictly in order (REVIEW_INTELLIGENCE -> AI_PERSONALIZATION -> CRM)
      if (stages.includes("REVIEW_INTELLIGENCE")) {
        await enqueueStageJobIdempotent(sql, {
          runId: job.run_id,
          workspaceId: wsId,
          userId,
          jobType: "REVIEW_INTELLIGENCE",
          stage: "REVIEW_INTELLIGENCE",
          idempotencyKey: `run:${job.run_id}:stage:REVIEW_INTELLIGENCE:lead:${leadId}`,
          leadId,
          keyword: job.keyword,
          priority: 260,
          payload: { leadId },
        });
      } else if (stages.includes("AI_PERSONALIZATION")) {
        await enqueueStageJobIdempotent(sql, {
          runId: job.run_id,
          workspaceId: wsId,
          userId,
          jobType: "AI_PERSONALIZATION",
          stage: "AI_PERSONALIZATION",
          idempotencyKey: `run:${job.run_id}:stage:AI_PERSONALIZATION:lead:${leadId}`,
          leadId,
          keyword: job.keyword,
          priority: 300,
          payload: { leadId },
        });
      } else if (stages.includes("CRM") || stages.includes("CRM_SYNC")) {
        await enqueueStageJobIdempotent(sql, {
          runId: job.run_id,
          workspaceId: wsId,
          userId,
          jobType: "CRM_SYNC",
          stage: "CRM",
          idempotencyKey: `run:${job.run_id}:stage:CRM:lead:${leadId}`,
          leadId,
          keyword: job.keyword,
          priority: 400,
          payload: { leadId },
        });
      }

      result = {
        leadId,
        email: chosenEvidence.email,
        verification_status: chosenEvidence.verificationStatus,
        eligibility_status: chosenEvidence.eligibilityStatus,
        sending_eligible: chosenEvidence.sendingEligible,
      };
    } else if (job.job_type === "REVIEW_INTELLIGENCE") {
      const leadId = Number(job.lead_id || payload.leadId);
      const leadRows = await sql.query("SELECT * FROM leads WHERE id = $1 AND workspace_id = $2 LIMIT 1", [leadId, wsId]);
      const lead = leadRows?.[0];
      if (!lead) throw new Error(`Lead #${leadId} not found`);

      const ed = typeof lead.enrichment_data === "object" && lead.enrichment_data ? lead.enrichment_data : {};
      const reviewsText = String(payload.reviews_text || ed.reviews_text || lead.pain_points || "").trim();
      const rating = lead.rating != null ? Number(lead.rating) : null;
      const themes: string[] = [];
      const low = reviewsText.toLowerCase();
      if (low && /(wait|slow|no reply|never called|follow up|ignored)/.test(low)) themes.push("Slow Response / Follow-up Delays");
      if (low && /(website|booking|form|schedule|broken)/.test(low)) themes.push("Booking / Website Friction");
      const status = reviewsText || rating != null ? "Analyzed" : "Unavailable";

      await sql.query(
        `UPDATE leads
         SET enrichment_data = COALESCE(enrichment_data, '{}'::jsonb) || $1::jsonb,
             updated_at = NOW()::text
         WHERE id = $2 AND workspace_id = $3`,
        [
          JSON.stringify({ review_status: status, review_rating: rating, review_themes: themes }),
          leadId,
          wsId,
        ]
      );

      if (stages.includes("AI_PERSONALIZATION")) {
        await enqueueStageJobIdempotent(sql, {
          runId: job.run_id,
          workspaceId: wsId,
          userId,
          jobType: "AI_PERSONALIZATION",
          stage: "AI_PERSONALIZATION",
          idempotencyKey: `run:${job.run_id}:stage:AI_PERSONALIZATION:lead:${leadId}`,
          leadId,
          keyword: job.keyword,
          priority: 300,
          payload: { leadId },
        });
      } else if (stages.includes("CRM") || stages.includes("CRM_SYNC")) {
        await enqueueStageJobIdempotent(sql, {
          runId: job.run_id,
          workspaceId: wsId,
          userId,
          jobType: "CRM_SYNC",
          stage: "CRM",
          idempotencyKey: `run:${job.run_id}:stage:CRM:lead:${leadId}`,
          leadId,
          keyword: job.keyword,
          priority: 400,
          payload: { leadId },
        });
      }

      result = { leadId, review_status: status, themes_count: themes.length };
    } else if (job.job_type === "AI_PERSONALIZATION") {
      const leadId = Number(job.lead_id || payload.leadId);
      const leadRows = await sql.query("SELECT * FROM leads WHERE id = $1 AND workspace_id = $2 LIMIT 1", [leadId, wsId]);
      const lead = leadRows?.[0];
      if (!lead) throw new Error(`Lead #${leadId} not found`);

      const senderProf = await getIsolatedSenderProfileForWorkspace(sql, wsId);
      const senderCtx: SenderBusinessContext = {
        businessName: senderProf?.business_name || "Our B2B Team",
        senderName: senderProf?.sender_name || "Usman",
        senderRole: senderProf?.sender_role || "Founder",
        offerSummary:
          senderProf?.offer_summary ||
          senderProf?.products_services ||
          "structured outbound follow-up and verified B2B contact workflows",
        painPointsSolved: senderProf?.pain_points_solved || "",
        caseStudiesProof: senderProf?.case_studies_proof || "",
      };

      const ed = typeof lead.enrichment_data === "object" && lead.enrichment_data ? lead.enrichment_data : {};
      const gen = generateVerifiedSequenceSteps({
        prospect: {
          leadId,
          businessName: lead.business_name,
          website: lead.website,
          domain: lead.domain,
          city: lead.city,
          country: lead.country,
          recipientEmail: lead.email,
          metaTitle: ed.meta_title,
          metaDescription: ed.meta_description,
          homepageSnippet: ed.homepage_snippet || lead.snippet,
          contactPageUrl: ed.contact_page_url,
        },
        sender: senderCtx,
        variantSeed: leadId,
      });

      const savedDraftIds: string[] = [];
      if (gen.status === "GENERATION_NEEDS_EVIDENCE") {
        const draftId = `draft_${crypto.randomBytes(6).toString("hex")}`;
        await sql.query(
          `INSERT INTO personalized_email_drafts (
            id, workspace_id, user_id, run_id, lead_id, business_name, recipient_email,
            step_number, step_day, thread_mode, generation_status, approval_status, validation_flags_json
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,1,1,'NEW_THREAD','GENERATION_NEEDS_EVIDENCE','PENDING_APPROVAL',$8::jsonb)`,
          [
            draftId,
            wsId,
            userId,
            job.run_id,
            leadId,
            lead.business_name,
            lead.email || null,
            JSON.stringify([gen.reason || "Insufficient business evidence"]),
          ]
        );
        await sql.query(
          "UPDATE leads SET personalization_status_v2 = 'GENERATION_NEEDS_EVIDENCE', updated_at = NOW()::text WHERE id = $1",
          [leadId]
        );
      } else {
        for (const step of gen.steps) {
          const draftId = `draft_${crypto.randomBytes(6).toString("hex")}`;
          savedDraftIds.push(draftId);
          await sql.query(
            `INSERT INTO personalized_email_drafts (
              id, workspace_id, user_id, run_id, lead_id, business_name, recipient_email,
              step_number, step_day, thread_mode, subject, plain_text_body, word_count,
              flesch_kincaid_grade, generation_status, approval_status,
              layer1_observation, layer2_problem_interpretation, layer3_proposed_value, layer3_soft_cta,
              confidence_level, fingerprint_hash, validation_flags_json, evidence_summary_json
            ) VALUES (
              $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'PENDING_APPROVAL',
              $16,$17,$18,$19,$20,$21,$22::jsonb,$23::jsonb
            )`,
            [
              draftId,
              wsId,
              userId,
              job.run_id,
              leadId,
              lead.business_name,
              lead.email || null,
              step.stepNumber,
              step.stepDay,
              step.threadMode,
              step.subject,
              step.plainTextBody,
              step.wordCount,
              step.fleschKincaidGrade,
              step.generationStatus,
              step.layer1Observation,
              step.layer2ProblemInterpretation,
              step.layer3ProposedValue,
              step.layer3SoftCta,
              step.confidenceLevel,
              step.fingerprintHash,
              JSON.stringify(step.validationErrors),
              JSON.stringify(step.evidences),
            ]
          );
          if (step.stepNumber === 1) {
            for (const ev of step.evidences) {
              await sql.query(
                `INSERT INTO email_personalization_evidences (
                  workspace_id, draft_id, lead_id, business_name, source_url, source_type,
                  observation, evidence_text, problem_interpretation, proposed_value
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
                [
                  wsId,
                  draftId,
                  leadId,
                  lead.business_name,
                  ev.sourceUrl,
                  ev.sourceType,
                  ev.observation,
                  ev.evidenceText,
                  ev.problemInterpretation,
                  ev.proposedValue,
                ]
              );
            }
            await sql.query(
              `UPDATE leads
               SET personalized_email_subject = $1,
                   personalized_email_body = $2,
                   personalization_status = $3,
                   personalization_status_v2 = $3,
                   updated_at = NOW()::text
               WHERE id = $4`,
              [step.subject, step.plainTextBody, step.generationStatus, leadId]
            );
          }
        }
      }

      if (stages.includes("CRM") || stages.includes("CRM_SYNC")) {
        await enqueueStageJobIdempotent(sql, {
          runId: job.run_id,
          workspaceId: wsId,
          userId,
          jobType: "CRM_SYNC",
          stage: "CRM",
          idempotencyKey: `run:${job.run_id}:stage:CRM:lead:${leadId}`,
          leadId,
          keyword: job.keyword,
          priority: 400,
          payload: { leadId, draftId: savedDraftIds[0] || null },
        });
      }

      result = { leadId, status: gen.status, drafts_created: savedDraftIds.length };
    } else if (job.job_type === "CRM_SYNC") {
      const leadId = Number(job.lead_id || payload.leadId);
      const leadRows = await sql.query("SELECT * FROM leads WHERE id = $1 AND workspace_id = $2 LIMIT 1", [leadId, wsId]);
      const lead = leadRows?.[0];
      if (!lead) throw new Error(`Lead #${leadId} not found`);

      const existingDeal = await sql
        .query("SELECT id FROM crm_deals WHERE workspace_id = $1 AND lead_id = $2 LIMIT 1", [wsId, leadId])
        .catch(() => []);
      if (!existingDeal?.[0]) {
        await sql
          .query(
            `INSERT INTO crm_deals (workspace_id, lead_id, title, stage, amount, currency, probability, expected_value, owner, source, created_at, updated_at)
             VALUES ($1,$2,$3,$4,0,'USD',50,0,'Automation Control Center','Automation',NOW()::text,NOW()::text)`,
            [
              wsId,
              leadId,
              `${lead.business_name} Outreach`,
              lead.email_status_v2 === "EMAIL_NOT_ELIGIBLE" ? "Researched (No Eligible Email)" : "Qualified",
            ]
          )
          .catch(() => {});
      }

      if (stages.includes("CAMPAIGN_QUEUE") && lead.email && lead.email_status_v2 !== "EMAIL_NOT_ELIGIBLE") {
        await enqueueStageJobIdempotent(sql, {
          runId: job.run_id,
          workspaceId: wsId,
          userId,
          jobType: "CAMPAIGN_STAGE",
          stage: "CAMPAIGN_QUEUE",
          idempotencyKey: `run:${job.run_id}:stage:CAMPAIGN_QUEUE:lead:${leadId}`,
          leadId,
          keyword: job.keyword,
          priority: 500,
          payload: { leadId, draftId: payload.draftId || null },
        });
      }
      result = { leadId, crm_synced: true, email_eligible: Boolean(lead.email && lead.email_status_v2 !== "EMAIL_NOT_ELIGIBLE") };
    } else if (job.job_type === "CAMPAIGN_STAGE") {
      const leadId = Number(job.lead_id || payload.leadId);
      const leadRows = await sql.query("SELECT * FROM leads WHERE id = $1 AND workspace_id = $2 LIMIT 1", [leadId, wsId]);
      const lead = leadRows?.[0];
      if (!lead || !lead.email) {
        result = { leadId, staged: false, reason: "EMAIL_NOT_ELIGIBLE" };
      } else {
        const sup = await isEmailOrDomainSuppressed(sql, wsId, lead.email);
        if (sup.suppressed) {
          result = { leadId, staged: false, reason: `SUPPRESSED_${sup.matchType}` };
        } else {
          // Find or create pending-approval campaign linked to this automation run
          const campName = `Automation Run: ${run?.name || job.run_id}`;
          let campRows = await sql.query(
            "SELECT id FROM cold_campaigns WHERE workspace_id = $1 AND name = $2 LIMIT 1",
            [wsId, campName]
          );
          let campId = campRows?.[0]?.id ? Number(campRows[0].id) : 0;
          if (!campId) {
            const insCamp = await sql.query(
              `INSERT INTO cold_campaigns (
                workspace_id, user_id, name, status, daily_limit, timing_mode,
                random_min_minutes, random_max_minutes, approval_status,
                plain_text_first_touch, disable_open_tracking, disable_click_tracking,
                esp_matching_enabled, min_jitter_seconds, max_jitter_seconds, created_at, updated_at
              ) VALUES ($1,$2,$3,'DRAFT',25,'RANDOM',3,9,'PENDING_APPROVAL',TRUE,TRUE,TRUE,TRUE,180,540,NOW(),NOW())
              RETURNING id`,
              [wsId, userId, campName]
            );
            campId = Number(insCamp[0].id);
          }

          const draftRows = await sql
            .query(
              "SELECT id, subject, plain_text_body FROM personalized_email_drafts WHERE workspace_id = $1 AND lead_id = $2 AND step_number = 1 ORDER BY created_at DESC LIMIT 1",
              [wsId, leadId]
            )
            .catch(() => []);
          const draft = draftRows?.[0];
          const subj = draft?.subject || `${String(lead.business_name || "team").toLowerCase().split(" ")[0]} notes`;
          const msg = draft?.plain_text_body || lead.personalized_email_body || "";

          if (msg) {
            const idem = `camp:${campId}:rec:${lead.email.toLowerCase()}`;
            await sql
              .query(
                `INSERT INTO cold_campaign_recipients (
                  campaign_id, workspace_id, email, name, business_name, website,
                  original_keyword, subject, message, status, selected, idempotency_key,
                  email_verification_status, sending_eligible, personalized_draft_id,
                  created_at, updated_at
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Ready',TRUE,$10,$11,TRUE,$12,NOW(),NOW())
                ON CONFLICT DO NOTHING`,
                [
                  campId,
                  wsId,
                  lead.email.toLowerCase(),
                  lead.business_name,
                  lead.business_name,
                  lead.website || null,
                  lead.search_keyword || job.keyword || null,
                  subj,
                  msg,
                  idem,
                  lead.email_status_v2 || "DOMAIN_MX_VALID",
                  draft?.id || null,
                ]
              )
              .catch(() => {});
            await sql
              .query(
                "UPDATE cold_campaigns SET total_recipients = (SELECT COUNT(*)::int FROM cold_campaign_recipients WHERE campaign_id = $1), updated_at = NOW() WHERE id = $1",
                [campId]
              )
              .catch(() => {});
            result = { leadId, staged: true, campaign_id: campId, awaiting_approval: true };
          } else {
            result = { leadId, staged: false, reason: "NO_APPROVED_OR_READY_DRAFT" };
          }
        }
      }
    } else if (job.job_type === "LINKEDIN_DISCOVERY") {
      // Owner-only defense in depth inside background queue execution
      const ownerRows = await sql.query("SELECT role, account_type FROM users WHERE id = $1 LIMIT 1", [userId]);
      const oRole = String(ownerRows?.[0]?.role || "").toUpperCase();
      const oType = String(ownerRows?.[0]?.account_type || "").toUpperCase();
      if (oRole !== "SUPER_ADMIN" && oType !== "MASTER_OWNER") {
        throw new Error("LINKEDIN_OWNER_ONLY: LinkedIn discovery jobs are strictly restricted to Master Owner.");
      }

      const kw = String(job.keyword || payload.keyword || "").trim();
      const liSessId = `LIRS-RUN-${job.run_id}`;
      const liBatchId = `LEB-RUN-${job.run_id}`;

      await sql.query(
        `INSERT INTO linkedin_research_sessions (
           id, owner_user_id, workspace_id, name, status, automation_run_id, preferred_provider, include_variations
         ) VALUES ($1,$2,$3,$4,'RUNNING',$5,'AUTO',TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [liSessId, userId, wsId, `Autopilot LinkedIn: ${run?.name || job.run_id}`, job.run_id]
      );
      await sql.query(
        `INSERT INTO linkedin_enrichment_batches (
           id, owner_user_id, workspace_id, source_research_session_id, name, source_type, status
         ) VALUES ($1,$2,$3,$4,$5,'AUTOPILOT','RUNNING')
         ON CONFLICT (id) DO NOTHING`,
        [liBatchId, userId, wsId, liSessId, `Autopilot LinkedIn Enrichment: ${run?.name || job.run_id}`]
      );

      const queries = generateLinkedInSearchQueries(kw, { includeVariations: true, maxVariations: 2 });
      const discoveredProfiles: any[] = [];
      let providerUsed = "Fallback";

      if (Array.isArray(payload.seedLinkedInResults) && payload.seedLinkedInResults.length > 0) {
        providerUsed = "SeedPayload";
        for (const r of payload.seedLinkedInResults) discoveredProfiles.push({ query: queries[0], ...r });
      } else {
        for (const q of queries) {
          const sr = await executeLinkedInSearchQuery(q, { numResults: Math.min(15, Number(payload.targetCount || 10)) });
          providerUsed = sr.providerUsed;
          for (const r of sr.results || []) discoveredProfiles.push({ query: q, ...r });
        }
      }

      let savedUnique = 0;
      for (const organic of discoveredProfiles) {
        const norm = normalizeLinkedInProfileUrl(organic.link);
        if (!norm.valid) continue;
        const parsed = parseIndexedLinkedInSnippet(organic);

        const insProf = await sql
          .query(
            `INSERT INTO linkedin_profile_urls (
               session_id, owner_user_id, workspace_id, keyword, search_query, search_provider,
               raw_url, canonical_url, normalized_profile_key, search_title, search_snippet,
               parsed_name, parsed_headline, parsed_company, parsed_location, import_source
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'SEARCH_INDEX')
             ON CONFLICT (session_id, normalized_profile_key) DO NOTHING
             RETURNING id`,
            [
              liSessId,
              userId,
              wsId,
              kw,
              organic.query || queries[0],
              providerUsed,
              organic.link,
              norm.canonicalUrl,
              norm.normalizedKey,
              organic.title || null,
              organic.snippet || null,
              parsed.parsedName,
              parsed.parsedHeadline,
              parsed.parsedCompany,
              parsed.parsedLocation,
            ]
          )
          .catch(() => []);

        if (insProf?.[0]?.id) {
          savedUnique++;
          const insEnr = await sql
            .query(
              `INSERT INTO linkedin_enrichment_items (
                 batch_id, source_profile_url_id, owner_user_id, workspace_id, original_keyword,
                 linkedin_url, normalized_profile_key, job_status, full_name, headline,
                 company_name, location, about_summary, profile_source, profile_source_url, provider_used
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING',$8,$9,$10,$11,$12,$13,$14,$15)
               ON CONFLICT (batch_id, normalized_profile_key) DO NOTHING
               RETURNING id`,
              [
                liBatchId,
                insProf[0].id,
                userId,
                wsId,
                kw,
                norm.canonicalUrl,
                norm.normalizedKey,
                parsed.parsedName,
                parsed.parsedHeadline,
                parsed.parsedCompany,
                parsed.parsedLocation,
                organic.snippet || null,
                `${providerUsed} Public Search Index`,
                norm.canonicalUrl,
                providerUsed,
              ]
            )
            .catch(() => []);

          if (insEnr?.[0]?.id) {
            await enqueueStageJobIdempotent(sql, {
              runId: job.run_id,
              workspaceId: wsId,
              userId,
              jobType: "LINKEDIN_ENRICHMENT",
              stage: "CONTACT_ENRICHMENT",
              idempotencyKey: `run:${job.run_id}:stage:LINKEDIN_ENRICHMENT:${norm.normalizedKey}`,
              keyword: kw,
              priority: 220,
              payload: { enrichmentItemId: insEnr[0].id, batchId: liBatchId },
            });
          }
        }
      }

      await sql
        .query(
          `UPDATE linkedin_research_sessions
           SET status = 'COMPLETED', total_urls_discovered = total_urls_discovered + $2, unique_profiles = unique_profiles + $2, completed_at = NOW(), updated_at = NOW()
           WHERE id = $1`,
          [liSessId, savedUnique]
        )
        .catch(() => {});

      result = { keyword: kw, provider: providerUsed, linkedin_profiles_discovered: savedUnique, research_session_id: liSessId };
    } else if (job.job_type === "LINKEDIN_ENRICHMENT") {
      const ownerRows = await sql.query("SELECT role, account_type FROM users WHERE id = $1 LIMIT 1", [userId]);
      const oRole = String(ownerRows?.[0]?.role || "").toUpperCase();
      const oType = String(ownerRows?.[0]?.account_type || "").toUpperCase();
      if (oRole !== "SUPER_ADMIN" && oType !== "MASTER_OWNER") {
        throw new Error("LINKEDIN_OWNER_ONLY: LinkedIn enrichment jobs are strictly restricted to Master Owner.");
      }

      const itemId = Number(payload.enrichmentItemId);
      const itemRows = await sql.query("SELECT * FROM linkedin_enrichment_items WHERE id = $1 AND owner_user_id = $2 LIMIT 1", [itemId, userId]);
      const liItem = itemRows?.[0];
      if (!liItem) throw new Error(`LinkedIn enrichment item #${itemId} not found`);

      const out = await enrichLinkedInProfileFromAuthorizedSources(liItem);
      await sql.query(
        `UPDATE linkedin_enrichment_items
         SET job_status = $2, enrichment_level = $3, last_error = $4,
             full_name = $5, headline = $6, job_title = $7, company_name = $8,
             industry = $9, location = $10, about_summary = $11,
             company_website = $12, company_domain = $13, email = $14,
             email_type = $15, email_verification_status = $16, email_syntax_valid = $17,
             email_mx_valid = $18, email_mx_checked = $19, email_provider_checked = $20,
             email_is_linkedin_public = $21, profile_source = $22, profile_source_url = $23,
             email_source_url = $24, provider_used = $25, confidence_level = $26,
             enrichment_sources_json = $27::jsonb,
             has_email = $28, has_job_title = $29, has_company = $30, has_location = $31, has_website = $32,
             collected_at = NOW(), updated_at = NOW()
         WHERE id = $1`,
        [
          liItem.id, out.jobStatus, out.enrichmentLevel, out.error || null,
          out.fullName, out.headline, out.jobTitle, out.companyName,
          out.industry, out.location, out.aboutSummary,
          out.companyWebsite, out.companyDomain, out.email,
          out.emailType, out.emailVerificationStatus, out.emailSyntaxValid,
          out.emailMxValid, out.emailMxChecked, out.emailProviderChecked,
          out.emailIsLinkedInPublic, out.profileSource, out.profileSourceUrl,
          out.emailSourceUrl, out.providerUsed, out.confidenceLevel,
          JSON.stringify(out.sourcesJson || {}),
          Boolean(out.email), Boolean(out.jobTitle || out.headline),
          Boolean(out.companyName), Boolean(out.location), Boolean(out.companyWebsite),
        ]
      );

      // Deduplicate & push into leads + score + CRM cleanly without any auto-sending
      const scoreOut = scoreAutopilotLead(
        {
          business_name: out.companyName || out.fullName,
          website: out.companyWebsite,
          email: out.email,
          email_status: out.emailVerificationStatus,
          category: out.jobTitle || out.industry || "LinkedIn B2B Lead",
        },
        {}
      );
      const existingLead = await sql
        .query("SELECT id FROM leads WHERE workspace_id = $1 AND linkedin = $2 LIMIT 1", [wsId, liItem.linkedin_url])
        .catch(() => []);
      let leadId: number | null = existingLead?.[0]?.id ? Number(existingLead[0].id) : null;
      if (!leadId && out.jobStatus === "COMPLETED") {
        const insL = await sql
          .query(
            `INSERT INTO leads (
               workspace_id, business_name, category, industry, city, country, website, domain,
               email, email_status, linkedin, source, source_url, search_keyword,
               final_lead_score, qualification_level, missing_info, recommended_action, positive_signals,
               automation_run_id, is_enriched, enriched_at, crm_stage, created_at, updated_at
             ) VALUES (
               $1,$2,$3,$4,$5,'International',$6,$7,$8,$9,$10,'LinkedIn Autopilot Source',$11,$12,
               $13,$14,$15,$16,$17,$18,TRUE,NOW()::text,'NEW',NOW()::text,NOW()::text
             ) RETURNING id`,
            [
              wsId,
              out.companyName || out.fullName || liItem.linkedin_url,
              out.jobTitle || "LinkedIn Prospect",
              out.industry || "LinkedIn Public Index",
              out.location || null,
              out.companyWebsite || null,
              out.companyDomain || null,
              out.email || null,
              out.emailVerificationStatus,
              liItem.linkedin_url,
              out.emailSourceUrl || out.profileSourceUrl || liItem.linkedin_url,
              liItem.original_keyword || job.keyword || "LinkedIn Autopilot",
              scoreOut.score,
              scoreOut.priority,
              scoreOut.missing_information.join("; "),
              scoreOut.recommended_next_action,
              scoreOut.qualification_reason,
              job.run_id,
            ]
          )
          .catch(() => []);
        leadId = insL?.[0]?.id ? Number(insL[0].id) : null;
      }

      if (leadId && stages.includes("CRM")) {
        await enqueueStageJobIdempotent(sql, {
          runId: job.run_id,
          workspaceId: wsId,
          userId,
          jobType: "CRM_SYNC",
          stage: "CRM",
          idempotencyKey: `run:${job.run_id}:stage:CRM:lead:${leadId}`,
          leadId,
          keyword: job.keyword,
          priority: 400,
          payload: { leadId },
        });
      }

      result = {
        enrichment_item_id: liItem.id,
        linkedin_url: liItem.linkedin_url,
        enrichment_level: out.enrichmentLevel,
        email: out.email,
        email_verification_status: out.emailVerificationStatus,
        lead_id: leadId,
      };
    } else if (job.job_type === "MAPS_LOCAL_CAPTURE") {
      // Truthfully surface requirement rather than faking cloud Chrome
      throw new Error("LOCAL_CHROME_REQUIRED: Interactive Google Maps capture requires local Chrome agent online on owner PC.");
    }

    await Promise.all([
      sql.query(
        `UPDATE automation_jobs
         SET status = 'COMPLETED',
             result_json = $2::jsonb,
             locked_by = NULL,
             locked_at = NULL,
             completed_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [job.id, JSON.stringify(result)]
      ),
      logAutomationEvent(sql, {
        workspaceId: wsId,
        runId: job.run_id,
        jobId: job.id,
        eventType: "COMPLETED",
        status: "COMPLETED",
        message: `${job.job_type} completed cleanly.`,
        metadata: result,
      }),
    ]);
    await recomputeAutomationRunCounters(sql, job.run_id);
    return { status: "COMPLETED", result };
  } catch (err: any) {
    const errMsg = String(err?.message || "Job execution error").slice(0, 500);
    const nextRetry = Number(job.retry_count || 0) + 1;
    const maxRetries = Number(job.max_retries || 3);
    const isNonRetryable = errMsg.startsWith("LOCAL_CHROME_REQUIRED");

    if (!isNonRetryable && nextRetry <= maxRetries) {
      const delaySec = Math.min(900, 15 * Math.pow(2, nextRetry - 1));
      await sql.query(
        `UPDATE automation_jobs
         SET status = 'RETRYING',
             retry_count = $2,
             next_run_at = NOW() + ($3 || ' seconds')::interval,
             error_message = $4,
             locked_by = NULL,
             locked_at = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [job.id, nextRetry, String(delaySec), errMsg]
      );
      await logAutomationEvent(sql, {
        workspaceId: wsId,
        runId: job.run_id,
        jobId: job.id,
        eventType: "RETRY_SCHEDULED",
        status: "RETRYING",
        message: `${job.job_type} scheduled retry ${nextRetry}/${maxRetries} in ${delaySec}s: ${errMsg}`,
      });
      await recomputeAutomationRunCounters(sql, job.run_id);
      return { status: "RETRYING", result: {}, error: errMsg };
    }

    await sql.query(
      `UPDATE automation_jobs
       SET status = 'FAILED',
           error_message = $2,
           locked_by = NULL,
           locked_at = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [job.id, errMsg]
    );
    await logAutomationEvent(sql, {
      workspaceId: wsId,
      runId: job.run_id,
      jobId: job.id,
      eventType: "FAILED",
      status: "FAILED",
      message: `${job.job_type} failed permanently: ${errMsg}`,
    });
    await recomputeAutomationRunCounters(sql, job.run_id);
    return { status: "FAILED", result: {}, error: errMsg };
  }
}

export async function controlAutomationRun(
  sql: any,
  workspaceId: number,
  runId: string,
  action: "start" | "pause" | "resume" | "stop" | "cancel" | "retry_failed",
  actorUserId?: number
) {
  const rows = await sql.query(
    "SELECT * FROM automation_runs WHERE id = $1 AND workspace_id = $2 LIMIT 1",
    [runId, workspaceId]
  );
  if (!rows?.[0]) return null;

  if (action === "pause") {
    await sql.query(
      `UPDATE automation_jobs SET status = 'PAUSED', updated_at = NOW()
       WHERE run_id = $1 AND workspace_id = $2 AND status IN ('QUEUED', 'RETRYING')`,
      [runId, workspaceId]
    );
    await sql.query(
      `UPDATE automation_runs SET status = 'PAUSED', paused_at = NOW(), pause_reason = 'Paused by operator', updated_at = NOW()
       WHERE id = $1 AND workspace_id = $2`,
      [runId, workspaceId]
    );
    await logAutomationEvent(sql, {
      workspaceId,
      runId,
      actorUserId,
      eventType: "PAUSED",
      status: "PAUSED",
      message: "Run paused safely; completed tasks & checkpoints preserved.",
    });
  } else if (action === "resume" || action === "start") {
    const revRows = await sql.query(
      `UPDATE automation_jobs SET status = 'QUEUED', next_run_at = NOW(), error_message = NULL, locked_by = NULL, locked_at = NULL, updated_at = NOW()
       WHERE run_id = $1 AND workspace_id = $2 AND status IN ('PAUSED', 'CANCELLED')
       RETURNING id`,
      [runId, workspaceId]
    );
    const hasPendingOrActive = await sql.query(
      `SELECT COUNT(*)::int AS cnt FROM automation_jobs
       WHERE run_id = $1 AND workspace_id = $2 AND status IN ('QUEUED', 'RETRYING', 'PROCESSING')`,
      [runId, workspaceId]
    );
    if (Number(hasPendingOrActive?.[0]?.cnt || 0) > 0) {
      await sql.query(
        `UPDATE automation_runs SET status = 'QUEUED', pause_reason = NULL, waiting_reason = NULL, completed_at = NULL, updated_at = NOW()
         WHERE id = $1 AND workspace_id = $2`,
        [runId, workspaceId]
      );
      await logAutomationEvent(sql, {
        workspaceId,
        runId,
        actorUserId,
        eventType: "RESUMED",
        status: "QUEUED",
        message: `Run resumed with ${revRows.length} re-queued task(s); previously completed work preserved.`,
      });
    } else {
      await logAutomationEvent(sql, {
        workspaceId,
        runId,
        actorUserId,
        eventType: "RESUME_SKIPPED",
        status: rows[0].status,
        message: "Resume requested, but no incomplete jobs remain in queue (use Retry Failed if retrying failed jobs).",
      });
    }
  } else if (action === "stop" || action === "cancel") {
    await sql.query(
      `UPDATE automation_jobs SET status = 'CANCELLED', error_message = 'Stopped by user', updated_at = NOW()
       WHERE run_id = $1 AND workspace_id = $2 AND status IN ('QUEUED', 'RETRYING', 'PAUSED')`,
      [runId, workspaceId]
    );
    await sql.query(
      `UPDATE automation_runs SET status = 'CANCELLED', completed_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND workspace_id = $2`,
      [runId, workspaceId]
    );
    await logAutomationEvent(sql, {
      workspaceId,
      runId,
      actorUserId,
      eventType: "CANCELLED",
      status: "CANCELLED",
      message: "Run stopped; remaining pending jobs cancelled cleanly.",
    });
  } else if (action === "retry_failed") {
    const ret = await sql.query(
      `UPDATE automation_jobs
       SET status = 'RETRYING', retry_count = 0, next_run_at = NOW(), error_message = NULL, updated_at = NOW()
       WHERE run_id = $1 AND workspace_id = $2 AND status = 'FAILED'
       RETURNING id`,
      [runId, workspaceId]
    );
    await sql.query(
      `UPDATE automation_runs SET status = 'QUEUED', completed_at = NULL, updated_at = NOW() WHERE id = $1 AND workspace_id = $2`,
      [runId, workspaceId]
    );
    await logAutomationEvent(sql, {
      workspaceId,
      runId,
      actorUserId,
      eventType: "RETRY_SCHEDULED",
      status: "RETRYING",
      message: `Re-queued ${ret.length} failed job(s) without duplicating completed work.`,
    });
  }

  return recomputeAutomationRunCounters(sql, runId);
}

export async function retrySingleAutomationJob(
  sql: any,
  workspaceId: number,
  jobId: string,
  actorUserId?: number
) {
  const updated = await sql.query(
    `UPDATE automation_jobs
     SET status = 'RETRYING', retry_count = 0, next_run_at = NOW(), error_message = NULL, locked_by = NULL, locked_at = NULL, updated_at = NOW()
     WHERE id = $1 AND workspace_id = $2 AND status IN ('FAILED', 'CANCELLED', 'PAUSED')
     RETURNING *`,
    [jobId, workspaceId]
  );
  const job = updated?.[0];
  if (!job) return null;
  await sql.query(
    `UPDATE automation_runs SET status = 'QUEUED', pause_reason = NULL, waiting_reason = NULL, completed_at = NULL, updated_at = NOW()
     WHERE id = $1 AND workspace_id = $2`,
    [job.run_id, workspaceId]
  );
  await logAutomationEvent(sql, {
    workspaceId,
    runId: job.run_id,
    jobId: job.id,
    actorUserId,
    eventType: "RETRY_SCHEDULED",
    status: "RETRYING",
    message: `Operator manually re-queued job ${job.job_type} (${job.keyword || job.lead_id || job.id}).`,
  });
  const run = await recomputeAutomationRunCounters(sql, job.run_id);
  return { job, run };
}
