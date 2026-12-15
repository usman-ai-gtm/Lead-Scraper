import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import crypto from "node:crypto";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "ai_agents", { routePath: "/api/agents" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  const sql = isNeonConfigured() ? getNeonSql() : null;
  if (!sql) return NextResponse.json({ agents: [], executions: [], analytics: { total_runs: 0, total_tokens: 0, total_cost_usd: 0 } });

  const [agents, executions, docs] = await Promise.all([
    sql.query("SELECT * FROM ai_agents WHERE workspace_id = $1 ORDER BY created_at DESC", [gate.access.workspaceId]),
    sql.query(
      `SELECT e.*, a.name AS agent_name
       FROM ai_agent_executions e
       LEFT JOIN ai_agents a ON a.id = e.agent_id
       WHERE e.workspace_id = $1
       ORDER BY e.created_at DESC LIMIT 40`,
      [gate.access.workspaceId]
    ),
    sql.query(
      "SELECT agent_id, COUNT(*)::int AS doc_count FROM ai_agent_knowledge_docs WHERE workspace_id = $1 GROUP BY agent_id",
      [gate.access.workspaceId]
    ),
  ]);

  const docCountMap = new Map((docs || []).map((d: any) => [d.agent_id, Number(d.doc_count)]));
  const isOwner = gate.access.isMasterOwner;
  const enrichedAgents = (agents || []).map((a: any) => ({
    ...a,
    provider_key: isOwner ? a.provider_key : "workspace_ai",
    model_name: isOwner ? a.model_name : null,
    doc_count: docCountMap.get(a.id) || 0,
  }));
  const safeExecutions = (executions || []).map((e: any) => ({
    ...e,
    provider_used: isOwner ? e.provider_used : "workspace_ai",
    model_used: isOwner ? e.model_used : "configured",
  }));

  const totalTokens = safeExecutions.reduce(
    (sum: number, e: any) => sum + Number(e.input_tokens || 0) + Number(e.output_tokens || 0),
    0
  );
  const totalCostUsd = safeExecutions.reduce((sum: number, e: any) => sum + Number(e.estimated_cost_usd || 0), 0);

  return NextResponse.json({
    agents: enrichedAgents,
    executions: safeExecutions,
    quotas: gate.access.quotas,
    analytics: {
      total_runs: safeExecutions.length,
      total_tokens: totalTokens,
      total_cost_usd: Number(totalCostUsd.toFixed(6)),
    },
  });
}

export async function POST(req: Request) {
  const gate = await requireV3Feature(req, "ai_agents", { routePath: "/api/agents" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const body = await req.json().catch(() => ({}));
  const name = String(body.name || "").trim().slice(0, 120);
  const roleTitle = String(body.role_title || "GTM Revenue Strategist").trim().slice(0, 160);
  const instructions = String(body.instructions || "").trim();
  const providerKey = String(body.provider_key || "gemini").trim().slice(0, 40);
  const modelName = body.model_name ? String(body.model_name).trim().slice(0, 120) : null;
  const enabledTools = Array.isArray(body.enabled_tools) ? body.enabled_tools : ["read_leads", "analyze_reviews", "create_crm_deal"];
  const requireApproval = body.require_approval_for_mutations !== false;

  if (!name || !instructions) {
    return NextResponse.json({ detail: "Agent name and instructions are required." }, { status: 400 });
  }

  const agentId = `ag_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const sql = getNeonSql()!;
  const rows = await sql.query(
    `INSERT INTO ai_agents (
       id, workspace_id, owner_user_id, name, role_title, instructions, provider_key, model_name,
       enabled_tools_json, require_approval_for_mutations
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
     RETURNING *`,
    [
      agentId,
      gate.access.workspaceId,
      gate.access.userId,
      name,
      roleTitle,
      instructions,
      providerKey,
      modelName,
      JSON.stringify(enabledTools),
      requireApproval,
    ]
  );

  return NextResponse.json({ status: "success", agent: rows[0] }, { status: 201 });
}
