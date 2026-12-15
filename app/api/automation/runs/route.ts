import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature, resolveAuthoritativeV3Access } from "@/lib/v3-entitlements";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { isMasterOwnerUser } from "@/lib/private-features";
import {
  DEFAULT_PIPELINE_STAGES,
  AutomationPipelineStage,
  parseAndValidateKeywords,
  createAutomationRunWithJobs,
  claimNextAutomationJob,
  executeAutomationJob,
  recomputeAutomationRunCounters,
} from "@/lib/automation-queue";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

export async function GET(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "automation_center", { routePath: "/api/automation/runs" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  const wsId = gate.access.workspaceId;
  if (!isNeonConfigured()) {
    return NextResponse.json({
      runs: [],
      jobs: [],
      events: [],
      workers: [],
      settings: null,
      drafts: [],
      email_evidences: [],
      campaigns: [],
      access: gate.access,
    });
  }

  const sql = getNeonSql()!;
  const [runs, jobs, events, workers, settingsRows, drafts, emailEvidences, campaigns] = await Promise.all([
    sql.query("SELECT * FROM automation_runs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 30", [wsId]),
    sql.query("SELECT * FROM automation_jobs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 120", [wsId]),
    sql.query("SELECT * FROM automation_job_events WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 80", [wsId]),
    sql.query("SELECT * FROM automation_worker_heartbeats ORDER BY last_heartbeat_at DESC LIMIT 20"),
    sql.query("SELECT * FROM automation_settings WHERE workspace_id = $1 LIMIT 1", [wsId]),
    sql.query(
      `SELECT d.*,
              (SELECT json_agg(e) FROM email_personalization_evidences e WHERE e.draft_id = d.id) AS evidence_records
       FROM personalized_email_drafts d
       WHERE d.workspace_id = $1
       ORDER BY d.created_at DESC LIMIT 60`,
      [wsId]
    ),
    sql.query("SELECT * FROM email_evidences WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 80", [wsId]),
    sql.query("SELECT * FROM cold_campaigns WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 20", [wsId]),
  ]);

  const user = getCurrentUserFromRequest(req);
  const isOwner = user ? isMasterOwnerUser(user) : false;

  return NextResponse.json({
    runs,
    jobs,
    events,
    workers,
    settings: settingsRows?.[0] || {
      workspace_id: wsId,
      max_concurrency: 2,
      default_batch_size: 10,
      allow_role_based_emails: false,
      require_campaign_approval: true,
    },
    drafts,
    email_evidences: emailEvidences,
    campaigns,
    is_master_owner: isOwner,
    plan_key: gate.access.planKey,
    features: gate.access.features,
    quotas: gate.access.quotas,
  });
}

export async function POST(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "automation_center", { routePath: "/api/automation/runs" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable." }, { status: 503 });
  }

  const user = getCurrentUserFromRequest(req);
  const fullAccess = await resolveAuthoritativeV3Access(user);
  const isOwner = user ? isMasterOwnerUser(user) : false;
  const wsId = gate.access.workspaceId;
  const userId = gate.access.userId;

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "create_and_start").toLowerCase();

  // Stage-by-stage entitlement validation so lower tiers cannot bypass feature locks via Automation Control Center
  const requestedStages: AutomationPipelineStage[] = Array.isArray(body.target_stages) && body.target_stages.length > 0
    ? body.target_stages
    : DEFAULT_PIPELINE_STAGES;

  if (requestedStages.includes("CONTACT_ENRICHMENT") && !fullAccess.features?.contact_enrichment && !isOwner) {
    return NextResponse.json(
      { detail: "Contact Enrichment stage requires Professional plan or higher.", code: "ENTITLEMENT_REQUIRED", missing_feature: "contact_enrichment" },
      { status: 403 }
    );
  }
  if (requestedStages.includes("REVIEW_INTELLIGENCE") && !fullAccess.features?.negative_review_intelligence && !isOwner) {
    return NextResponse.json(
      { detail: "Negative Review Intelligence stage requires Business plan or higher.", code: "ENTITLEMENT_REQUIRED", missing_feature: "negative_review_intelligence" },
      { status: 403 }
    );
  }
  if (requestedStages.includes("AI_PERSONALIZATION") && !fullAccess.features?.ai_personalization && !isOwner) {
    return NextResponse.json(
      { detail: "AI Personalization stage requires Professional plan or higher.", code: "ENTITLEMENT_REQUIRED", missing_feature: "ai_personalization" },
      { status: 403 }
    );
  }
  if (requestedStages.includes("CAMPAIGN_QUEUE") && !fullAccess.features?.cold_email && !isOwner) {
    return NextResponse.json(
      { detail: "Campaign Queueing requires Professional plan or higher with Cold Email access.", code: "ENTITLEMENT_REQUIRED", missing_feature: "cold_email" },
      { status: 403 }
    );
  }

  const parsed = parseAndValidateKeywords({
    manualKeywords: typeof body.manual_keywords === "string" ? body.manual_keywords : undefined,
    fileName: typeof body.file_name === "string" ? body.file_name : undefined,
    fileBase64OrText: typeof body.file_content === "string" ? body.file_content : undefined,
    maxKeywordsAllowed: isOwner ? 2500 : 250,
  });

  if (action === "preview") {
    return NextResponse.json({
      status: "preview",
      total_rows: parsed.totalRows,
      valid_count: parsed.validKeywords.length,
      duplicates_removed: parsed.duplicatesRemoved,
      invalid_count: parsed.invalidRows.length,
      valid_keywords: parsed.validKeywords,
      invalid_rows: parsed.invalidRows,
    });
  }

  if (parsed.validKeywords.length === 0) {
    return NextResponse.json(
      {
        detail: "No valid keywords found after validation and deduplication.",
        invalid_rows: parsed.invalidRows,
      },
      { status: 400 }
    );
  }

  const executionMode =
    body.execution_mode === "LOCAL_CHROME" && isOwner
      ? "LOCAL_CHROME"
      : body.execution_mode === "HYBRID" && isOwner
      ? "HYBRID"
      : "CLOUD";

  const concurrencyLimit = isOwner
    ? Math.max(1, Math.min(5, Number(body.concurrency_limit || 2)))
    : Math.max(1, Math.min(2, Number(body.concurrency_limit || 1)));

  const sql = getNeonSql()!;
  let run = await createAutomationRunWithJobs(sql, {
    workspaceId: wsId,
    userId,
    name: String(body.name || `GTM Pipeline (${new Date().toISOString().slice(0, 10)})`),
    triggerSource: body.file_content ? "CSV_UPLOAD" : "MANUAL_KEYWORDS",
    executionMode,
    sourceFilename: typeof body.file_name === "string" ? body.file_name : null,
    parsed,
    targetStages: requestedStages,
    concurrencyLimit,
    batchSize: Math.max(1, Math.min(25, Number(body.batch_size || 10))),
  });

  // Immediately run initial cloud jobs safely on launch/quick_run so queue execution begins cleanly on Vercel
  const executedJobs: any[] = [];
  if ((action === "quick_run" || action === "create_and_start") && executionMode === "CLOUD") {
    const workerId = `cloud-tick-${wsId}`;
    await sql
      .query(
        `INSERT INTO automation_worker_heartbeats (
          worker_id, worker_kind, workspace_id, status, concurrency, last_heartbeat_at, updated_at
        ) VALUES ($1, 'SERVERLESS_TICK', $2, 'PROCESSING', 2, NOW(), NOW())
        ON CONFLICT (worker_id) DO UPDATE SET status = 'PROCESSING', last_heartbeat_at = NOW(), updated_at = NOW()`,
        [workerId, wsId]
      )
      .catch(() => {});

    for (let i = 0; i < 1; i++) {
      const claimed = await claimNextAutomationJob(sql, workerId, {
        workspaceId: wsId,
        runId: run.id,
        includeLocalChrome: false,
      });
      if (!claimed) break;
      const out = await executeAutomationJob(sql, claimed);
      executedJobs.push({ job_id: claimed.id, job_type: claimed.job_type, status: out.status, error: out.error || null });
    }
    await sql
      .query(
        `UPDATE automation_worker_heartbeats SET status = 'IDLE', last_heartbeat_at = NOW(), updated_at = NOW() WHERE worker_id = $1`,
        [workerId]
      )
      .catch(() => {});
    run = (await recomputeAutomationRunCounters(sql, run.id)) || run;
  }

  return NextResponse.json({
    status: "created",
    run,
    executed_jobs: executedJobs,
    parsed_summary: {
      total_rows: parsed.totalRows,
      unique_keywords: parsed.validKeywords.length,
      duplicates_removed: parsed.duplicatesRemoved,
      invalid_rows_rejected: parsed.invalidRows.length,
      invalid_rows: parsed.invalidRows,
    },
    local_chrome_notice:
      executionMode === "LOCAL_CHROME"
        ? "Waiting for Local Chrome Worker: connect your Windows Chrome agent (/api/automation/worker/local) to process MAPS_LOCAL_CAPTURE jobs."
        : executedJobs.length > 0
        ? `Quick Run processed ${executedJobs.length} initial cloud batch job(s); remaining queued jobs continue via Process Next Cloud Batch or Cloud Worker.`
        : "Cloud pipeline queued; click Process Next Cloud Batch or run workers/automation-worker.mjs to process jobs.",
  });
}
