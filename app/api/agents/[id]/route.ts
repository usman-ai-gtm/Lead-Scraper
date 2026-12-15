import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

function chunkText(text: string, maxChars = 600): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  const chunks: string[] = [];
  for (let i = 0; i < clean.length; i += maxChars) {
    chunks.push(clean.slice(i, i + maxChars));
  }
  return chunks.slice(0, 40);
}

export async function GET(req: Request, { params }: { params: { id: string } }) {
  noStore();
  const gate = await requireV3Feature(req, "ai_agents", { routePath: `/api/agents/${params.id}` });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const sql = getNeonSql()!;
  const rows = await sql.query("SELECT * FROM ai_agents WHERE id = $1 AND workspace_id = $2 LIMIT 1", [
    params.id,
    gate.access.workspaceId,
  ]);
  if (!rows || rows.length === 0) return NextResponse.json({ detail: "Agent not found" }, { status: 404 });

  const [docs, memory, executions] = await Promise.all([
    sql.query("SELECT id, title, content_text, created_at FROM ai_agent_knowledge_docs WHERE agent_id = $1 ORDER BY id DESC", [params.id]),
    sql.query("SELECT id, memory_key, memory_value, updated_at FROM ai_agent_memory WHERE agent_id = $1 ORDER BY updated_at DESC", [params.id]),
    sql.query("SELECT * FROM ai_agent_executions WHERE agent_id = $1 ORDER BY created_at DESC LIMIT 20", [params.id]),
  ]);

  return NextResponse.json({ agent: rows[0], docs, memory, executions });
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const gate = await requireV3Feature(req, "ai_agents", { routePath: `/api/agents/${params.id}` });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const sql = getNeonSql()!;
  const owns = await sql.query("SELECT * FROM ai_agents WHERE id = $1 AND workspace_id = $2 LIMIT 1", [
    params.id,
    gate.access.workspaceId,
  ]);
  if (!owns || owns.length === 0) return NextResponse.json({ detail: "Agent not found" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").toLowerCase();

  if (action === "add_knowledge") {
    const title = String(body.title || "Uploaded Knowledge Document").trim().slice(0, 200);
    const contentText = String(body.content_text || "").trim();
    if (!contentText) return NextResponse.json({ detail: "Document content_text is required" }, { status: 400 });
    const chunks = chunkText(contentText);
    const ins = await sql.query(
      `INSERT INTO ai_agent_knowledge_docs (agent_id, workspace_id, title, content_text, chunks_json)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING id, title, created_at`,
      [params.id, gate.access.workspaceId, title, contentText, JSON.stringify(chunks)]
    );
    return NextResponse.json({ status: "success", doc: ins[0], chunks_indexed: chunks.length }, { status: 201 });
  }

  if (action === "set_memory") {
    const memKey = String(body.memory_key || "").trim().slice(0, 120);
    const memVal = String(body.memory_value || "").trim();
    if (!memKey) return NextResponse.json({ detail: "memory_key required" }, { status: 400 });
    const ins = await sql.query(
      `INSERT INTO ai_agent_memory (agent_id, workspace_id, memory_key, memory_value, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (agent_id, memory_key) DO UPDATE SET memory_value = EXCLUDED.memory_value, updated_at = NOW()
       RETURNING *`,
      [params.id, gate.access.workspaceId, memKey, memVal]
    );
    return NextResponse.json({ status: "success", memory: ins[0] });
  }

  if (action === "review_approval") {
    const executionId = String(body.execution_id || "").trim();
    const approve = Boolean(body.approve);
    const exRows = await sql.query(
      "SELECT * FROM ai_agent_executions WHERE id = $1 AND agent_id = $2 AND workspace_id = $3 LIMIT 1",
      [executionId, params.id, gate.access.workspaceId]
    );
    if (!exRows || exRows.length === 0) return NextResponse.json({ detail: "Execution not found" }, { status: 404 });
    const ex = exRows[0];
    if (ex.status !== "PENDING_APPROVAL") {
      return NextResponse.json({ detail: "Execution is not awaiting human approval." }, { status: 400 });
    }

    if (approve && ex.pending_action_json?.action === "create_crm_deal") {
      await sql
        .query(
          `INSERT INTO crm_deals (workspace_id, title, stage, amount, currency, probability, expected_value, owner, source, payment_status, is_manual, is_legacy_unverified, created_at, updated_at)
           VALUES ($1, $2, $3, $4, 'USD', 60, 0, $5, 'AI Agent Proposal', 'UNPAID', FALSE, FALSE, NOW()::text, NOW()::text)`,
          [
            gate.access.workspaceId,
            ex.pending_action_json.deal_title || "AI Agent Proposed Opportunity",
            ex.pending_action_json.stage || "Qualified",
            Number(ex.pending_action_json.amount || 0),
            owns[0].name,
          ]
        )
        .catch(() => {});
    }

    const nextStatus = approve ? "APPROVED" : "REJECTED";
    await sql.query("UPDATE ai_agent_executions SET status = $2 WHERE id = $1", [executionId, nextStatus]);
    return NextResponse.json({ status: nextStatus, execution_id: executionId });
  }

  return NextResponse.json({ detail: "Unsupported action" }, { status: 400 });
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const gate = await requireV3Feature(req, "ai_agents", { routePath: `/api/agents/${params.id}` });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const sql = getNeonSql()!;
  await sql.query("DELETE FROM ai_agents WHERE id = $1 AND workspace_id = $2", [params.id, gate.access.workspaceId]);
  return NextResponse.json({ status: "deleted", id: params.id });
}
