import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature, consumeV3Quota } from "@/lib/v3-entitlements";
import { callUnifiedAiRouter } from "@/lib/ai-router";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const gate = await requireV3Feature(req, "ai_agents", { routePath: `/api/agents/${params.id}/run` });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const quota = await consumeV3Quota(gate.access, "monthly_ai_agent_runs", 1);
  if (!quota.allowed) {
    return NextResponse.json({ detail: quota.detail || "AI Agent execution quota reached." }, { status: 403 });
  }

  const sql = getNeonSql()!;
  const agentRows = await sql.query("SELECT * FROM ai_agents WHERE id = $1 AND workspace_id = $2 LIMIT 1", [
    params.id,
    gate.access.workspaceId,
  ]);
  if (!agentRows || agentRows.length === 0) return NextResponse.json({ detail: "Agent not found" }, { status: 404 });
  const agent = agentRows[0];

  const body = await req.json().catch(() => ({}));
  const promptText = String(body.prompt || "").trim();
  const proposeAction = body.propose_crm_action === true;
  if (!promptText) return NextResponse.json({ detail: "Prompt text is required" }, { status: 400 });

  const startedAt = Date.now();
  const [docs, memory, leads] = await Promise.all([
    sql.query("SELECT title, chunks_json FROM ai_agent_knowledge_docs WHERE agent_id = $1 LIMIT 10", [params.id]),
    sql.query("SELECT memory_key, memory_value FROM ai_agent_memory WHERE agent_id = $1 LIMIT 15", [params.id]),
    sql.query(
      "SELECT id, business_name, email, phone, website, country, industry FROM leads WHERE workspace_id = $1 ORDER BY id DESC LIMIT 6",
      [gate.access.workspaceId]
    ),
  ]);

  // Keyword overlap RAG retrieval over indexed knowledge chunks
  const queryTerms = promptText.toLowerCase().split(/\s+/).filter((t) => t.length > 2);
  const scoredChunks: Array<{ title: string; chunk: string; score: number }> = [];
  for (const d of docs || []) {
    const chList = Array.isArray(d.chunks_json) ? d.chunks_json : [];
    for (const ch of chList) {
      const lower = String(ch).toLowerCase();
      const score = queryTerms.reduce((acc, term) => acc + (lower.includes(term) ? 1 : 0), 0);
      scoredChunks.push({ title: d.title, chunk: String(ch), score });
    }
  }
  scoredChunks.sort((a, b) => b.score - a.score);
  const topContext = scoredChunks
    .slice(0, 4)
    .map((c) => `[Doc: ${c.title}] ${c.chunk}`)
    .join("\n\n");

  const memoryContext = (memory || []).map((m: any) => `${m.memory_key}: ${m.memory_value}`).join("\n");
  const leadSnapshot = (leads || [])
    .map((l: any) => `- ${l.business_name} (${l.country || ""}) | ${l.website || "no-site"} | ${l.email || "no-email"}`)
    .join("\n");

  const systemPrompt = `${agent.instructions}

Workspace Knowledge Context:
${topContext || "No knowledge documents uploaded yet."}

Persistent Agent Memory:
${memoryContext || "None"}

Recent Workspace Leads Sample (read-only tool context):
${leadSnapshot || "No leads saved yet."}`;

  const aiRes = await callUnifiedAiRouter(promptText, { systemPrompt });

  const latencyMs = Date.now() - startedAt;
  const responseText = aiRes.ok
    ? aiRes.text
    : `AI provider unavailable in environment (${aiRes.errors.join("; ")}). Context evaluated with ${(scoredChunks || []).length} indexed knowledge chunks and ${(leads || []).length} workspace leads.`;

  const inputTokens = Math.max(20, Math.ceil((systemPrompt.length + promptText.length) / 4));
  const outputTokens = Math.max(10, Math.ceil(responseText.length / 4));
  const estCostUsd = Number(((inputTokens * 0.00000015) + (outputTokens * 0.0000006)).toFixed(6));

  const pendingAction =
    proposeAction && agent.require_approval_for_mutations
      ? {
          action: "create_crm_deal",
          deal_title: body.proposed_deal_title || `AI Agent Lead Deal (${new Date().toISOString().slice(0, 10)})`,
          stage: "Qualified",
          amount: 2500,
        }
      : null;

  const execStatus = pendingAction ? "PENDING_APPROVAL" : "COMPLETED";
  const execId = `agx_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

  const inserted = await sql.query(
    `INSERT INTO ai_agent_executions (
       id, agent_id, workspace_id, user_id, prompt_text, response_text,
       provider_used, model_used, input_tokens, output_tokens, estimated_cost_usd,
       latency_ms, status, pending_action_json, tool_calls_json
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15::jsonb)
     RETURNING *`,
    [
      execId,
      agent.id,
      gate.access.workspaceId,
      gate.access.userId,
      promptText,
      responseText,
      aiRes.ok ? aiRes.providerUsed : "fallback_context_engine",
      aiRes.ok ? aiRes.modelUsed : "deterministic-rag",
      inputTokens,
      outputTokens,
      estCostUsd,
      latencyMs,
      execStatus,
      pendingAction ? JSON.stringify(pendingAction) : null,
      JSON.stringify([
        { tool: "retrieve_knowledge_docs", chunks_matched: topContext ? 4 : 0 },
        { tool: "read_workspace_leads", rows: (leads || []).length },
      ]),
    ]
  );

  return NextResponse.json({
    execution: inserted[0],
    quota_remaining: quota.remaining,
  });
}
