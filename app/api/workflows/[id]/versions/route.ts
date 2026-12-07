import { NextResponse } from "next/server";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { validateWorkflowGraphForEntitlements } from "@/lib/workflow-engine";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const gate = await requireV3Feature(req, "workflow_builder", { routePath: `/api/workflows/${params.id}/versions` });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const body = await req.json().catch(() => ({}));
  const targetVersion = parseInt(String(body.version_number || ""), 10);
  if (Number.isNaN(targetVersion) || targetVersion <= 0) {
    return NextResponse.json({ detail: "Valid version_number required" }, { status: 400 });
  }

  const sql = getNeonSql()!;
  const wfRows = await sql.query(
    "SELECT * FROM workflow_definitions WHERE id = $1 AND workspace_id = $2 LIMIT 1",
    [params.id, gate.access.workspaceId]
  );
  if (!wfRows || wfRows.length === 0) {
    return NextResponse.json({ detail: "Workflow not found" }, { status: 404 });
  }

  const vRows = await sql.query(
    "SELECT * FROM workflow_versions WHERE workflow_id = $1 AND version_number = $2 LIMIT 1",
    [params.id, targetVersion]
  );
  if (!vRows || vRows.length === 0) {
    return NextResponse.json({ detail: `Version ${targetVersion} not found` }, { status: 404 });
  }
  const snap = vRows[0];
  const check = validateWorkflowGraphForEntitlements(snap.nodes_json || [], gate.access);
  if (!check.ok) {
    return NextResponse.json({ detail: check.detail }, { status: 403 });
  }

  const nextVer = Number(wfRows[0].current_version || 1) + 1;
  const upd = await sql.query(
    `UPDATE workflow_definitions
     SET nodes_json = $3::jsonb, edges_json = $4::jsonb, current_version = $5, updated_at = NOW()
     WHERE id = $1 AND workspace_id = $2
     RETURNING *`,
    [params.id, gate.access.workspaceId, JSON.stringify(snap.nodes_json), JSON.stringify(snap.edges_json), nextVer]
  );
  await sql.query(
    `INSERT INTO workflow_versions (workflow_id, version_number, nodes_json, edges_json, created_by_user_id, change_summary)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6)`,
    [params.id, nextVer, JSON.stringify(snap.nodes_json), JSON.stringify(snap.edges_json), gate.access.userId, `Rolled back to v${targetVersion}`]
  );
  return NextResponse.json({ status: "success", workflow: upd[0] });
}
