import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import {
  getNodeCatalogMeta,
  normalizeWorkflowNodeType,
  validateWorkflowGraphForEntitlements,
} from "@/lib/workflow-engine";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  noStore();
  const gate = await requireV3Feature(req, "workflow_builder", { routePath: `/api/workflows/${params.id}` });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const sql = getNeonSql()!;
  const rows = await sql.query(
    "SELECT * FROM workflow_definitions WHERE id = $1 AND workspace_id = $2 LIMIT 1",
    [params.id, gate.access.workspaceId]
  );
  if (!rows || rows.length === 0) {
    return NextResponse.json({ detail: "Workflow not found in workspace" }, { status: 404 });
  }

  const [versions, executions, tokens] = await Promise.all([
    sql.query("SELECT id, version_number, change_summary, created_at FROM workflow_versions WHERE workflow_id = $1 ORDER BY version_number DESC LIMIT 20", [params.id]),
    sql.query("SELECT * FROM workflow_executions WHERE workflow_id = $1 ORDER BY started_at DESC LIMIT 20", [params.id]),
    sql.query("SELECT token, is_active, last_triggered_at FROM workflow_webhook_tokens WHERE workflow_id = $1 LIMIT 1", [params.id]),
  ]);

  return NextResponse.json({
    workflow: rows[0],
    versions,
    executions,
    webhook: tokens[0] || null,
  });
}

export async function PUT(req: Request, { params }: { params: { id: string } }) {
  const gate = await requireV3Feature(req, "workflow_builder", { routePath: `/api/workflows/${params.id}` });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const sql = getNeonSql()!;
  const existingRows = await sql.query(
    "SELECT * FROM workflow_definitions WHERE id = $1 AND workspace_id = $2 LIMIT 1",
    [params.id, gate.access.workspaceId]
  );
  if (!existingRows || existingRows.length === 0) {
    return NextResponse.json({ detail: "Workflow not found in workspace" }, { status: 404 });
  }
  const existing = existingRows[0];

  const body = await req.json().catch(() => ({}));
  const name = body.name ? String(body.name).trim().slice(0, 160) : existing.name;
  const description = body.description !== undefined ? String(body.description).trim().slice(0, 500) : existing.description;
  const rawNodes = Array.isArray(body.nodes) ? body.nodes : existing.nodes_json;
  const nodes = (Array.isArray(rawNodes) ? rawNodes : []).map((n: any) => {
    const canonical = normalizeWorkflowNodeType(n?.type || "");
    const meta = getNodeCatalogMeta(canonical);
    return { ...n, type: canonical, category: n?.category || meta?.category || "GTM" };
  });
  const edges = Array.isArray(body.edges) ? body.edges : existing.edges_json;
  const existingStatus = String(existing.status || (existing.is_active ? "ACTIVE" : "DRAFT")).toUpperCase();
  const rawStatus = body.status
    ? String(body.status).toUpperCase()
    : typeof body.is_active === "boolean"
    ? body.is_active
      ? "ACTIVE"
      : "DRAFT"
    : existingStatus;
  const status = ["DRAFT", "ACTIVE", "PAUSED", "DISABLED"].includes(rawStatus) ? rawStatus : existingStatus;
  const isActive = status === "ACTIVE";
  const triggerType = body.trigger_type ? String(body.trigger_type).toUpperCase() : existing.trigger_type;

  const check = validateWorkflowGraphForEntitlements(nodes, gate.access);
  if (!check.ok) {
    return NextResponse.json(
      {
        detail: check.detail,
        blocked_node_type: check.blockedNodeType,
        missing_feature: check.missingFeature,
      },
      { status: check.missingFeature ? 403 : 400 }
    );
  }

  // Enforce active workflows cap when activating a previously inactive workflow
  if (isActive && !existing.is_active && !gate.access.isMasterOwner) {
    const activeLimit = gate.access.quotas?.active_workflows?.limit ?? 0;
    const activeUsed = gate.access.quotas?.active_workflows?.used ?? 0;
    if (activeLimit >= 0 && activeUsed >= activeLimit) {
      return NextResponse.json(
        { detail: `Active workflow quota exceeded (${activeUsed}/${activeLimit}).`, code: "WORKFLOW_QUOTA_EXCEEDED" },
        { status: 403 }
      );
    }
  }

  const nextVersion = Number(existing.current_version || 1) + 1;
  const updated = await sql.query(
    `UPDATE workflow_definitions
     SET name = $3, description = $4, trigger_type = $5, is_active = $6, status = $7, current_version = $8,
         nodes_json = $9::jsonb, edges_json = $10::jsonb, updated_at = NOW()
     WHERE id = $1 AND workspace_id = $2
     RETURNING *`,
    [params.id, gate.access.workspaceId, name, description, triggerType, isActive, status, nextVersion, JSON.stringify(nodes), JSON.stringify(edges)]
  );

  await sql.query(
    `INSERT INTO workflow_versions (workflow_id, version_number, nodes_json, edges_json, created_by_user_id, change_summary)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6)`,
    [params.id, nextVersion, JSON.stringify(nodes), JSON.stringify(edges), gate.access.userId, body.change_summary || `Version ${nextVersion}`]
  );

  return NextResponse.json({ status: "success", workflow: updated[0] });
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const gate = await requireV3Feature(req, "workflow_builder", { routePath: `/api/workflows/${params.id}` });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const sql = getNeonSql()!;
  const del = await sql.query(
    "DELETE FROM workflow_definitions WHERE id = $1 AND workspace_id = $2 RETURNING id",
    [params.id, gate.access.workspaceId]
  );
  if (!del || del.length === 0) {
    return NextResponse.json({ detail: "Workflow not found" }, { status: 404 });
  }
  return NextResponse.json({ status: "success", deleted_id: params.id });
}
