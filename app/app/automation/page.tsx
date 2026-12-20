"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import {
  RefreshCw, Play, Pause, Square, RotateCcw, Upload, CheckCircle2,
  AlertTriangle, Shield, Mail, FileText, Layers, Activity, Lock, Eye, Cpu
} from "lucide-react";

const ALL_STAGES = [
  { key: "KEYWORDS", label: "Keywords" },
  { key: "LEAD_DISCOVERY", label: "Lead Discovery" },
  { key: "CONTACT_ENRICHMENT", label: "Contact Enrichment" },
  { key: "WEBSITE_ANALYSIS", label: "Website Analysis" },
  { key: "REVIEW_INTELLIGENCE", label: "Review Intelligence" },
  { key: "AI_PERSONALIZATION", label: "AI Personalization" },
  { key: "CRM", label: "CRM Sync" },
  { key: "CAMPAIGN_QUEUE", label: "Campaign Queue" },
];

export default function AutomationControlCenterPage() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [entitlementBlocked, setEntitlementBlocked] = useState<string | null>(null);

  const [data, setData] = useState<any>({
    runs: [],
    jobs: [],
    events: [],
    workers: [],
    settings: null,
    drafts: [],
    email_evidences: [],
    campaigns: [],
    is_master_owner: false,
    features: {},
  });

  // Creation / Import State
  const [runName, setRunName] = useState("GTM Pipeline Run");
  const [manualKeywords, setManualKeywords] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileContent, setFileContent] = useState("");
  const [executionMode, setExecutionMode] = useState<"CLOUD" | "LOCAL_CHROME">("CLOUD");
  const [selectedStages, setSelectedStages] = useState<string[]>([
    "KEYWORDS",
    "LEAD_DISCOVERY",
    "CONTACT_ENRICHMENT",
    "WEBSITE_ANALYSIS",
    "AI_PERSONALIZATION",
    "CRM",
    "CAMPAIGN_QUEUE",
  ]);
  const [previewSummary, setPreviewSummary] = useState<any>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [jobFilter, setJobFilter] = useState<string>("ALL");
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoRunAbortRef] = useState<{ aborted: boolean }>({ aborted: false });

  // Edit Draft Modal State
  const [editingDraft, setEditingDraft] = useState<any>(null);
  const [editSubject, setEditSubject] = useState("");
  const [editBody, setEditBody] = useState("");

  const authHeaders = () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
    return {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  };

  const loadData = useCallback(async () => {
    try {
      const res = await fetch("/api/automation/runs", { headers: authHeaders(), cache: "no-store" });
      if (res.status === 403 || res.status === 402) {
        const j = await res.json().catch(() => ({}));
        setEntitlementBlocked(j?.detail || "Automation Control Center requires an active Starter plan or higher.");
        setLoading(false);
        return;
      }
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j?.detail || "Failed to load Automation Control Center.");
        setLoading(false);
        return;
      }
      const json = await res.json();
      setData(json);
      setEntitlementBlocked(null);
      if (!selectedRunId && Array.isArray(json.runs) && json.runs[0]?.id) {
        setSelectedRunId(json.runs[0].id);
      }
    } catch (e: any) {
      setError(e?.message || "Connection error loading Automation Control Center.");
    } finally {
      setLoading(false);
    }
  }, [selectedRunId]);

  useEffect(() => {
    void loadData();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-poll live queue status while active run is queued, waiting for worker, or processing
  useEffect(() => {
    const active = (data.runs || []).find((r: any) => r.id === selectedRunId) || data.runs?.[0];
    if (!active) return;
    const stUpper = String(active.status || "").toUpperCase();
    if (!["QUEUED", "PROCESSING", "WAITING_FOR_WORKER", "RETRYING"].includes(stUpper)) return;
    const pollMs = stUpper === "PROCESSING" ? 6000 : 10000;
    const t = setInterval(() => {
      if (typeof document !== "undefined" && !document.hidden && !autoRunning && !submitting) {
        void loadData();
      }
    }, pollMs);
    return () => clearInterval(t);
  }, [data.runs, selectedRunId, autoRunning, submitting, loadData]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      setFileContent(result);
    };
    if (file.name.toLowerCase().endsWith(".xlsx") || file.name.toLowerCase().endsWith(".xls")) {
      reader.readAsDataURL(file);
    } else {
      reader.readAsText(file);
    }
  };

  const handlePreviewOrCreate = async (action: "preview" | "create_and_start" | "quick_run") => {
    setError("");
    setNotice("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/automation/runs", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action,
          name: runName,
          manual_keywords: manualKeywords,
          file_name: fileName || undefined,
          file_content: fileContent || undefined,
          execution_mode: executionMode,
          target_stages: selectedStages,
          concurrency_limit: data.settings?.max_concurrency || 2,
          batch_size: data.settings?.default_batch_size || 10,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.detail || "Validation or entitlement check failed.");
        return;
      }
      if (action === "preview") {
        setPreviewSummary(json);
        setNotice(`Validated ${json.valid_count} unique keyword(s), ${json.duplicates_removed} duplicate(s) removed.`);
      } else {
        setPreviewSummary(null);
        const newRunId = json.run?.id || null;
        setSelectedRunId(newRunId);
        setNotice(`${action === "quick_run" ? "Quick Automation Run started" : "Created run"} "${json.run?.name}". ${json.local_chrome_notice || ""}`);
        await loadData();
        if (executionMode === "CLOUD" && newRunId && (action === "create_and_start" || action === "quick_run")) {
          void runCloudQueueLoop(newRunId);
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetrySingleJob = async (runId: string, jobId: string) => {
    setError("");
    setNotice("");
    const res = await fetch(`/api/automation/runs/${encodeURIComponent(runId)}`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ action: "retry_job", job_id: jobId }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json?.detail || "Failed to retry job.");
      return;
    }
    setNotice("Failed job re-queued for execution.");
    await loadData();
  };

  const handleRunControl = async (runId: string, action: string) => {
    setError("");
    setNotice("");
    if (action === "pause" || action === "cancel" || action === "stop") {
      autoRunAbortRef.aborted = true;
      setAutoRunning(false);
    }
    const res = await fetch(`/api/automation/runs/${encodeURIComponent(runId)}`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ action }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json?.detail || `Action "${action}" failed.`);
      return;
    }
    setNotice(`Run updated (${action}).`);
    await loadData();
    if (action === "resume" || action === "start" || action === "retry_failed") {
      const targetRun = json.run || (data.runs || []).find((r: any) => r.id === runId);
      if (targetRun?.execution_mode !== "LOCAL_CHROME") {
        void runCloudQueueLoop(runId);
      }
    }
  };

  const runCloudQueueLoop = async (targetRunId?: string | null) => {
    const runToStep = targetRunId || selectedRunId;
    if (autoRunning) return;
    autoRunAbortRef.aborted = false;
    setAutoRunning(true);
    setError("");
    let ticks = 0;
    let totalDone = 0;
    let totalFail = 0;
    try {
      while (!autoRunAbortRef.aborted && ticks < 120) {
        ticks++;
        const res = await fetch("/api/automation/worker/tick", {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ max_jobs: 3, run_id: runToStep || undefined }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(json?.detail || "Cloud batch runner failed.");
          break;
        }
        const claimed = Number(json.claimed_count || 0);
        totalDone += Number(json.completed_count || 0);
        totalFail += Number(json.failed_count || 0);
        await loadData();
        if (claimed === 0) break;
        const failedMsgs = (json.jobs || []).filter((j: any) => j.status === "FAILED" && j.error).map((j: any) => j.error);
        if (failedMsgs.length > 0 && totalDone === 0) {
          setError(`Job reported error: ${failedMsgs[0]}`);
        }
        await new Promise((r) => setTimeout(r, 600));
      }
      setNotice(
        `Cloud queue runner finished (${totalDone} completed, ${totalFail} failed${autoRunAbortRef.aborted ? ", stopped by user" : ""}).`
      );
    } finally {
      setAutoRunning(false);
    }
  };

  const handleWorkerTick = async (explicitRunId?: string | null) => {
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      const targetRunId = explicitRunId ?? selectedRunId;
      const res = await fetch("/api/automation/worker/tick", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ max_jobs: 3, run_id: targetRunId || undefined }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.detail || "Batch execution tick failed.");
        return;
      }
      const firstErr = (json.jobs || []).find((j: any) => j.error)?.error;
      setNotice(`Processed ${json.claimed_count || 0} job(s): ${json.completed_count || 0} completed, ${json.retrying_count || 0} retrying, ${json.failed_count || 0} failed.${firstErr ? ` Error: ${firstErr}` : ""}`);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  };

  const handleDraftAction = async (action: "approve_draft" | "edit_draft" | "reject_draft", draftId: string) => {
    const res = await fetch("/api/automation/approvals", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        action,
        draft_id: draftId,
        ...(action === "edit_draft" ? { subject: editSubject, plain_text_body: editBody } : {}),
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json?.detail || "Draft approval failed.");
      return;
    }
    setEditingDraft(null);
    setNotice(`Draft ${action.replace("_", " ")} succeeded.`);
    await loadData();
  };

  const handleApproveCampaign = async (campaignId: number) => {
    const res = await fetch("/api/automation/approvals", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ action: "approve_campaign", campaign_id: campaignId }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json?.detail || "Campaign approval failed.");
      return;
    }
    setNotice(`Campaign #${campaignId} approved for outbound pacing.`);
    await loadData();
  };

  const handleToggleRoleEmailPolicy = async (nextAllow: boolean) => {
    const res = await fetch("/api/automation/approvals", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        action: "update_settings",
        allow_role_based_emails: nextAllow,
        max_concurrency: data.settings?.max_concurrency || 2,
        default_batch_size: data.settings?.default_batch_size || 10,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json?.detail || "Settings update blocked.");
      return;
    }
    setNotice(`Role-based email policy updated (${nextAllow ? "Enabled by Master Owner" : "Strictly Excluded"}).`);
    await loadData();
  };

  const handleExportRun = async (runId: string, format: "csv" | "xlsx" | "pdf") => {
    setError("");
    setNotice("");
    try {
      const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
      const res = await fetch(`/api/automation/runs/${encodeURIComponent(runId)}/export?format=${format}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j?.detail || `Failed to export automation results (${format.toUpperCase()}).`);
        return;
      }
      const blob = await res.blob();
      const disp = res.headers.get("content-disposition") || "";
      const m = disp.match(/filename="([^"]+)"/);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = m?.[1] || `automation_run_${runId}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice(`Exported automation run (${format.toUpperCase()}) cleanly.`);
    } catch (e: any) {
      setError(e?.message || "Export failed.");
    }
  };

  if (loading) {
    return (
      <div className="p-8 text-slate-300 flex items-center gap-2">
        <RefreshCw className="h-5 w-5 animate-spin text-blue-400" />
        <span>Loading Automation Control Center...</span>
      </div>
    );
  }

  if (entitlementBlocked) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6 space-y-3">
          <div className="flex items-center gap-2 text-amber-300 font-bold text-base">
            <Lock className="h-5 w-5" /> Plan Entitlement Required
          </div>
          <p className="text-xs text-slate-200">{entitlementBlocked}</p>
          <Link href="/app/subscription" className="inline-flex px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold">
            View Plans &amp; Upgrade
          </Link>
        </div>
      </div>
    );
  }

  const activeRun = (data.runs || []).find((r: any) => r.id === selectedRunId) || data.runs?.[0] || null;
  const visibleJobs = (data.jobs || []).filter((j: any) => {
    if (activeRun && j.run_id !== activeRun.id) return false;
    if (jobFilter !== "ALL" && j.status !== jobFilter) return false;
    return true;
  });
  const eligibleEmailCount = (data.email_evidences || []).filter((e: any) => e.sending_eligible).length;
  const notEligibleCount = (data.email_evidences || []).filter((e: any) => !e.sending_eligible).length;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <Cpu className="h-6 w-6 text-blue-400" /> Automation Control Center
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Upload keywords once, run durable background jobs with checkpoint recovery, strictly verify emails, and approve outbound copy before sending.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {autoRunning ? (
            <button
              type="button"
              onClick={() => {
                autoRunAbortRef.aborted = true;
                setAutoRunning(false);
              }}
              className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Pause className="h-3.5 w-3.5" /> Stop Auto-Runner
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void runCloudQueueLoop(selectedRunId)}
              disabled={submitting}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" /> Run Full Cloud Queue
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleWorkerTick()}
            disabled={submitting || autoRunning}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" /> Step 1 Batch
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            className="px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${autoRunning ? "animate-spin text-blue-400" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{notice}</span>
        </div>
      )}

      {/* Honest Runtime Boundary Banner */}
      <div className="rounded-2xl border border-blue-500/20 bg-blue-500/[0.06] p-4 text-xs text-slate-300 grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <span className="font-bold text-blue-300">Cloud Queue Execution:</span>{" "}
          {(data.workers || []).some((w: any) => w.worker_kind === "CLOUD_WORKER" && w.last_heartbeat_at && Date.now() - new Date(w.last_heartbeat_at).getTime() < 120000)
            ? "Dedicated background worker is ONLINE and claiming queued runs continuously."
            : autoRunning
            ? "Browser Live Auto-Runner is actively stepping your queued jobs until completion or pause."
            : "No always-on external cloud daemon is connected right now — click Queue Automation Run or Run Full Cloud Queue to process batches automatically while this session runs."}
        </div>
        <div>
          <span className="font-bold text-amber-300">Local Chrome Agent Boundary:</span> Interactive Google Maps browser capture runs ONLY when your Windows PC, Chrome, and local agent are powered on and connected.
        </div>
      </div>

      {/* SECTION 1 & 2: Keyword Upload + Automation Workflow Builder */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Upload className="h-4 w-4 text-blue-400" /> 1. Keyword Upload (CSV, XLSX, TXT or Manual)
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={runName}
              onChange={(e) => setRunName(e.target.value)}
              placeholder="Pipeline Run Name"
              className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
            />
            <label className="rounded-xl border border-dashed border-white/20 bg-black/30 px-3 py-2 text-xs text-slate-300 cursor-pointer flex items-center justify-between">
              <span className="truncate">{fileName || "Choose CSV / XLSX / TXT file"}</span>
              <input type="file" accept=".csv,.xlsx,.xls,.txt" onChange={handleFileUpload} className="hidden" />
            </label>
          </div>
          <textarea
            rows={4}
            value={manualKeywords}
            onChange={(e) => setManualKeywords(e.target.value)}
            placeholder={"Enter keywords (one per line), e.g.\nDental clinics in Chicago\nRoofing contractors in Austin TX"}
            className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
          />

          {/* Section 2: Stage Selection */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">2. Connected Workflow Stages</div>
            <div className="flex flex-wrap gap-2">
              {ALL_STAGES.map((st) => {
                const active = selectedStages.includes(st.key);
                return (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() =>
                      setSelectedStages((prev) =>
                        prev.includes(st.key) ? prev.filter((k) => k !== st.key) : [...prev, st.key]
                      )
                    }
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                      active
                        ? "bg-blue-600/20 border-blue-500/40 text-blue-200"
                        : "bg-black/30 border-white/10 text-slate-500"
                    }`}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            {data.is_master_owner && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-400">Mode:</span>
                <select
                  value={executionMode}
                  onChange={(e) => setExecutionMode(e.target.value as any)}
                  className="rounded-lg border border-white/10 bg-black/50 px-2.5 py-1 text-xs text-white"
                >
                  <option value="CLOUD">Cloud Pipeline Worker</option>
                  <option value="LOCAL_CHROME">Local Chrome Maps Capture (PC Online Required)</option>
                </select>
              </div>
            )}
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handlePreviewOrCreate("preview")}
                className="px-3.5 py-2 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-semibold text-slate-200 cursor-pointer"
              >
                Validate Keywords
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handlePreviewOrCreate("quick_run")}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Quick Automation Run
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handlePreviewOrCreate("create_and_start")}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Queue &amp; Auto-Run Pipeline
              </button>
            </div>
          </div>

          {previewSummary && (
            <div className="rounded-xl border border-white/10 bg-black/40 p-3 text-xs space-y-1">
              <div className="font-bold text-slate-200">
                Validation Preview: {previewSummary.valid_count} valid | {previewSummary.duplicates_removed} duplicates removed | {previewSummary.invalid_count} invalid
              </div>
              {Array.isArray(previewSummary.invalid_rows) && previewSummary.invalid_rows.length > 0 && (
                <div className="text-rose-300 text-[11px]">
                  Invalid rows: {previewSummary.invalid_rows.slice(0, 5).map((r: any) => `Row ${r.rowNumber}: ${r.reason}`).join("; ")}
                </div>
              )}
            </div>
          )}
        </div>

        {/* SECTION 10: Worker Health & Policy Controls */}
        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" /> 10. Worker Health &amp; Safety Policy
          </h2>
          <div className="space-y-2 max-h-40 overflow-y-auto text-xs">
            {(data.workers || []).length === 0 ? (
              <div className="text-slate-500">No cloud or local workers reported heartbeats yet. Click &quot;Process Next Cloud Batch&quot; or start <code>workers/automation-worker.mjs</code>.</div>
            ) : (
              data.workers.map((w: any) => (
                <div key={w.worker_id} className="rounded-lg border border-white/10 bg-black/30 p-2.5 flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-white truncate max-w-[170px]">{w.worker_id}</div>
                    <div className="text-[10px] text-slate-400">{w.worker_kind} • Done: {w.processed_count}</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${w.status === "OFFLINE" ? "bg-slate-700 text-slate-300" : "bg-emerald-500/20 text-emerald-300"}`}>
                    {w.status}
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="pt-3 border-t border-white/10 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-300">Strict Role-Email Mode (block info@/sales@)</span>
              <span className="font-bold text-emerald-300">
                {data.settings?.allow_role_based_emails ? "Owner Allowed" : "Strictly Blocked"}
              </span>
            </div>
            {data.is_master_owner && (
              <button
                type="button"
                onClick={() => void handleToggleRoleEmailPolicy(!data.settings?.allow_role_based_emails)}
                className="w-full py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-200 text-[11px] font-bold cursor-pointer"
              >
                {data.settings?.allow_role_based_emails ? "Enforce Strict Role-Email Exclusion" : "Enable Role-Based Emails (Owner Policy)"}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* SECTION 4 & 12: Live Progress & Automation History */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Layers className="h-4 w-4 text-purple-400" /> 4 &amp; 12. Live Run Progress &amp; Automation History
          </h2>
          {activeRun && (
            <div className="flex flex-wrap items-center gap-2">
              {activeRun.execution_mode !== "LOCAL_CHROME" && (
                <button type="button" disabled={submitting} onClick={() => void handleWorkerTick(activeRun.id)} className="px-2.5 py-1 rounded-lg bg-emerald-600/25 border border-emerald-500/40 text-emerald-200 text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50">
                  <Play className="h-3 w-3" /> Process Next Cloud Batch
                </button>
              )}
              <button type="button" onClick={() => void handleRunControl(activeRun.id, "pause")} className="px-2.5 py-1 rounded-lg bg-amber-600/20 border border-amber-500/30 text-amber-200 text-xs font-semibold flex items-center gap-1 cursor-pointer">
                <Pause className="h-3 w-3" /> Pause
              </button>
              <button type="button" onClick={() => void handleRunControl(activeRun.id, "resume")} className="px-2.5 py-1 rounded-lg bg-emerald-600/20 border border-emerald-500/30 text-emerald-200 text-xs font-semibold flex items-center gap-1 cursor-pointer">
                <Play className="h-3 w-3" /> Resume
              </button>
              <button type="button" onClick={() => void handleRunControl(activeRun.id, "retry_failed")} className="px-2.5 py-1 rounded-lg bg-blue-600/20 border border-blue-500/30 text-blue-200 text-xs font-semibold flex items-center gap-1 cursor-pointer">
                <RotateCcw className="h-3 w-3" /> Retry Failed
              </button>
              <button type="button" onClick={() => void handleRunControl(activeRun.id, "cancel")} className="px-2.5 py-1 rounded-lg bg-rose-600/20 border border-rose-500/30 text-rose-200 text-xs font-semibold flex items-center gap-1 cursor-pointer">
                <Square className="h-3 w-3" /> Stop
              </button>
              <button type="button" onClick={() => void handleExportRun(activeRun.id, "csv")} className="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/15 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer">
                <FileText className="h-3 w-3 text-emerald-300" /> CSV
              </button>
              <button type="button" onClick={() => void handleExportRun(activeRun.id, "xlsx")} className="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/15 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer">
                <FileText className="h-3 w-3 text-blue-300" /> XLSX
              </button>
              <button type="button" onClick={() => void handleExportRun(activeRun.id, "pdf")} className="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/15 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer">
                <FileText className="h-3 w-3 text-rose-300" /> PDF
              </button>
            </div>
          )}
        </div>

        {activeRun?.status === "WAITING_FOR_WORKER" && activeRun?.waiting_reason && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-center justify-between gap-3">
            <span>
              <strong>WAITING FOR WORKER:</strong> {activeRun.waiting_reason}
            </span>
            {activeRun.execution_mode !== "LOCAL_CHROME" && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleWorkerTick(activeRun.id)}
                className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold shrink-0 cursor-pointer"
              >
                Process Next Cloud Batch
              </button>
            )}
          </div>
        )}

        {(data.runs || []).length === 0 ? (
          <div className="text-xs text-slate-500">No automation runs created yet.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {data.runs.slice(0, 6).map((r: any) => (
              <div
                key={r.id}
                onClick={() => setSelectedRunId(r.id)}
                className={`rounded-xl border p-3.5 text-xs cursor-pointer transition-all ${
                  activeRun?.id === r.id ? "border-blue-500/50 bg-blue-500/10" : "border-white/10 bg-black/30 hover:border-white/25"
                }`}
              >
                <div className="flex items-center justify-between font-bold text-white">
                  <span className="truncate">{r.name}</span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-white/10">{r.status}</span>
                </div>
                <div className="mt-2 grid grid-cols-4 gap-1 text-[10px] text-slate-300">
                  <div>Queued: {r.queued_jobs}</div>
                  <div>Active: {r.processing_jobs}</div>
                  <div className="text-emerald-300">Done: {r.completed_jobs}</div>
                  <div className="text-rose-300">Fail: {r.failed_jobs}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* SECTION 3: Job Queue Table */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-white">3. Persistent Job Queue ({visibleJobs.length})</h2>
          <div className="flex flex-wrap gap-1.5">
            {["ALL", "QUEUED", "PROCESSING", "RETRYING", "COMPLETED", "FAILED", "PAUSED", "CANCELLED"].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setJobFilter(st)}
                className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${
                  jobFilter === st ? "bg-blue-600 text-white" : "bg-black/40 text-slate-400 border border-white/10"
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto max-h-64">
          <table className="w-full text-left text-xs">
            <thead className="text-[10px] uppercase text-slate-400 border-b border-white/10">
              <tr>
                <th className="py-2 pr-3">Stage / Type</th>
                <th className="py-2 pr-3">Target</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Retries</th>
                <th className="py-2">Result / Error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {visibleJobs.slice(0, 40).map((j: any) => (
                <tr key={j.id}>
                  <td className="py-2 pr-3 font-mono text-[11px] text-slate-200">{j.job_type}</td>
                  <td className="py-2 pr-3 text-slate-300">{j.keyword || (j.lead_id ? `Lead #${j.lead_id}` : "-")}</td>
                  <td className="py-2 pr-3">
                    <span className="px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold">
                      {j.status === "QUEUED" && j.requires_local_chrome ? "WAITING_FOR_WORKER" : j.status}
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-slate-400">{j.retry_count}/{j.max_retries}</td>
                  <td className="py-2 text-[11px] text-slate-400 max-w-md">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">{j.error_message || (j.result_json ? JSON.stringify(j.result_json) : "-")}</span>
                      {(j.status === "FAILED" || j.status === "CANCELLED") && activeRun && (
                        <button
                          type="button"
                          onClick={() => void handleRetrySingleJob(activeRun.id, j.id)}
                          className="px-2 py-0.5 rounded bg-blue-600/25 border border-blue-500/40 text-blue-200 text-[10px] font-bold shrink-0 cursor-pointer"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECTION 5, 6 & 8: Lead / Enrichment / Email Verification Evidence */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Shield className="h-4 w-4 text-emerald-400" /> 5, 6 &amp; 8. Strict Email Extraction &amp; 10-State Verification Evidence
          </h2>
          <div className="text-xs text-slate-300">
            Eligible: <strong className="text-emerald-300">{eligibleEmailCount}</strong> | Excluded / EMAIL_NOT_ELIGIBLE: <strong className="text-amber-300">{notEligibleCount}</strong>
          </div>
        </div>
        <div className="overflow-x-auto max-h-64">
          <table className="w-full text-left text-xs">
            <thead className="text-[10px] uppercase text-slate-400 border-b border-white/10">
              <tr>
                <th className="py-2 pr-3">Business</th>
                <th className="py-2 pr-3">Published Email</th>
                <th className="py-2 pr-3">10-State Status</th>
                <th className="py-2 pr-3">Eligibility</th>
                <th className="py-2">Source Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {(data.email_evidences || []).slice(0, 30).map((ev: any) => (
                <tr key={ev.id}>
                  <td className="py-2 pr-3 text-white font-semibold">{ev.business_name || "-"}</td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-slate-200">{ev.email || "NULL (Not Found)"}</td>
                  <td className="py-2 pr-3">
                    <span className="px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold">{ev.verification_status}</span>
                  </td>
                  <td className="py-2 pr-3">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${ev.sending_eligible ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300"}`}>
                      {ev.eligibility_status}
                    </span>
                  </td>
                  <td className="py-2 text-[11px] text-slate-400 max-w-md truncate">
                    {ev.source_page_type} {ev.source_url ? `• ${ev.source_url}` : ""} — {ev.eligibility_reason}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECTION 7 & 9: Personalization Preview + Campaign Approval */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <FileText className="h-4 w-4 text-amber-400" /> 7. 3-Layer Personalization &amp; Evidence Preview
          </h2>
          <div className="space-y-3 max-h-96 overflow-y-auto">
            {(data.drafts || []).slice(0, 15).map((d: any) => (
              <div key={d.id} className="rounded-xl border border-white/10 bg-black/35 p-3.5 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-white">{d.business_name}</span>
                    <span className="ml-2 text-[10px] text-slate-400">Step {d.step_number} (Day {d.step_day} • {d.word_count} words • FK Grade {d.flesch_kincaid_grade ?? "-"})</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    d.generation_status === "GENERATION_NEEDS_EVIDENCE" ? "bg-rose-500/20 text-rose-300" : "bg-blue-500/20 text-blue-300"
                  }`}>
                    {d.approval_status === "APPROVED" || d.approval_status === "EDITED_AND_APPROVED" ? d.approval_status : d.generation_status}
                  </span>
                </div>
                {d.subject && <div className="font-mono text-[11px] text-emerald-300">Subject: {d.subject}</div>}
                {d.plain_text_body && <pre className="whitespace-pre-wrap font-sans text-slate-200 text-xs bg-black/30 p-2.5 rounded-lg">{d.plain_text_body}</pre>}
                {d.layer1_observation && (
                  <div className="text-[10px] text-slate-400">
                    Internal Evidence: Obs=&quot;{d.layer1_observation}&quot; | Problem=&quot;{d.layer2_problem_interpretation}&quot;
                  </div>
                )}
                <div className="flex items-center gap-2 pt-1">
                  {d.generation_status !== "GENERATION_NEEDS_EVIDENCE" && (
                    <button type="button" onClick={() => void handleDraftAction("approve_draft", d.id)} className="px-2.5 py-1 rounded bg-emerald-600/25 text-emerald-200 text-[11px] font-bold cursor-pointer">
                      Approve Draft
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDraft(d);
                      setEditSubject(d.subject || "");
                      setEditBody(d.plain_text_body || "");
                    }}
                    className="px-2.5 py-1 rounded bg-white/10 text-slate-200 text-[11px] font-semibold cursor-pointer flex items-center gap-1"
                  >
                    <Eye className="h-3 w-3" /> Edit
                  </button>
                  <button type="button" onClick={() => void handleDraftAction("reject_draft", d.id)} className="px-2.5 py-1 rounded bg-rose-600/20 text-rose-200 text-[11px] cursor-pointer">
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Mail className="h-4 w-4 text-blue-400" /> 9. Campaign Approval Gate &amp; 11. Error Logs
          </h2>
          <div className="space-y-2.5 max-h-48 overflow-y-auto text-xs">
            {(data.campaigns || []).map((c: any) => (
              <div key={c.id} className="rounded-xl border border-white/10 bg-black/35 p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-white">{c.name}</div>
                  <div className="text-[11px] text-slate-400">
                    Status: {c.status} • Approval: <strong className="text-amber-300">{c.approval_status || "PENDING_APPROVAL"}</strong> • Recipients: {c.total_recipients || 0}
                  </div>
                </div>
                {c.approval_status !== "APPROVED" ? (
                  <button type="button" onClick={() => void handleApproveCampaign(c.id)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold cursor-pointer">
                    Approve Campaign
                  </button>
                ) : (
                  <Link href="/app/outreach" className="px-3 py-1.5 rounded-lg bg-blue-600/30 border border-blue-500/40 text-blue-200 text-[11px] font-bold">
                    Open Cold Email
                  </Link>
                )}
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-white/10">
            <div className="text-xs font-bold text-slate-300 mb-2">11. Recent Audit &amp; Error Events</div>
            <div className="space-y-1.5 max-h-44 overflow-y-auto text-[11px]">
              {(data.events || []).slice(0, 25).map((ev: any) => (
                <div key={ev.id} className="rounded bg-black/30 px-2.5 py-1.5 text-slate-300">
                  <span className="font-mono text-blue-300">[{ev.event_type}]</span> {ev.message}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Inline Draft Edit Modal */}
      {editingDraft && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl border border-white/15 bg-[#0d121f] p-5 space-y-4">
            <div className="text-sm font-bold text-white">Edit Personalized Plain-Text Email ({editingDraft.business_name})</div>
            <input
              type="text"
              value={editSubject}
              onChange={(e) => setEditSubject(e.target.value)}
              placeholder="2-4 word lowercase subject"
              className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
            />
            <textarea
              rows={7}
              value={editBody}
              onChange={(e) => setEditBody(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingDraft(null)} className="px-3 py-2 rounded-lg bg-white/10 text-xs text-slate-200 cursor-pointer">
                Cancel
              </button>
              <button type="button" onClick={() => void handleDraftAction("edit_draft", editingDraft.id)} className="px-4 py-2 rounded-lg bg-emerald-600 text-xs font-bold text-white cursor-pointer">
                Save &amp; Approve
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
