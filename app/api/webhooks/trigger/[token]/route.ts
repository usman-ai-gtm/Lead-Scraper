import { NextResponse } from "next/server";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { resolveAuthoritativeV3Access } from "@/lib/v3-entitlements";
import { executeWorkflowGraph } from "@/lib/workflow-engine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Inbound Webhook Trigger Endpoint for active Professional+ workflows.
 * Authorizes strictly against the workflow owner's active entitlements (fails closed if expired/downgraded).
 */
export async function POST(req: Request, { params }: { params: { token: string } }) {
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }
  const sql = getNeonSql()!;
  const tokenRows = await sql.query(
    `SELECT t.token, t.is_active AS token_active, wd.*
     FROM workflow_webhook_tokens t
     JOIN workflow_definitions wd ON wd.id = t.workflow_id
     WHERE t.token = $1 LIMIT 1`,
    [params.token]
  );
  if (!tokenRows || tokenRows.length === 0) {
    return NextResponse.json({ detail: "Invalid webhook token" }, { status: 404 });
  }
  const row = tokenRows[0];
  if (!row.token_active || !row.is_active) {
    return NextResponse.json({ detail: "Webhook or workflow is paused/inactive" }, { status: 403 });
  }

  const ownerAccess = await resolveAuthoritativeV3Access({
    id: row.owner_user_id,
    _skipSessionVersionCheck: true,
  });
  if (!ownerAccess || ownerAccess.isLocked || (!ownerAccess.isMasterOwner && !ownerAccess.features.workflow_webhooks_http)) {
    return NextResponse.json(
      { detail: "Workflow owner subscription or webhook entitlement is inactive or expired." },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => ({}));
  await sql.query("UPDATE workflow_webhook_tokens SET last_triggered_at = NOW() WHERE token = $1", [params.token]);

  try {
    const res = await executeWorkflowGraph({
      workflowId: row.id,
      workflowName: row.name,
      nodes: Array.isArray(row.nodes_json) ? row.nodes_json : [],
      edges: Array.isArray(row.edges_json) ? row.edges_json : [],
      inputPayload: body,
      access: ownerAccess,
      triggerSource: "WEBHOOK",
    });
    return NextResponse.json(res);
  } catch (err: any) {
    return NextResponse.json({ detail: err?.message || "Webhook execution failed" }, { status: Number(err?.statusCode) || 500 });
  }
}
