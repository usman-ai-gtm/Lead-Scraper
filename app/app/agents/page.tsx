"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import {
  Bot, Plus, Play, FileText, Brain, ShieldCheck, CheckCircle2, XCircle,
  Lock, ArrowRight, Sparkles, RefreshCw, Trash2, Coins, Cpu
} from "lucide-react";

export default function AIAgentsPage() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState<string | null>(null);
  const [agents, setAgents] = useState<any[]>([]);
  const [executions, setExecutions] = useState<any[]>([]);
  const [analytics, setAnalytics] = useState<any>({ total_runs: 0, total_tokens: 0, total_cost_usd: 0 });
  const [quotas, setQuotas] = useState<any>(null);

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [docs, setDocs] = useState<any[]>([]);
  const [memory, setMemory] = useState<any[]>([]);

  // Create form
  const [name, setName] = useState("");
  const [roleTitle, setRoleTitle] = useState("B2B Outreach & Review Strategist");
  const [instructions, setInstructions] = useState("Analyze workspace leads and uploaded playbooks honestly. Never fabricate unverified company facts.");
  const [requireApproval, setRequireApproval] = useState(true);

  // Knowledge upload & prompt
  const [docTitle, setDocTitle] = useState("");
  const [docText, setDocText] = useState("");
  const [memKey, setMemKey] = useState("");
  const [memVal, setMemVal] = useState("");
  const [prompt, setPrompt] = useState("");
  const [proposeCrm, setProposeCrm] = useState(false);
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const authHeaders = () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/agents", { headers: authHeaders(), cache: "no-store" });
      const data = await res.json();
      if (res.status === 403 || res.status === 401) {
        setForbidden(data.detail || "AI Agent Builder requires Business or Agency plan.");
        return;
      }
      setForbidden(null);
      setAgents(data.agents || []);
      setExecutions(data.executions || []);
      setAnalytics(data.analytics || { total_runs: 0, total_tokens: 0, total_cost_usd: 0 });
      setQuotas(data.quotas || null);
      if (!selectedAgentId && data.agents?.length > 0) {
        void loadDetails(data.agents[0].id);
      }
    } finally {
      setLoading(false);
    }
  };

  const loadDetails = async (id: string) => {
    setSelectedAgentId(id);
    const res = await fetch(`/api/agents/${id}`, { headers: authHeaders(), cache: "no-store" });
    if (res.ok) {
      const d = await res.json();
      setDocs(d.docs || []);
      setMemory(d.memory || []);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) {
    return (
      <div className="p-8 text-slate-300 flex items-center gap-2">
        <RefreshCw className="h-5 w-5 animate-spin text-blue-400" /> Loading AI Agents...
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-8 text-center space-y-4">
          <Lock className="h-10 w-10 text-amber-400 mx-auto" />
          <h1 className="text-2xl font-bold text-white">AI Agent Builder Locked</h1>
          <p className="text-sm text-slate-300">{forbidden}</p>
          <Link href="/app/subscription" className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-bold">
            <Sparkles className="h-4 w-4" /> Upgrade to Business or Agency <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    );
  }

  const activeAgent = agents.find((a) => a.id === selectedAgentId) || null;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Bot className="h-6 w-6 text-purple-400" /> AI Agent Builder &amp; Playbook Analysts
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Create reusable specialist AI assistants with your own uploaded playbooks, ICP notes, persistent memory, and workspace lead context — separate from multi-step Visual Workflows.
          </p>
        </div>
        <div className="flex flex-wrap gap-3 text-xs">
          <div className="px-3.5 py-2 rounded-xl border border-white/10 bg-[#0d121f]">
            <span className="text-slate-400">Runs Remaining:</span>{" "}
            <strong className="text-emerald-400">
              {quotas?.monthly_ai_agent_runs?.limit < 0 ? "Unlimited" : quotas?.monthly_ai_agent_runs?.remaining ?? 0}
            </strong>
          </div>
          <div className="px-3.5 py-2 rounded-xl border border-white/10 bg-[#0d121f] flex items-center gap-1.5">
            <Cpu className="h-3.5 w-3.5 text-blue-400" />
            <span className="text-slate-400">Tokens:</span> <strong className="text-white">{analytics.total_tokens.toLocaleString()}</strong>
          </div>
          <div className="px-3.5 py-2 rounded-xl border border-white/10 bg-[#0d121f] flex items-center gap-1.5">
            <Coins className="h-3.5 w-3.5 text-amber-400" />
            <span className="text-slate-400">Est. Cost:</span> <strong className="text-white">${analytics.total_cost_usd}</strong>
          </div>
        </div>
      </div>

      {msg && <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-4 py-2.5 text-xs text-blue-200">{msg}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Create Agent + List */}
        <div className="lg:col-span-4 space-y-4">
          <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white flex items-center gap-1.5"><Plus className="h-4 w-4 text-blue-400" /> Create AI Agent</h2>
              <span className="text-[10px] text-slate-400">Task Presets</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { n: "Lead Qualifier", r: "B2B Lead Qualification Analyst", i: "Evaluate saved leads using our ICP document and return qualified priority + missing contact gaps without inventing facts." },
                { n: "Outreach Drafter", r: "Email Personalization Specialist", i: "Write concise plain-text outreach drafts strictly referencing observed website details and our offer playbook." },
                { n: "Objection Coach", r: "Sales Reply & Objection Strategist", i: "Analyze prospect replies against our FAQ memory and propose calm, factual response options." },
              ].map((preset) => (
                <button
                  key={preset.n}
                  type="button"
                  onClick={() => {
                    setName(preset.n);
                    setRoleTitle(preset.r);
                    setInstructions(preset.i);
                  }}
                  className="px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/10 text-[10px] text-slate-300"
                >
                  + {preset.n}
                </button>
              ))}
            </div>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Agent Name (e.g. Agency Outbound Closer)"
              className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
            />
            <input
              value={roleTitle}
              onChange={(e) => setRoleTitle(e.target.value)}
              placeholder="Role Title"
              className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
            />
            <textarea
              rows={3}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="System instructions..."
              className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
            />
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input type="checkbox" checked={requireApproval} onChange={(e) => setRequireApproval(e.target.checked)} className="accent-blue-500" />
              <span>Require human approval before CRM mutations</span>
            </label>
            <button
              type="button"
              onClick={async () => {
                const res = await fetch("/api/agents", {
                  method: "POST",
                  headers: authHeaders(),
                  body: JSON.stringify({ name, role_title: roleTitle, instructions, require_approval_for_mutations: requireApproval }),
                });
                const d = await res.json();
                if (!res.ok) return setMsg(d.detail || "Failed");
                setName("");
                setMsg(`Created agent "${d.agent.name}".`);
                await loadAll();
                await loadDetails(d.agent.id);
              }}
              className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
            >
              Create Agent
            </button>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-2">
            <h3 className="text-xs font-bold uppercase text-slate-400">Workspace Agents ({agents.length})</h3>
            {agents.map((a) => (
              <div
                key={a.id}
                onClick={() => void loadDetails(a.id)}
                className={`p-3 rounded-xl border cursor-pointer flex items-center justify-between ${
                  selectedAgentId === a.id ? "border-purple-500/50 bg-purple-500/10" : "border-white/10 bg-white/[0.02]"
                }`}
              >
                <div>
                  <div className="text-xs font-bold text-white">{a.name}</div>
                  <div className="text-[10px] text-slate-400">{a.role_title} • {a.doc_count || 0} docs</div>
                </div>
                <button
                  type="button"
                  onClick={async (e) => {
                    e.stopPropagation();
                    await fetch(`/api/agents/${a.id}`, { method: "DELETE", headers: authHeaders() });
                    if (selectedAgentId === a.id) setSelectedAgentId(null);
                    await loadAll();
                  }}
                  className="text-slate-500 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Agent Workbench */}
        <div className="lg:col-span-8 space-y-4">
          {activeAgent ? (
            <>
              <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-bold text-white">{activeAgent.name}</h2>
                    <p className="text-xs text-slate-400">{activeAgent.instructions}</p>
                  </div>
                  {activeAgent.require_approval_for_mutations && (
                    <span className="text-[10px] px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                      <ShieldCheck className="h-3 w-3" /> Approval Gate On
                    </span>
                  )}
                </div>
                <textarea
                  rows={3}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Ask your agent to evaluate workspace leads, draft pitches using knowledge docs, or propose CRM actions..."
                  className="w-full rounded-xl border border-white/10 bg-black/40 p-3 text-xs text-white"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input type="checkbox" checked={proposeCrm} onChange={(e) => setProposeCrm(e.target.checked)} className="accent-purple-500" />
                    <span>Also propose CRM Qualified Deal (triggers Human Approval Gate)</span>
                  </label>
                  <button
                    type="button"
                    disabled={running}
                    onClick={async () => {
                      setRunning(true);
                      const res = await fetch(`/api/agents/${activeAgent.id}/run`, {
                        method: "POST",
                        headers: authHeaders(),
                        body: JSON.stringify({ prompt, propose_crm_action: proposeCrm }),
                      });
                      const d = await res.json();
                      setRunning(false);
                      if (!res.ok) return setMsg(d.detail || "Run failed");
                      setPrompt("");
                      setMsg(`Agent execution ${d.execution.status} (${d.execution.latency_ms}ms, ${d.execution.input_tokens + d.execution.output_tokens} tokens).`);
                      await loadAll();
                    }}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Play className="h-3.5 w-3.5" /> {running ? "Running Agent..." : "Run AI Agent"}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Knowledge Docs */}
                <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-2.5">
                  <h3 className="text-xs font-bold text-white flex items-center gap-1.5">
                    <FileText className="h-4 w-4 text-sky-400" /> Knowledge Base ({docs.length})
                  </h3>
                  <input value={docTitle} onChange={(e) => setDocTitle(e.target.value)} placeholder="Playbook / Doc Title" className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white" />
                  <textarea rows={3} value={docText} onChange={(e) => setDocText(e.target.value)} placeholder="Paste offer details, ICP criteria, FAQ, pricing notes..." className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white" />
                  <button
                    type="button"
                    onClick={async () => {
                      const r = await fetch(`/api/agents/${activeAgent.id}`, {
                        method: "POST",
                        headers: authHeaders(),
                        body: JSON.stringify({ action: "add_knowledge", title: docTitle, content_text: docText }),
                      });
                      if (r.ok) {
                        setDocTitle(""); setDocText("");
                        await loadDetails(activeAgent.id);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold"
                  >
                    Index Knowledge Document
                  </button>
                  <div className="space-y-1 max-h-28 overflow-y-auto text-[11px] text-slate-400">
                    {docs.map((d) => <div key={d.id} className="truncate">• {d.title}</div>)}
                  </div>
                </div>

                {/* Persistent Memory */}
                <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-2.5">
                  <h3 className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Brain className="h-4 w-4 text-emerald-400" /> Persistent Memory ({memory.length})
                  </h3>
                  <input value={memKey} onChange={(e) => setMemKey(e.target.value)} placeholder="Key (e.g. target_niche)" className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white" />
                  <input value={memVal} onChange={(e) => setMemVal(e.target.value)} placeholder="Value (e.g. Multi-location dental groups)" className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white" />
                  <button
                    type="button"
                    onClick={async () => {
                      const r = await fetch(`/api/agents/${activeAgent.id}`, {
                        method: "POST",
                        headers: authHeaders(),
                        body: JSON.stringify({ action: "set_memory", memory_key: memKey, memory_value: memVal }),
                      });
                      if (r.ok) {
                        setMemKey(""); setMemVal("");
                        await loadDetails(activeAgent.id);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                  >
                    Save Memory Entry
                  </button>
                  <div className="space-y-1 max-h-28 overflow-y-auto text-[11px] text-slate-300">
                    {memory.map((m) => <div key={m.id}><strong>{m.memory_key}:</strong> {m.memory_value}</div>)}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-8 text-center text-xs text-slate-400">
              Create or select an AI Agent on the left to inspect knowledge documents and run tasks.
            </div>
          )}

          {/* Executions & Approvals */}
          <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase text-slate-400">Recent Agent Runs & Approval Queue</h3>
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {executions.map((ex) => (
                <div key={ex.id} className="rounded-xl border border-white/10 bg-black/40 p-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-white">{ex.agent_name}</span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${ex.status === "FAILED" ? "bg-rose-500/20 text-rose-300" : ex.status === "PENDING_APPROVAL" ? "bg-amber-500/20 text-amber-300" : "bg-emerald-500/20 text-emerald-300"}`}>
                      {ex.status} • {ex.input_tokens + ex.output_tokens} tok • ${ex.estimated_cost_usd}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400">Prompt: {ex.prompt_text}</div>
                  <div className="text-[11px] text-slate-200 whitespace-pre-wrap bg-black/50 p-2 rounded-lg">{ex.response_text}</div>
                  {ex.status === "PENDING_APPROVAL" && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/agents/${ex.agent_id}`, {
                            method: "POST",
                            headers: authHeaders(),
                            body: JSON.stringify({ action: "review_approval", execution_id: ex.id, approve: true }),
                          });
                          await loadAll();
                        }}
                        className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="h-3 w-3" /> Approve CRM Deal Action
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/agents/${ex.agent_id}`, {
                            method: "POST",
                            headers: authHeaders(),
                            body: JSON.stringify({ action: "review_approval", execution_id: ex.id, approve: false }),
                          });
                          await loadAll();
                        }}
                        className="px-3 py-1 rounded-lg bg-rose-600/80 text-white text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        <XCircle className="h-3 w-3" /> Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {executions.length === 0 && <div className="text-xs text-slate-500">No agent runs recorded yet.</div>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
