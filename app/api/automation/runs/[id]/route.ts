import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { controlAutomationRun, retrySingleAutomationJob } from "@/lib/automation-queue";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request, context: { params: { id: string } }) {
  noStore();
  const gate = await requireV3Feature(req, "workflow_builder", { routePath: `/api/automation/runs/${context.params.id}` });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const sql = getNeonSql()!;
  const wsId = gate.access.workspaceId;
  const runId = context.params.id;

  const runs = await sql.query("SELECT * FROM automation_runs WHERE id = $1 AND workspace_id = $2 LIMIT 1", [runId, wsId]);
  if (!runs?.[0]) {
    return NextResponse.json({ detail: "Automation run not found" }, { status: 404 });
  }
  const [jobs, events] = await Promise.all([
    sql.query("SELECT * FROM automation_jobs WHERE run_id = $1 AND workspace_id = $2 ORDER BY created_at ASC", [runId, wsId]),
    sql.query("SELECT * FROM automation_job_events WHERE run_id = $1 AND workspace_id = $2 ORDER BY created_at DESC LIMIT 100", [runId, wsId]),
  ]);
  const [drafts, evidences] = await Promise.all([
    sql.query("SELECT * FROM personalized_email_drafts WHERE run_id = $1 AND workspace_id = $2 ORDER BY created_at DESC LIMIT 100", [runId, wsId]),
    sql.query(
      `SELECT ee.* FROM email_evidences ee
       JOIN leads l ON l.id = ee.lead_id
       WHERE ee.workspace_id = $1 AND l.automation_run_id = $2
       ORDER BY ee.created_at DESC LIMIT 100`,
      [wsId, runId]
    ),
  ]);

  return NextResponse.json({
    run: runs[0],
    jobs,
    events,
    drafts,
    email_evidences: evidences,
  });
}

export async function POST(req: Request, context: { params: { id: string } }) {
  noStore();
  const gate = await requireV3Feature(req, "workflow_builder", { routePath: `/api/automation/runs/${context.params.id}` });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").toLowerCase();
  const allowedActions = new Set(["start", "pause", "resume", "stop", "cancel", "retry_failed", "retry_job"]);
  if (!allowedActions.has(action)) {
    return NextResponse.json({ detail: `Unsupported run control action "${action}".` }, { status: 400 });
  }

  const sql = getNeonSql()!;
  if (action === "retry_job") {
    const jobId = String(body.job_id || "").trim();
    if (!jobId) {
      return NextResponse.json({ detail: "job_id is required for retry_job." }, { status: 400 });
    }
    const ret = await retrySingleAutomationJob(sql, gate.access.workspaceId, jobId, gate.access.userId);
    if (!ret) {
      return NextResponse.json({ detail: "Retryable job not found in workspace" }, { status: 404 });
    }
    return NextResponse.json({ status: "ok", action, job: ret.job, run: ret.run });
  }

  const updated = await controlAutomationRun(
    sql,
    gate.access.workspaceId,
    context.params.id,
    action as any,
    gate.access.userId
  );
  if (!updated) {
    return NextResponse.json({ detail: "Automation run not found in workspace" }, { status: 404 });
  }

  return NextResponse.json({ status: "ok", action, run: updated });
}
