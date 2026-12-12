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
  const wfStatus = String(wf.status || (wf.is_active ? "ACTIVE" : "DRAFT")).toUpperCase();
  const body = await req.json().catch(() => ({}));

  if (wfStatus === "DISABLED") {
    return NextResponse.json(
      { detail: "Workflow is DISABLED. Switch state to DRAFT or ACTIVE before executing." },
      { status: 400 }
    );
  }
  if (wfStatus === "PAUSED" && !body.force_test_run) {
    return NextResponse.json(
      { detail: "Workflow is PAUSED. Resume to ACTIVE or click Test & Run explicitly." },
      { status: 400 }
    );
  }

  let effectiveInput = body.input ?? {};
  let resumeNodeId: string | null = null;
  if (body.resume_from_execution_id) {
    const prevRows = await sql
      .query(
        "SELECT * FROM workflow_executions WHERE id = $1 AND workflow_id = $2 AND workspace_id = $3 LIMIT 1",
        [String(body.resume_from_execution_id), wf.id, gate.access.workspaceId]
      )
      .catch(() => []);
    const prevExec = prevRows?.[0];
    if (prevExec?.last_failed_node_id) {
      resumeNodeId = String(prevExec.last_failed_node_id);
      const nodeRuns = await sql
        .query(
          "SELECT node_id, input_json FROM workflow_node_runs WHERE execution_id = $1 AND node_id = $2 ORDER BY id DESC LIMIT 1",
          [prevExec.id, resumeNodeId]
        )
        .catch(() => []);
      if (nodeRuns?.[0]?.input_json) {
        effectiveInput = nodeRuns[0].input_json;
      }
    }
  }

  // Reject overriding nodes/edges inline at runtime to prevent privilege escalation
  try {
    const result = await executeWorkflowGraph({
      workflowId: wf.id,
      workflowName: wf.name,
      nodes: Array.isArray(wf.nodes_json) ? wf.nodes_json : [],
      edges: Array.isArray(wf.edges_json) ? wf.edges_json : [],
      inputPayload: effectiveInput,
      access: gate.access,
      triggerSource: "MANUAL",
      resumeFromNodeId: resumeNodeId,
    });
    return NextResponse.json(result);
  } catch (err: any) {
    const code = Number(err?.statusCode) || 500;
    return NextResponse.json({ detail: err?.message || "Workflow execution failed" }, { status: code });
  }
}
