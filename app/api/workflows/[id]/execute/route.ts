import { NextResponse } from "next/server";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { executeWorkflowGraph } from "@/lib/workflow-engine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const gate = await requireV3Feature(req, "workflow_builder", { routePath: `/api/workflows/${params.id}/execute` });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const sql = getNeonSql()!;
  const rows = await sql.query(
    "SELECT * FROM workflow_definitions WHERE id = $1 AND workspace_id = $2 LIMIT 1",
    [params.id, gate.access.workspaceId]
  );
  if (!rows || rows.length === 0) {
    return NextResponse.json({ detail: "Workflow not found in workspace" }, { status: 404 });
  }
  const wf = rows[0];
  const body = await req.json().catch(() => ({}));

  // Reject overriding nodes/edges inline at runtime to prevent privilege escalation
  try {
    const result = await executeWorkflowGraph({
      workflowId: wf.id,
      workflowName: wf.name,
      nodes: Array.isArray(wf.nodes_json) ? wf.nodes_json : [],
      edges: Array.isArray(wf.edges_json) ? wf.edges_json : [],
      inputPayload: body.input ?? {},
      access: gate.access,
      triggerSource: "MANUAL",
    });
    return NextResponse.json(result);
  } catch (err: any) {
    const code = Number(err?.statusCode) || 500;
    return NextResponse.json({ detail: err?.message || "Workflow execution failed" }, { status: code });
  }
}
