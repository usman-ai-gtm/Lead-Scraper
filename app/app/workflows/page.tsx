"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import {
  Play, Save, Plus, Trash2, Lock, Sparkles, GitBranch, Code2, Globe,
  Zap, CheckCircle2, AlertTriangle, RotateCcw, Download, Upload, History,
  Settings2, ArrowRight, RefreshCw, Layers, ShieldAlert, X
} from "lucide-react";

interface WfNode {
  id: string;
  type: string;
  label: string;
  category: string;
  position: { x: number; y: number };
  config: Record<string, any>;
}

interface WfEdge {
  id: string;
  source: string;
  target: string;
  condition?: string;
}

export default function WorkflowsStudioPage() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [forbiddenDetail, setForbiddenDetail] = useState<string | null>(null);
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [executions, setExecutions] = useState<any[]>([]);
  const [nodeCatalog, setNodeCatalog] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [features, setFeatures] = useState<Record<string, boolean>>({});
  const [quotas, setQuotas] = useState<any>(null);

  // Active editor state
  const [activeId, setActiveId] = useState<string | null>(null);
  const [wfName, setWfName] = useState("New GTM Automation Flow");
  const [wfDesc, setWfDesc] = useState("");
  const [wfStatus, setWfStatus] = useState<"DRAFT" | "ACTIVE" | "PAUSED" | "DISABLED">("DRAFT");
  const wfActive = wfStatus === "ACTIVE";
  const [nodes, setNodes] = useState<WfNode[]>([]);
  const [edges, setEdges] = useState<WfEdge[]>([]);
  const [versions, setVersions] = useState<any[]>([]);
  const [webhookToken, setWebhookToken] = useState<string | null>(null);

  // Canvas interactions
  const canvasRef = useRef<HTMLDivElement>(null);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [nodeConfigDraft, setNodeConfigDraft] = useState<string>("{}");
  const [nodeConfigErr, setNodeConfigErr] = useState<string | null>(null);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [connectCondition, setConnectCondition] = useState<string>("default");
  const [zoom, setZoom] = useState<number>(1);

  // Run & feedback state
  const [inputMode, setInputMode] = useState<"keywords" | "json">("keywords");
  const [keywordsBatchText, setKeywordsBatchText] = useState("dental clinics in austin tx");
  const [testInputText, setTestInputText] = useState(
    JSON.stringify(
      {
        keywords: ["dental clinics in austin tx"],
        country_code: "us",
      },
      null,
      2
    )
  );
  const [runResult, setRunResult] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [showRunsDrawer, setShowRunsDrawer] = useState(false);

  const authHeaders = () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
    return {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  };

  const loadWorkspace = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/workflows", { headers: authHeaders(), cache: "no-store" });
      const data = await res.json();
      setNodeCatalog(Array.isArray(data.node_catalog) ? data.node_catalog : []);
      setTemplates(Array.isArray(data.templates) ? data.templates : []);

      if (res.status === 403 || res.status === 401) {
        setForbiddenDetail(data.detail || "Workflow Builder is not unlocked on your current plan.");
        setLoading(false);
        return;
      }

      setForbiddenDetail(null);
      setWorkflows(Array.isArray(data.workflows) ? data.workflows : []);
      setExecutions(Array.isArray(data.executions) ? data.executions : []);
      setFeatures(data.features || {});
      setQuotas(data.quotas || null);

      if (!activeId && Array.isArray(data.workflows) && data.workflows.length > 0) {
        await loadSingleWorkflow(data.workflows[0].id);
      } else if (!activeId && Array.isArray(data.templates) && data.templates.length > 0) {
        applyTemplate(data.templates[0]);
      }
    } catch (e: any) {
      setStatusMsg({ type: "err", text: e?.message || "Failed to load workflows" });
    } finally {
      setLoading(false);
    }
  };

  const loadSingleWorkflow = async (id: string) => {
    try {
      const res = await fetch(`/api/workflows/${id}`, { headers: authHeaders(), cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const wf = data.workflow;
      setActiveId(wf.id);
      setWfName(wf.name);
      setWfDesc(wf.description || "");
      const stUpper = String(wf.status || (wf.is_active ? "ACTIVE" : "DRAFT")).toUpperCase();
      setWfStatus(["DRAFT", "ACTIVE", "PAUSED", "DISABLED"].includes(stUpper) ? (stUpper as any) : "DRAFT");
      setNodes(Array.isArray(wf.nodes_json) ? wf.nodes_json : []);
      setEdges(Array.isArray(wf.edges_json) ? wf.edges_json : []);
      setVersions(Array.isArray(data.versions) ? data.versions : []);
      setWebhookToken(data.webhook?.token || null);
      setSelectedNodeId(null);
    } catch {}
  };

  useEffect(() => {
    void loadWorkspace();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyTemplate = (tpl: any) => {
    setActiveId(null);
    setWfName(tpl.name);
    setWfDesc(tpl.description || "");
    setWfStatus("DRAFT");
    setNodes(JSON.parse(JSON.stringify(tpl.nodes || [])));
    setEdges(JSON.parse(JSON.stringify(tpl.edges || [])));
    setVersions([]);
    setWebhookToken(null);
    setSelectedNodeId(null);
    setStatusMsg({ type: "ok", text: `Loaded template "${tpl.name}". Save to persist.` });
  };

  const isNodeEntitled = (meta: any) => {
    if (!meta) return false;
    if (user?.role === "SUPER_ADMIN" || (user as any)?.account_type === "MASTER_OWNER") return true;
    return Boolean(features[meta.requiredFeature]);
  };

  const handleSaveWorkflow = async (overrideStatus?: "DRAFT" | "ACTIVE" | "PAUSED" | "DISABLED") => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const effectiveStatus = overrideStatus || wfStatus;
      const payload = {
        name: wfName,
        description: wfDesc,
        status: effectiveStatus,
        is_active: effectiveStatus === "ACTIVE",
        trigger_type: nodes.find((n) => n.category === "TRIGGER")?.type?.toUpperCase() || "MANUAL",
        nodes,
        edges,
      };
      const res = await fetch(activeId ? `/api/workflows/${activeId}` : "/api/workflows", {
        method: activeId ? "PUT" : "POST",
        headers: authHeaders(),
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data.detail || "Failed to save workflow" });
        return null;
      }
      setActiveId(data.workflow.id);
      const savedStatus = String(data.workflow.status || (data.workflow.is_active ? "ACTIVE" : "DRAFT")).toUpperCase();
      setWfStatus(["DRAFT", "ACTIVE", "PAUSED", "DISABLED"].includes(savedStatus) ? (savedStatus as any) : "DRAFT");
      if (data.webhook_token) setWebhookToken(data.webhook_token);
      setStatusMsg({ type: "ok", text: `Saved workflow "${data.workflow.name}" (v${data.workflow.current_version}, ${savedStatus}).` });
      await loadWorkspace();
      await loadSingleWorkflow(data.workflow.id);
      return data.workflow.id as string;
    } catch (e: any) {
      setStatusMsg({ type: "err", text: e?.message || "Network error saving workflow" });
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleAddNode = (meta: any) => {
    if (!isNodeEntitled(meta)) {
      setStatusMsg({
        type: "err",
        text: `${meta.label} requires ${meta.minPlan}+ plan (${meta.requiredFeature}). Upgrade to unlock this node.`,
      });
      return;
    }
    const id = `n_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`;
    const newNode: WfNode = {
      id,
      type: meta.type,
      label: meta.label,
      category: meta.category,
      position: { x: 140 + (nodes.length % 4) * 210, y: 80 + Math.floor(nodes.length / 4) * 140 },
      config: JSON.parse(JSON.stringify(meta.defaultConfig || {})),
    };
    setNodes((prev) => [...prev, newNode]);
    setSelectedNodeId(id);
  };

  const handleMouseMoveCanvas = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!draggingNodeId || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = Math.max(10, Math.round((e.clientX - rect.left) / zoom - dragOffset.dx));
    const y = Math.max(10, Math.round((e.clientY - rect.top) / zoom - dragOffset.dy));
    setNodes((prev) => prev.map((n) => (n.id === draggingNodeId ? { ...n, position: { x, y } } : n)));
  };

  const handleExecuteWorkflow = async (resumeFromExecutionId?: string) => {
    setRunning(true);
    setStatusMsg(null);
    try {
      const wfId = await handleSaveWorkflow(wfStatus);
      if (!wfId) {
        setRunning(false);
        return;
      }
      let parsedInput: any = {};
      if (inputMode === "keywords") {
        const kws = keywordsBatchText
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (kws.length === 0) {
          setStatusMsg({ type: "err", text: "Enter at least one keyword (or switch to Raw JSON mode) before running." });
          setRunning(false);
          return;
        }
        parsedInput = { keywords: kws, country_code: "us" };
      } else {
        try {
          parsedInput = JSON.parse(testInputText || "{}");
        } catch {
          setStatusMsg({ type: "err", text: "Test JSON input is invalid JSON syntax." });
          setRunning(false);
          return;
        }
      }
      const res = await fetch(`/api/workflows/${wfId}/execute`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          input: parsedInput,
          force_test_run: false,
          ...(resumeFromExecutionId ? { resume_from_execution_id: resumeFromExecutionId } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data.detail || "Execution denied or failed" });
        return;
      }
      setRunResult(data);
      setShowRunsDrawer(true);
      setStatusMsg({
        type: data.status === "COMPLETED" ? "ok" : "err",
        text: `Execution ${data.status} in ${data.duration_ms}ms (${data.steps?.length || 0} nodes run).`,
      });
      await loadWorkspace();
    } catch (e: any) {
      setStatusMsg({ type: "err", text: e?.message || "Execution error" });
    } finally {
      setRunning(false);
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify({ name: wfName, description: wfDesc, nodes, edges }, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${wfName.replace(/[^a-z0-9]/gi, "_").toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt);
      if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
        setStatusMsg({ type: "err", text: "Invalid workflow JSON: missing required nodes or edges arrays." });
        return;
      }
      const CLIENT_NODE_ALIASES: Record<string, string> = {
        manual_trigger: "trigger_manual",
        webhook_trigger: "trigger_webhook",
        schedule_trigger: "trigger_schedule",
        keyword_upload_trigger: "trigger_keyword_upload",
        batch_completed_trigger: "trigger_batch_complete",
        if_else_branch: "logic_if_else",
        switch_router: "logic_switch",
        and_or_rule: "logic_and_or",
        and_or_rule_gate: "logic_and_or",
        filter_items: "logic_filter",
        sort_payload: "logic_sort",
        set_map_fields: "logic_set",
        set_fields: "logic_set",
        wait_delay: "logic_delay",
        stop_terminate: "logic_stop",
        loop_batch_iterator: "logic_loop",
        loop: "logic_loop",
        batch_iterator: "logic_loop",
        split_merge_data: "logic_split_merge",
        retry_error_guard: "logic_retry_error",
        discover_leads: "gtm_discover_leads",
        lead_discovery: "gtm_discover_leads",
        lead_search: "gtm_discover_leads",
        save_lead_to_db: "gtm_save_lead",
        create_update_crm_stage: "gtm_crm_stage",
        create_update_crm_deal: "gtm_crm_stage",
        email_draft: "gtm_ai_draft",
        ai_email_draft: "gtm_ai_draft",
        website_contact_enrichment: "gtm_enrich_contact",
        email_sequence: "gtm_campaign_enqueue",
        enqueue_email_sequence: "gtm_campaign_enqueue",
        http_api_request: "http_request",
        http_rest_api_request: "http_request",
        trigger_outgoing_webhook: "action_webhook_emit",
        negative_reviews_intelligence: "gtm_review_intelligence",
        invoke_ai_agent: "gtm_ai_agent",
        distribute_lead_to_team: "gtm_lead_distribute",
        distribute_lead_to_team_sender: "gtm_lead_distribute",
        sandbox_javascript: "code_js",
        sandboxed_javascript: "code_js",
        save_python_script: "code_python",
        safe_python_script: "code_python",
      };
      const normalizedNodes: WfNode[] = parsed.nodes.map((n: any, idx: number) => {
        const cleanRaw = String(n?.type || "").trim().toLowerCase().replace(/[\s/-]+/g, "_");
        const canonicalType = CLIENT_NODE_ALIASES[cleanRaw] || String(n?.type || cleanRaw);
        const catMeta = nodeCatalog.find((m) => m.type === canonicalType);
        return {
          id: String(n?.id || `node_${idx + 1}`),
          type: canonicalType,
          label: String(n?.label || catMeta?.label || canonicalType),
          category: String(n?.category || catMeta?.category || "LOGIC").toUpperCase(),
          position: n?.position || { x: 80 + idx * 240, y: 140 },
          config: typeof n?.config === "object" && n.config ? n.config : {},
        };
      });
      setActiveId(null);
      setWfName(String(parsed.name || "Imported Workflow"));
      setWfDesc(String(parsed.description || ""));
      setWfStatus("ACTIVE");
      setNodes(normalizedNodes);
      setEdges(parsed.edges);
      setStatusMsg({
        type: "ok",
        text: `Imported & normalized ${normalizedNodes.length} nodes & ${parsed.edges.length} edges. Click Save to validate entitlements & persist.`,
      });
    } catch {
      setStatusMsg({ type: "err", text: "Invalid JSON workflow file." });
    }
  };

  const needsLeadDiscoveryHelper =
    nodes.length > 0 &&
    !nodes.some((n) => n.type === "gtm_discover_leads") &&
    nodes.some((n) => ["gtm_enrich_contact", "logic_loop", "gtm_save_lead"].includes(n.type));

  const handleInsertLeadDiscovery = () => {
    const newId = `node_discover_${Date.now()}`;
    const meta = nodeCatalog.find((m) => m.type === "gtm_discover_leads");
    const newNode: WfNode = {
      id: newId,
      type: "gtm_discover_leads",
      label: meta?.label || "Discover Leads",
      category: "GTM",
      position: { x: 220, y: 80 },
      config: { keywords: keywordsBatchText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean), target_country: "United States", num_results_per_keyword: 5 },
    };
    const triggerNode = nodes.find((n) => n.type.startsWith("trigger_"));
    const nextNode = nodes.find((n) => n.type === "logic_loop" || n.type === "gtm_enrich_contact") || nodes[1];
    let updatedEdges = [...edges];
    if (triggerNode && nextNode) {
      updatedEdges = updatedEdges.filter((e) => !(e.source === triggerNode.id && e.target === nextNode.id));
      updatedEdges.push(
        { id: `e_ins1_${Date.now()}`, source: triggerNode.id, target: newId, condition: "default" },
        { id: `e_ins2_${Date.now()}`, source: newId, target: nextNode.id, condition: "default" }
      );
    }
    setNodes([newNode, ...nodes]);
    setEdges(updatedEdges);
    setSelectedNodeId(newId);
    setStatusMsg({ type: "ok", text: "Inserted Discover Leads node cleanly. Click Save to persist." });
  };

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) || null;

  useEffect(() => {
    if (selectedNode) {
      setNodeConfigDraft(JSON.stringify(selectedNode.config || {}, null, 2));
      setNodeConfigErr(null);
    }
  }, [selectedNodeId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) {
    return (
      <div className="p-8 text-slate-300 flex items-center gap-3">
        <RefreshCw className="h-5 w-5 animate-spin text-blue-400" />
        <span>Loading Visual Workflow Automation Engine...</span>
      </div>
    );
  }

  if (forbiddenDetail) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-8 text-center space-y-4">
          <Lock className="h-10 w-10 text-amber-400 mx-auto" />
          <h1 className="text-2xl font-bold text-white">Visual Workflow Automation Engine Locked</h1>
          <p className="text-sm text-slate-300 max-w-xl mx-auto">{forbiddenDetail}</p>
          <div className="pt-2">
            <Link
              href="/app/subscription"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs"
            >
              <Sparkles className="h-4 w-4" />
              <span>Upgrade to Starter / Professional / Business</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 lg:p-6 space-y-4 max-w-[1600px] mx-auto">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0d121f] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="h-9 w-9 rounded-xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center">
            <GitBranch className="h-5 w-5 text-indigo-400" />
          </div>
          <div>
            <input
              value={wfName}
              onChange={(e) => setWfName(e.target.value)}
              className="bg-transparent text-white font-bold text-base border-b border-transparent focus:border-blue-500 outline-none"
              placeholder="Workflow name..."
            />
            <div className="flex items-center gap-3 text-[11px] text-slate-400">
              <span>
                Active Workflows:{" "}
                <strong className="text-slate-200">
                  {quotas?.active_workflows?.used ?? 0} /{" "}
                  {quotas?.active_workflows?.limit < 0 ? "Unlimited" : quotas?.active_workflows?.limit ?? 0}
                </strong>
              </span>
              <span>•</span>
              <span>
                Monthly Executions Left:{" "}
                <strong className="text-emerald-400">
                  {quotas?.monthly_workflow_executions?.limit < 0
                    ? "Unlimited"
                    : quotas?.monthly_workflow_executions?.remaining ?? 0}
                </strong>
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={wfStatus}
            onChange={(e) => setWfStatus(e.target.value as any)}
            className={`px-3 py-1.5 rounded-xl border border-white/10 bg-[#070b14] text-xs font-bold outline-none ${
              wfStatus === "ACTIVE"
                ? "text-emerald-400"
                : wfStatus === "PAUSED"
                ? "text-amber-300"
                : wfStatus === "DISABLED"
                ? "text-rose-400"
                : "text-slate-300"
            }`}
          >
            <option value="DRAFT">Draft</option>
            <option value="ACTIVE">Active</option>
            <option value="PAUSED">Paused</option>
            <option value="DISABLED">Disabled</option>
          </select>

          <button
            type="button"
            onClick={() => void handleSaveWorkflow()}
            disabled={saving}
            className="px-3.5 py-2 rounded-xl border border-white/10 bg-white/[0.05] hover:bg-white/[0.1] text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Save className="h-3.5 w-3.5 text-blue-400" />
            <span>{saving ? "Saving..." : "Save"}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExecuteWorkflow()}
            disabled={running}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-glow-sm"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{running ? "Executing..." : "Test & Run"}</span>
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            className="p-2 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-slate-300"
            title="Export JSON"
          >
            <Download className="h-4 w-4" />
          </button>

          <label
            className="p-2 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-slate-300 cursor-pointer"
            title="Import JSON"
          >
            <Upload className="h-4 w-4" />
            <input type="file" accept=".json,application/json" onChange={handleImportJson} className="hidden" />
          </label>

          <button
            type="button"
            onClick={() => setShowRunsDrawer((v) => !v)}
            className="px-3 py-2 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-slate-300 text-xs inline-flex items-center gap-1.5"
          >
            <History className="h-3.5 w-3.5" />
            <span>Runs ({executions.length})</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex items-center justify-between ${
            statusMsg.type === "ok"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/30 bg-rose-500/10 text-rose-200"
          }`}
        >
          <div className="flex items-center gap-2">
            {statusMsg.type === "ok" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
            <span>{statusMsg.text}</span>
          </div>
          <button type="button" onClick={() => setStatusMsg(null)} className="text-slate-400 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {needsLeadDiscoveryHelper && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5 text-xs text-indigo-100 flex flex-wrap items-center justify-between gap-2">
          <span>
            Note: This workflow uses enrichment/loop nodes without an explicit <strong>Discover Leads</strong> node. Keyword triggers auto-discover when websites are omitted, or insert a dedicated Discover Leads step:
          </span>
          <button
            type="button"
            onClick={handleInsertLeadDiscovery}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold shrink-0"
          >
            + Insert Lead Discovery Node
          </button>
        </div>
      )}

      {/* Main Workspace Grid: Left Palette | Center Visual Canvas | Right Node Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* LEFT: Workflows, Templates & Node Library */}
        <div className="lg:col-span-3 space-y-4">
          {/* Saved Workflows & Templates */}
          <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Your Workflows</span>
              <button
                type="button"
                onClick={() => {
                  setActiveId(null);
                  setWfName("Untitled Automation");
                  setNodes([]);
                  setEdges([]);
                  setWebhookToken(null);
                }}
                className="text-[11px] text-blue-400 hover:underline flex items-center gap-1"
              >
                <Plus className="h-3 w-3" /> Blank
              </button>
            </div>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {workflows.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => void loadSingleWorkflow(w.id)}
                  className={`w-full text-left px-3 py-2 rounded-xl text-xs border transition ${
                    activeId === w.id
                      ? "bg-blue-600/20 border-blue-500/40 text-white"
                      : "bg-white/[0.02] border-white/5 text-slate-300 hover:bg-white/[0.05]"
                  }`}
                >
                  <div className="font-semibold truncate flex items-center justify-between">
                    <span>{w.name}</span>
                    {w.is_active && <span className="h-2 w-2 rounded-full bg-emerald-400" />}
                  </div>
                  <div className="text-[10px] text-slate-500">v{w.current_version} • {w.total_runs} runs</div>
                </button>
              ))}
              {workflows.length === 0 && <div className="text-xs text-slate-500 py-1">No saved workflows yet.</div>}
            </div>

            <div className="pt-2 border-t border-white/10">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Starter Templates</div>
              <div className="space-y-1">
                {templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg bg-white/[0.02] hover:bg-white/[0.06] text-[11px] text-slate-300 flex items-center justify-between"
                  >
                    <span className="truncate">{tpl.name}</span>
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 shrink-0 ml-1">
                      {tpl.min_plan}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Node Palette */}
          <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-3.5 space-y-2 max-h-[460px] overflow-y-auto">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Add Nodes (Click to Drop)
            </div>
            {nodeCatalog.map((meta) => {
              const unlocked = isNodeEntitled(meta);
              return (
                <button
                  key={meta.type}
                  type="button"
                  onClick={() => handleAddNode(meta)}
                  className={`w-full text-left p-2.5 rounded-xl border transition ${
                    unlocked
                      ? "border-white/10 bg-white/[0.02] hover:bg-blue-600/10 hover:border-blue-500/30"
                      : "border-white/5 bg-white/[0.01] opacity-65"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">{meta.label}</span>
                    {!unlocked ? (
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 inline-flex items-center gap-0.5">
                        <Lock className="h-2.5 w-2.5" /> {meta.minPlan}
                      </span>
                    ) : (
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                        {meta.category}
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-400 mt-0.5">{meta.description}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* CENTER: Visual Drag & Drop Node Canvas */}
        <div className="lg:col-span-6 space-y-3">
          <div className="flex items-center justify-between px-3 py-2 rounded-xl border border-white/10 bg-[#0d121f] text-[11px] text-slate-300">
            <div className="flex items-center gap-2">
              {connectFromId ? (
                <span className="text-emerald-300 font-semibold">
                  Click any target node to connect from {nodes.find((n) => n.id === connectFromId)?.label} ({connectCondition}) —{" "}
                  <button type="button" onClick={() => setConnectFromId(null)} className="underline text-rose-300">
                    Cancel
                  </button>
                </span>
              ) : (
                <span>Drag nodes cleanly • Use &quot;Connect →&quot; to wire branches</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.1).toFixed(2))))} className="px-2 py-0.5 rounded bg-white/5">-</button>
              <span>{Math.round(zoom * 100)}%</span>
              <button type="button" onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))} className="px-2 py-0.5 rounded bg-white/5">+</button>
            </div>
          </div>

          <div
            ref={canvasRef}
            onMouseMove={handleMouseMoveCanvas}
            onMouseUp={() => setDraggingNodeId(null)}
            onMouseLeave={() => setDraggingNodeId(null)}
            className="relative h-[540px] w-full overflow-auto rounded-2xl border border-white/10 bg-[#060911]"
            style={{
              backgroundImage: "radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px)",
              backgroundSize: "22px 22px",
            }}
          >
            <div
              className="relative min-w-[1150px] min-h-[650px] origin-top-left"
              style={{ transform: `scale(${zoom})` }}
            >
              {/* SVG Edges */}
              <svg className="absolute inset-0 w-full h-full pointer-events-none">
                {edges.map((edge) => {
                  const src = nodes.find((n) => n.id === edge.source);
                  const tgt = nodes.find((n) => n.id === edge.target);
                  if (!src || !tgt) return null;
                  const x1 = src.position.x + 210;
                  const y1 = src.position.y + 38;
                  const x2 = tgt.position.x;
                  const y2 = tgt.position.y + 38;
                  const cx = (x1 + x2) / 2;
                  const color =
                    edge.condition === "true" ? "#34d399" : edge.condition === "false" ? "#fb7185" : "#60a5fa";
                  return (
                    <g key={edge.id}>
                      <path
                        d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                        fill="none"
                        stroke={color}
                        strokeWidth={2.2}
                        strokeDasharray={edge.condition && edge.condition !== "default" ? "5 4" : undefined}
                      />
                      {edge.condition && edge.condition !== "default" && (
                        <text x={cx} y={(y1 + y2) / 2 - 6} fill={color} fontSize="10" textAnchor="middle">
                          {edge.condition.toUpperCase()}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>

              {/* Draggable Nodes */}
              {nodes.map((node) => {
                const isSelected = selectedNodeId === node.id;
                const badgeColor =
                  node.category === "TRIGGER"
                    ? "text-emerald-300 bg-emerald-500/15"
                    : node.category === "LOGIC"
                    ? "text-amber-300 bg-amber-500/15"
                    : node.category === "CODE"
                    ? "text-purple-300 bg-purple-500/15"
                    : "text-blue-300 bg-blue-500/15";

                return (
                  <div
                    key={node.id}
                    onMouseDown={(e) => {
                      if (connectFromId && connectFromId !== node.id) {
                        const newEdge: WfEdge = {
                          id: `e_${Date.now().toString(36)}`,
                          source: connectFromId,
                          target: node.id,
                          condition: connectCondition || "default",
                        };
                        setEdges((prev) => [...prev, newEdge]);
                        setConnectFromId(null);
                        return;
                      }
                      const rect = e.currentTarget.getBoundingClientRect();
                      setDraggingNodeId(node.id);
                      setDragOffset({ dx: (e.clientX - rect.left) / zoom, dy: (e.clientY - rect.top) / zoom });
                      setSelectedNodeId(node.id);
                    }}
                    style={{ left: node.position.x, top: node.position.y, width: 210 }}
                    className={`absolute select-none rounded-xl border p-3 cursor-grab active:cursor-grabbing shadow-lg transition ${
                      isSelected
                        ? "border-blue-400 bg-[#141c31] ring-2 ring-blue-500/40"
                        : "border-white/15 bg-[#0e1526] hover:border-white/30"
                    }`}
                  >
                    {(() => {
                      const stepMatch = (runResult?.steps || []).find((s: any) => s.node_id === node.id);
                      if (!stepMatch) return null;
                      return (
                        <div className={`mb-1.5 px-2 py-0.5 rounded text-[9px] font-bold flex items-center justify-between ${
                          stepMatch.status === "SUCCESS" ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300"
                        }`}>
                          <span>{stepMatch.status}</span>
                          <span>{stepMatch.duration_ms}ms</span>
                        </div>
                      );
                    })()}
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${badgeColor}`}>
                        {node.category}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setNodes((prev) => prev.filter((n) => n.id !== node.id));
                          setEdges((prev) => prev.filter((ed) => ed.source !== node.id && ed.target !== node.id));
                          if (selectedNodeId === node.id) setSelectedNodeId(null);
                        }}
                        className="text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="text-xs font-bold text-white truncate">{node.label}</div>
                    <div className="text-[10px] text-slate-500 truncate mb-2">{node.type}</div>
                    <div className="flex items-center justify-between pt-1.5 border-t border-white/10">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConnectCondition("default");
                          setConnectFromId(node.id);
                        }}
                        className="text-[10px] text-blue-400 hover:underline font-semibold"
                      >
                        Connect →
                      </button>
                      {node.type === "logic_if_else" && (
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConnectCondition("true");
                              setConnectFromId(node.id);
                            }}
                            className="text-[9px] text-emerald-400 hover:underline font-bold"
                          >
                            +True
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConnectCondition("false");
                              setConnectFromId(node.id);
                            }}
                            className="text-[9px] text-rose-400 hover:underline font-bold"
                          >
                            +False
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* RIGHT: Node Config, Test Payload, Webhook & Versions */}
        <div className="lg:col-span-3 space-y-4">
          <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-white">
              <Settings2 className="h-4 w-4 text-blue-400" />
              <span>{selectedNode ? `Configure: ${selectedNode.label}` : "Node Inspector"}</span>
            </div>

            {selectedNode ? (
              <div className="space-y-3">
                <div>
                  <label className="text-[10px] uppercase text-slate-400 font-bold">Label</label>
                  <input
                    value={selectedNode.label}
                    onChange={(e) =>
                      setNodes((prev) =>
                        prev.map((n) => (n.id === selectedNode.id ? { ...n, label: e.target.value } : n))
                      )
                    }
                    className="w-full mt-1 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] uppercase text-slate-400 font-bold">Node Config (JSON)</label>
                  <textarea
                    rows={7}
                    value={nodeConfigDraft}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setNodeConfigDraft(raw);
                      try {
                        const parsed = JSON.parse(raw);
                        setNodeConfigErr(null);
                        setNodes((prev) =>
                          prev.map((n) => (n.id === selectedNode.id ? { ...n, config: parsed } : n))
                        );
                      } catch {
                        setNodeConfigErr("Invalid JSON syntax — fix before saving");
                      }
                    }}
                    className="w-full mt-1 rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 text-[11px] font-mono text-emerald-300"
                  />
                  {nodeConfigErr && <div className="text-[10px] text-amber-300 mt-1">{nodeConfigErr}</div>}
                </div>
                {edges.filter((ed) => ed.source === selectedNode.id).length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] uppercase text-slate-400 font-bold">Outgoing Edges</div>
                    {edges
                      .filter((ed) => ed.source === selectedNode.id)
                      .map((ed) => (
                        <div key={ed.id} className="flex items-center justify-between text-[11px] bg-white/[0.03] px-2 py-1 rounded">
                          <span className="truncate">
                            → {nodes.find((n) => n.id === ed.target)?.label} ({ed.condition || "default"})
                          </span>
                          <button
                            type="button"
                            onClick={() => setEdges((prev) => prev.filter((x) => x.id !== ed.id))}
                            className="text-rose-400 ml-2"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">Click any node on the canvas to inspect and edit parameters.</p>
            )}
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase text-slate-400">Run Input Payload</div>
              <div className="flex rounded-lg border border-white/10 bg-black/40 p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setInputMode("keywords")}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${inputMode === "keywords" ? "bg-blue-600 text-white" : "text-slate-400"}`}
                >
                  Keywords / CSV
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode("json")}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${inputMode === "json" ? "bg-blue-600 text-white" : "text-slate-400"}`}
                >
                  Raw JSON
                </button>
              </div>
            </div>
            {inputMode === "keywords" ? (
              <div className="space-y-2">
                <textarea
                  rows={4}
                  value={keywordsBatchText}
                  onChange={(e) => setKeywordsBatchText(e.target.value)}
                  placeholder={"Enter search keywords (one per line):\ndental clinics in austin tx\nmarketing agencies in chicago"}
                  className="w-full rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 text-[11px] font-mono text-slate-200"
                />
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-[10px] text-slate-300 cursor-pointer">
                  <Upload className="h-3 w-3 text-blue-400" />
                  <span>Load CSV / TXT Keywords</span>
                  <input
                    type="file"
                    accept=".csv,.txt"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const txt = await f.text();
                      const lines = txt
                        .split(/\r?\n/)
                        .map((l) => l.split(",")[0].replace(/^"|"$/g, "").trim())
                        .filter((l) => l && l.toLowerCase() !== "keyword");
                      setKeywordsBatchText(lines.join("\n"));
                      setStatusMsg({ type: "ok", text: `Loaded ${lines.length} keyword(s) from ${f.name}` });
                    }}
                  />
                </label>
              </div>
            ) : (
              <textarea
                rows={5}
                value={testInputText}
                onChange={(e) => setTestInputText(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 text-[11px] font-mono text-slate-200"
              />
            )}
          </div>

          {webhookToken && (
            <div className="rounded-2xl border border-blue-500/20 bg-blue-500/5 p-3 space-y-1">
              <div className="text-[10px] font-bold uppercase text-blue-300">Webhook Trigger Endpoint</div>
              <code className="block text-[10px] text-slate-300 break-all">
                POST /api/webhooks/trigger/{webhookToken}
              </code>
            </div>
          )}

          {versions.length > 0 && (
            <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-3 space-y-2">
              <div className="text-[10px] font-bold uppercase text-slate-400">Version History & Rollback</div>
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {versions.map((v) => (
                  <div key={v.id} className="flex items-center justify-between text-[11px] bg-white/[0.02] px-2 py-1 rounded">
                    <span className="text-slate-300">v{v.version_number} • {v.change_summary}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!activeId) return;
                        const r = await fetch(`/api/workflows/${activeId}/versions`, {
                          method: "POST",
                          headers: authHeaders(),
                          body: JSON.stringify({ version_number: v.version_number }),
                        });
                        if (r.ok) await loadSingleWorkflow(activeId);
                      }}
                      className="text-blue-400 hover:underline text-[10px]"
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Execution Trace Inspector */}
      {showRunsDrawer && (
        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-white">Workflow Execution Telemetry & Step Inspector</h2>
            <button type="button" onClick={() => setShowRunsDrawer(false)} className="text-xs text-slate-400 hover:text-white">
              Close
            </button>
          </div>
          {runResult && (
            <div className="space-y-2 border-b border-white/10 pb-3">
              <div className="text-xs font-semibold text-emerald-300 flex items-center justify-between gap-2">
                <span>
                  Latest Run {runResult.execution_id} — {runResult.status} ({runResult.duration_ms}ms)
                </span>
                {runResult.status === "FAILED" && (
                  <button
                    type="button"
                    onClick={() => void handleExecuteWorkflow(runResult.execution_id)}
                    className="px-2.5 py-1 rounded bg-amber-600/30 border border-amber-500/40 text-amber-200 text-[11px] font-bold"
                  >
                    Retry from Checkpoint
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
                {(runResult.steps || []).map((st: any, i: number) => (
                  <div key={i} className="rounded-xl border border-white/10 bg-black/40 p-2.5 text-[11px] space-y-1">
                    <div className="flex items-center justify-between font-bold">
                      <span className="text-white truncate">{st.node_label}</span>
                      <span className={st.status === "SUCCESS" ? "text-emerald-400" : "text-rose-400"}>{st.status}</span>
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {st.node_type} • {st.duration_ms}ms{st.records_processed != null ? ` • ${st.records_processed} record(s)` : ""}
                    </div>
                    {(st.started_at || st.completed_at) && (
                      <div className="text-[9px] text-slate-500 font-mono">
                        {st.started_at ? `Start: ${new Date(st.started_at).toLocaleTimeString()}` : ""}
                        {st.completed_at ? ` -> Done: ${new Date(st.completed_at).toLocaleTimeString()}` : ""}
                      </div>
                    )}
                    {st.output?.counts && (
                      <div className="flex flex-wrap gap-1 text-[9px] font-mono">
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">proc:{st.output.counts.processed ?? 0}</span>
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">new:{st.output.counts.created ?? 0}</span>
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">saved:{st.output.counts.saved ?? 0}</span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">skip:{st.output.counts.skipped ?? 0}</span>
                        {(st.output.counts.failed ?? 0) > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">fail:{st.output.counts.failed}</span>
                        )}
                      </div>
                    )}
                    {st.error && <div className="text-[10px] text-rose-300">{st.error}</div>}
                    <details className="text-[10px] text-slate-400">
                      <summary className="cursor-pointer hover:text-slate-200">Input Payload</summary>
                      <pre className="text-[10px] text-slate-300 bg-black/60 p-1.5 rounded max-h-20 overflow-auto mt-1">
                        {JSON.stringify(st.input ?? {}, null, 2)}
                      </pre>
                    </details>
                    <pre className="text-[10px] text-slate-300 bg-black/60 p-1.5 rounded max-h-24 overflow-auto">
                      {JSON.stringify(st.output, null, 2)}
                    </pre>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="space-y-1 max-h-40 overflow-y-auto text-xs">
            {executions.map((ex) => (
              <div key={ex.id} className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-white/[0.02]">
                <span className="text-slate-200">{ex.workflow_name || ex.workflow_id} ({ex.trigger_source})</span>
                <span className="text-slate-400">{ex.status} • {ex.duration_ms}ms</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
