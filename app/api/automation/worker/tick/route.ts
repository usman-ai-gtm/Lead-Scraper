import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { claimNextAutomationJob, executeAutomationJob } from "@/lib/automation-queue";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

function isAuthorizedWorkerCall(req: Request): boolean {
  const auth = req.headers.get("authorization") || "";
  const secretCandidates = [
    process.env.AUTOMATION_WORKER_SECRET,
    process.env.CRON_SECRET,
    process.env.SECRET_KEY,
  ]
    .map((s) => String(s || "").trim())
    .filter(Boolean);
  if (secretCandidates.length === 0) return false;
  return secretCandidates.some((s) => auth === `Bearer ${s}`);
}

export async function POST(req: Request) {
  noStore();
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const isInternalWorker = isAuthorizedWorkerCall(req);
  let scopedWorkspaceId: number | null = null;

  if (!isInternalWorker) {
    const gate = await requireV3Feature(req, "automation_center", { routePath: "/api/automation/worker/tick" });
    if (!gate.allowed) {
      return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
    }
    scopedWorkspaceId = gate.access.workspaceId;
  }

  const body = await req.json().catch(() => ({}));
  const maxJobs = Math.max(1, Math.min(4, Number(body.max_jobs || 2)));
  const workerId = String(body.worker_id || req.headers.get("x-worker-id") || (isInternalWorker ? "cloud-worker" : `ws-tick-${scopedWorkspaceId}`)).slice(0, 80);
  const runIdFilter = typeof body.run_id === "string" ? body.run_id : null;
  const softDeadlineMs = Date.now() + 38000;

  const sql = getNeonSql()!;
  await sql
    .query(
      `INSERT INTO automation_worker_heartbeats (
        worker_id, worker_kind, workspace_id, status, concurrency, last_heartbeat_at, updated_at
      ) VALUES ($1,$2,$3,'PROCESSING',$4,NOW(),NOW())
      ON CONFLICT (worker_id) DO UPDATE SET
        status = 'PROCESSING',
        last_heartbeat_at = NOW(),
        updated_at = NOW()`,
      [workerId, isInternalWorker ? "CLOUD_WORKER" : "SERVERLESS_TICK", scopedWorkspaceId, maxJobs]
    )
    .catch(() => {});

  const jobResults: any[] = [];
  let completedCount = 0;
  let failedCount = 0;
  let retryingCount = 0;

  for (let i = 0; i < maxJobs; i++) {
    if (i > 0 && Date.now() >= softDeadlineMs) break;
    const job = await claimNextAutomationJob(sql, workerId, {
      workspaceId: scopedWorkspaceId,
      runId: runIdFilter,
      includeLocalChrome: false,
    });
    if (!job) break;
    const out = await executeAutomationJob(sql, job);
    if (out.status === "COMPLETED") completedCount++;
    else if (out.status === "RETRYING") retryingCount++;
    else failedCount++;

    jobResults.push({
      job_id: job.id,
      job_type: job.job_type,
      stage: job.stage,
      status: out.status,
      error: out.error || null,
      result: out.result,
    });
  }

  await sql
    .query(
      `UPDATE automation_worker_heartbeats
       SET status = 'IDLE',
           processed_count = processed_count + $2,
           failed_count = failed_count + $3,
           last_heartbeat_at = NOW(),
           updated_at = NOW()
       WHERE worker_id = $1`,
      [workerId, completedCount, failedCount]
    )
    .catch(() => {});

  return NextResponse.json({
    worker_id: workerId,
    claimed_count: jobResults.length,
    completed_count: completedCount,
    retrying_count: retryingCount,
    failed_count: failedCount,
    jobs: jobResults,
  });
}
