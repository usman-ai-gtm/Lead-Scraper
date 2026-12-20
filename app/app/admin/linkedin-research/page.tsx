"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import {
  Search, Download, Upload, Play, Pause, Square, RotateCcw,
  Trash2, CheckCircle2, AlertCircle, Lock, RefreshCw, ExternalLink,
  Plus, ArrowRight, FileSpreadsheet, Users, Layers, Terminal, Database
} from "lucide-react";

function statusBadgeClass(st: string) {
  const s = String(st || "").toUpperCase();
  if (s === "COMPLETED" || s === "SAVED" || s === "CONNECTED" || s === "SUCCESS") {
    return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
  }
  if (s === "RUNNING" || s === "PROCESSING" || s === "QUEUED") {
    return "bg-blue-500/20 text-blue-300 border-blue-500/40";
  }
  if (s === "PAUSED" || s === "COMPLETED_WITH_ERRORS" || s === "WARN") {
    return "bg-amber-500/20 text-amber-300 border-amber-500/40";
  }
  if (s === "FAILED" || s === "ERROR" || s === "STOPPED" || s === "QUOTA_EXHAUSTED") {
    return "bg-rose-500/20 text-rose-300 border-rose-500/40";
  }
  return "bg-slate-800 text-slate-300 border-white/10";
}

export default function LinkedInResearchStudioPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [complianceNotice, setComplianceNotice] = useState("");

  const [sessions, setSessions] = useState<any[]>([]);
  const [activeSession, setActiveSession] = useState<any>(null);
  const [keywords, setKeywords] = useState<any[]>([]);
  const [profileUrls, setProfileUrls] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [providers, setProviders] = useState<any[]>([]);
  const [workers, setWorkers] = useState<any[]>([]);

  const [viewTab, setViewTab] = useState<"queue" | "profiles" | "logs">("queue");
  const [sessionName, setSessionName] = useState("");
  const [preferredProvider, setPreferredProvider] = useState("AUTO");
  const [includeVariations, setIncludeVariations] = useState(true);
  const [defaultMaxResults, setDefaultMaxResults] = useState(15);
  const [manualKeywords, setManualKeywords] = useState(
    "Dentist New York\nMarketing Agency Owner London\nSaaS Founder California"
  );
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [previewSummary, setPreviewSummary] = useState<any>(null);

  // Import existing profile URLs
  const [showImportProfiles, setShowImportProfiles] = useState(false);
  const [pastedProfileUrls, setPastedProfileUrls] = useState("");
  const [addMoreKeywordsText, setAddMoreKeywordsText] = useState("");

  const [autoRunning, setAutoRunning] = useState(false);
  const autoStopRef = useRef(false);
  const hasLoadedRef = useRef(false);
  const inFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  const selectedSessionRef = useRef<string | null>(null);

  const isTrueMasterOwner =
    user?.role === "SUPER_ADMIN" ||
    (user as any)?.account_type === "MASTER_OWNER" ||
    String((user as any)?.plan || "").toUpperCase() === "OWNER_LIFETIME";

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const authHeaders = (json = true): Record<string, string> => ({
    ...(json ? { "Content-Type": "application/json" } : {}),
    Authorization: `Bearer ${getToken()}`,
  });

  const loadStudio = async (sid?: string | null, silent = false) => {
    if (inFlightRef.current && silent) return;
    inFlightRef.current = true;
    if (!silent && !hasLoadedRef.current) {
      setLoading(true);
    } else if (!silent) {
      setRefreshing(true);
    }
    try {
      const targetId = sid !== undefined ? sid : selectedSessionRef.current;
      const qs = targetId ? `?session_id=${encodeURIComponent(targetId)}` : "";
      const res = await fetch(`/api/admin/linkedin-research/sessions${qs}`, {
        headers: authHeaders(false),
        cache: "no-store",
      });
      if (!isMountedRef.current) return;
      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!silent || !activeSession) {
          setErrorMsg(data.detail || `Failed to load LinkedIn Research Studio (HTTP ${res.status})`);
        }
        return;
      }
      setErrorMsg("");
      setForbidden(false);
      setComplianceNotice(data.compliance_notice || "");
      setSessions(Array.isArray(data.sessions) ? data.sessions : []);
      setActiveSession(data.active_session || null);
      if (data.active_session?.id) {
        selectedSessionRef.current = data.active_session.id;
      }
      setKeywords(Array.isArray(data.keywords) ? data.keywords : []);
      setProfileUrls(Array.isArray(data.profile_urls) ? data.profile_urls : []);
      setLogs(Array.isArray(data.logs) ? data.logs : []);
      setProviders(Array.isArray(data.providers) ? data.providers : []);
      setWorkers(Array.isArray(data.workers) ? data.workers : []);
    } catch (e: any) {
      if (isMountedRef.current && (!silent || !hasLoadedRef.current)) {
        setErrorMsg(e?.message || "Failed to reach LinkedIn Research Studio backend");
      }
    } finally {
      inFlightRef.current = false;
      if (isMountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      autoStopRef.current = true;
    };
  }, []);

  // Load ONLY once when auth settles (never re-trigger on 3s AuthProvider refreshUser object ticks)
  useEffect(() => {
    if (authLoading) return;
    const hasAccess = isTrueMasterOwner || Boolean((user as any)?.features?.linkedin_research_studio);
    if (!user || !hasAccess) {
      setForbidden(true);
      setLoading(false);
      return;
    }
    setForbidden(false);
    if (!hasLoadedRef.current) {
      hasLoadedRef.current = true;
      void loadStudio(undefined, false);
    }
  }, [authLoading, user?.id, isTrueMasterOwner]);

  // Controlled silent polling ONLY while session is actively RUNNING without tearing down UI
  const activeSessionStatus = String(activeSession?.status || "").toUpperCase();
  useEffect(() => {
    const hasAccess = isTrueMasterOwner || Boolean((user as any)?.features?.linkedin_research_studio);
    if (loading || forbidden || !hasAccess) return;
    if (activeSessionStatus !== "RUNNING" && !autoRunning) return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && !document.hidden && !autoRunning) {
        void loadStudio(selectedSessionRef.current, true);
      }
    }, 10000);
    return () => clearInterval(timer);
  }, [loading, forbidden, isTrueMasterOwner, activeSessionStatus, autoRunning]);

  const handleDownloadTemplate = async (format: "xlsx" | "csv") => {
    const res = await fetch(`/api/admin/linkedin-research/template?format=${format}`, {
      headers: authHeaders(false),
    });
    if (!res.ok) {
      setErrorMsg("Unable to download keyword template.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `linkedin_keyword_template.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePreviewFileOrManual = async (fileOverride?: File | null) => {
    setBusy("preview");
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const f = fileOverride !== undefined ? fileOverride : uploadedFile;
      let res: Response;
      if (f) {
        const fd = new FormData();
        fd.append("action", "preview_keywords");
        fd.append("default_max_results", String(defaultMaxResults));
        fd.append("file", f);
        res = await fetch("/api/admin/linkedin-research/sessions", {
          method: "POST",
          headers: authHeaders(false),
          body: fd,
        });
      } else {
        res = await fetch("/api/admin/linkedin-research/sessions", {
          method: "POST",
          headers: authHeaders(true),
          body: JSON.stringify({
            action: "preview_keywords",
            manual_keywords: manualKeywords,
            default_max_results: defaultMaxResults,
          }),
        });
      }
      const data = await res.json();
      if (!res.ok) {
        setPreviewSummary(null);
        throw new Error(data.detail || "Keyword validation failed");
      }
      setPreviewSummary(data);
    } catch (e: any) {
      setErrorMsg(e?.message || "Preview validation error");
    } finally {
      setBusy(null);
    }
  };

  const handleCreateSession = async () => {
    setBusy("create");
    setErrorMsg("");
    setSuccessMsg("");
    try {
      let res: Response;
      if (uploadedFile) {
        const fd = new FormData();
        fd.append("action", "create_session");
        fd.append("name", sessionName.trim() || uploadedFile.name.replace(/\.[^.]+$/, ""));
        fd.append("preferred_provider", preferredProvider);
        fd.append("include_variations", String(includeVariations));
        fd.append("default_max_results", String(defaultMaxResults));
        fd.append("file", uploadedFile);
        res = await fetch("/api/admin/linkedin-research/sessions", {
          method: "POST",
          headers: authHeaders(false),
          body: fd,
        });
      } else {
        res = await fetch("/api/admin/linkedin-research/sessions", {
          method: "POST",
          headers: authHeaders(true),
          body: JSON.stringify({
            action: "create_session",
            name: sessionName.trim() || undefined,
            manual_keywords: manualKeywords,
            preferred_provider: preferredProvider,
            include_variations: includeVariations,
            default_max_results: defaultMaxResults,
          }),
        });
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to create session");
      selectedSessionRef.current = data.session.id;
      setPreviewSummary(null);
      setUploadedFile(null);
      setSessionName("");
      setSuccessMsg(`Created LinkedIn Research session "${data.session.name}" (${data.session.total_keywords} keywords).`);
      await loadStudio(data.session.id, true);
    } catch (e: any) {
      setErrorMsg(e?.message || "Session creation error");
    } finally {
      setBusy(null);
    }
  };

  const runControlAction = async (action: string, extra: Record<string, any> = {}) => {
    if (!activeSession?.id) return;
    setBusy(action);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await fetch("/api/admin/linkedin-research/sessions", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          action,
          session_id: activeSession.id,
          ...extra,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Action ${action} failed`);
      await loadStudio(activeSession.id, true);
      return data;
    } catch (e: any) {
      setErrorMsg(e?.message || `Action ${action} failed`);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const handleStartContinuous = async () => {
    if (!activeSession?.id || autoRunning) return;
    autoStopRef.current = false;
    setAutoRunning(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      let keepGoing = true;
      let loops = 0;
      while (keepGoing && !autoStopRef.current && loops < 40) {
        loops++;
        const data = await runControlAction(loops === 1 ? "start" : "process_next_batch", { batch_size: 2 });
        if (!data?.session) break;
        const st = String(data.session.status || "");
        const pending = Number(data.session.pending_keywords || 0);
        if (pending <= 0 || ["PAUSED", "STOPPED", "COMPLETED", "COMPLETED_WITH_ERRORS", "FAILED"].includes(st)) {
          keepGoing = false;
        }
      }
      setSuccessMsg("LinkedIn Research batch cycle finished cleanly.");
    } finally {
      setAutoRunning(false);
    }
  };

  const handlePause = async () => {
    autoStopRef.current = true;
    await runControlAction("pause");
    setSuccessMsg("Session paused with checkpoint preserved.");
  };

  const handleStop = async () => {
    autoStopRef.current = true;
    await runControlAction("stop");
    setSuccessMsg("Session stopped; collected unique profile URLs preserved.");
  };

  const handleAddMoreKeywords = async () => {
    if (!addMoreKeywordsText.trim()) return;
    const res = await runControlAction("add_keywords", { manual_keywords: addMoreKeywordsText });
    if (res) {
      setAddMoreKeywordsText("");
      setSuccessMsg(`Added ${res.added || 0} unique keyword(s) to queue.`);
    }
  };

  const handleImportProfiles = async () => {
    if (!pastedProfileUrls.trim()) return;
    const res = await runControlAction("import_profiles", { pasted_urls: pastedProfileUrls });
    if (res) {
      setPastedProfileUrls("");
      setShowImportProfiles(false);
      setSuccessMsg(`Imported ${res.inserted} unique profile URL(s) (${res.duplicates} duplicates, ${res.invalid} invalid skipped).`);
    }
  };

  const handleSendToModuleB = async () => {
    if (!activeSession?.id) return;
    setBusy("send_to_b");
    setErrorMsg("");
    try {
      const res = await fetch("/api/admin/linkedin-enrichment/batches", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          action: "create_from_session",
          session_id: activeSession.id,
          name: `Enrich: ${activeSession.name}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to transfer profiles to Module B");
      router.push(`/app/admin/linkedin-enrichment?batch_id=${encodeURIComponent(data.batch.id)}`);
    } catch (e: any) {
      setErrorMsg(e?.message || "Transfer error");
    } finally {
      setBusy(null);
    }
  };

  const handleExport = async (format: "xlsx" | "csv" | "json" | "pdf") => {
    if (!activeSession?.id) return;
    const res = await fetch(
      `/api/admin/linkedin-research/export?session_id=${encodeURIComponent(activeSession.id)}&format=${format}`,
      { headers: authHeaders(false) }
    );
    if (!res.ok) {
      setErrorMsg("Export failed.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `linkedin_profiles_${activeSession.id}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading || authLoading) {
    return (
      <div className="p-8 text-slate-300 flex items-center gap-3">
        <RefreshCw className="h-5 w-5 animate-spin text-blue-400" />
        <span>Loading LinkedIn Research Studio...</span>
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-8 text-center space-y-3">
          <Lock className="h-10 w-10 text-rose-400 mx-auto" />
          <h1 className="text-xl font-bold text-white">Master Owner Access Required</h1>
          <p className="text-xs text-slate-300">
            LinkedIn Research Studio (Module A) is strictly restricted to the verified Master Owner account. Client workspaces and standard admins cannot access this module.
          </p>
        </div>
      </div>
    );
  }

  const totalKws = Number(activeSession?.total_keywords || 0);
  const doneKws = Number(activeSession?.processed_keywords || 0);
  const progressPct = totalKws > 0 ? Math.min(100, Math.round((doneKws / totalKws) * 100)) : 0;
  const activeWorker = workers[0] || null;

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-[1600px] mx-auto">
      {/* Header */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-2xl bg-sky-600/20 border border-sky-500/40 flex items-center justify-center">
            <Users className="h-6 w-6 text-sky-400" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-white">LinkedIn Research Studio</h1>
              <span className="px-2 py-0.5 rounded bg-purple-500/20 border border-purple-500/30 text-[10px] font-bold text-purple-300">
                MODULE A • OWNER ONLY
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Discover publicly indexed <code className="text-sky-300">site:linkedin.com/in/</code> profile URLs via authorized search providers with persistent checkpoints & deduplication
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/app/admin/linkedin-enrichment"
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white inline-flex items-center gap-1.5"
          >
            <Database className="h-3.5 w-3.5" />
            <span>Module B: Profile Data Enrichment</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <button
            type="button"
            onClick={() => void loadStudio(activeSession?.id, false)}
            disabled={refreshing}
            className="px-3 py-2 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} /> {refreshing ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {/* Compliance & Search Provider Readiness */}
      <div className="rounded-2xl border border-sky-500/20 bg-sky-500/5 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-[11px] text-slate-300 max-w-3xl">
          <strong className="text-sky-300">Compliance Mode:</strong> {complianceNotice}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {providers.map((p) => (
            <span
              key={p.provider_key}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border ${statusBadgeClass(
                p.configured ? p.health_status : "STOPPED"
              )}`}
            >
              {p.provider_name}: {p.configured ? p.health_status : "UNCONFIGURED"}
            </span>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadStudio(selectedSessionRef.current, false)}
            className="px-3 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-xs font-bold text-rose-100 shrink-0"
          >
            Retry
          </button>
        </div>
      )}
      {successMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Main Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* LEFT: Keyword Input, Template, File Upload & Sessions */}
        <div className="lg:col-span-4 space-y-4">
          <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-white">1. New Keyword Batch / Import</h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleDownloadTemplate("xlsx")}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[10px] font-bold text-sky-300 inline-flex items-center gap-1"
                >
                  <Download className="h-3 w-3" /> XLSX Template
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadTemplate("csv")}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[10px] font-bold text-slate-200 inline-flex items-center gap-1"
                >
                  CSV
                </button>
              </div>
            </div>

            <input
              value={sessionName}
              onChange={(e) => setSessionName(e.target.value)}
              placeholder="Session Name (optional, e.g. US Agency Owners)"
              className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none focus:border-sky-500"
            />

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Search Provider</label>
                <select
                  value={preferredProvider}
                  onChange={(e) => setPreferredProvider(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
                >
                  <option value="AUTO">Auto Fallback (Recommended)</option>
                  <option value="serpapi">SerpAPI (Google)</option>
                  <option value="serper">Serper API</option>
                  <option value="tavily">Tavily Search</option>
                  <option value="exa">Exa Neural Search</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Max Profiles / Keyword</label>
                <input
                  type="number"
                  min={5}
                  max={50}
                  value={defaultMaxResults}
                  onChange={(e) => setDefaultMaxResults(Number(e.target.value) || 15)}
                  className="w-full px-2.5 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeVariations}
                onChange={(e) => setIncludeVariations(e.target.checked)}
              />
              <span>Generate title/location query variations (`site:linkedin.com/in/`)</span>
            </label>

            <div>
              <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                A. Manual / Bulk Keywords (1 per line)
              </label>
              <textarea
                rows={4}
                disabled={Boolean(uploadedFile)}
                value={manualKeywords}
                onChange={(e) => setManualKeywords(e.target.value)}
                placeholder="Dentist New York&#10;Marketing Agency Owner London"
                className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs font-mono text-white outline-none disabled:opacity-45"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                B. Or Upload CSV / XLSX (Must contain &quot;Keyword&quot; column)
              </label>
              <div className="flex items-center gap-2">
                <label className="flex-1 px-3 py-2 rounded-xl border border-dashed border-white/20 bg-[#070b14] hover:border-sky-400 text-xs text-slate-300 cursor-pointer inline-flex items-center gap-2 truncate">
                  <Upload className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                  <span className="truncate">{uploadedFile ? uploadedFile.name : "Choose .xlsx, .csv, or .txt"}</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      setUploadedFile(f);
                      if (f) void handlePreviewFileOrManual(f);
                    }}
                  />
                </label>
                {uploadedFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setUploadedFile(null);
                      setPreviewSummary(null);
                    }}
                    className="px-2.5 py-2 rounded-xl bg-white/10 text-xs text-slate-300"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy === "preview"}
                onClick={() => void handlePreviewFileOrManual()}
                className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-slate-200"
              >
                {busy === "preview" ? "Validating..." : "Validate & Preview"}
              </button>
              <button
                type="button"
                disabled={busy === "create"}
                onClick={() => void handleCreateSession()}
                className="flex-1 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-bold text-white disabled:opacity-50"
              >
                {busy === "create" ? "Creating..." : "Create Research Session"}
              </button>
            </div>

            {previewSummary && (
              <div className="rounded-xl bg-[#070b14] border border-white/10 p-3 text-[11px] space-y-1.5">
                <div className="flex items-center justify-between font-bold text-white">
                  <span>Validation Preview</span>
                  <span className="text-emerald-300">{previewSummary.valid_count} valid</span>
                </div>
                <div className="text-slate-400">
                  Total Rows: {previewSummary.total_rows} • Duplicates Removed: {previewSummary.duplicate_count} • Invalid: {previewSummary.invalid_count}
                </div>
                {(previewSummary.invalid_rows || []).slice(0, 4).map((ir: any, idx: number) => (
                  <div key={idx} className="text-rose-300 text-[10px]">
                    Row {ir.rowNumber}: {ir.error}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Saved Sessions History */}
          <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-white">Execution History ({sessions.length})</h2>
            <div className="space-y-1.5 max-h-80 overflow-y-auto">
              {sessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    selectedSessionRef.current = s.id;
                    void loadStudio(s.id, true);
                  }}
                  className={`w-full text-left p-2.5 rounded-xl border text-xs transition ${
                    activeSession?.id === s.id
                      ? "bg-sky-600/15 border-sky-500/40 text-white"
                      : "bg-[#070b14] border-white/5 text-slate-300 hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold truncate">{s.name}</span>
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${statusBadgeClass(s.status)}`}>
                      {s.status}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    {s.processed_keywords}/{s.total_keywords} kws • {s.unique_profiles} unique profiles
                  </div>
                </button>
              ))}
              {sessions.length === 0 && <p className="text-xs text-slate-500">No LinkedIn research sessions yet.</p>}
            </div>
          </div>
        </div>

        {/* RIGHT: Active Session Dashboard, Controls, Queue, Profile URLs & Search Logs */}
        <div className="lg:col-span-8 space-y-4">
          {activeSession ? (
            <>
              {/* Metrics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {[
                  { label: "Total Keywords", val: activeSession.total_keywords },
                  { label: "Processed", val: activeSession.processed_keywords },
                  { label: "Queries Run", val: activeSession.queries_executed },
                  { label: "URLs Discovered", val: activeSession.total_urls_discovered },
                  { label: "Unique Profiles", val: activeSession.unique_profiles, accent: "text-emerald-300" },
                  { label: "Duplicates", val: activeSession.duplicate_urls, accent: "text-amber-300" },
                  { label: "Failed Searches", val: activeSession.failed_keywords, accent: "text-rose-300" },
                  { label: "Pending", val: activeSession.pending_keywords },
                  { label: "Session Status", val: activeSession.status },
                  { label: "Worker State", val: autoRunning ? "PROCESSING" : activeWorker?.status || "IDLE" },
                ].map((m) => (
                  <div key={m.label} className="rounded-xl bg-[#0d121f] border border-white/10 p-3">
                    <div className="text-[10px] text-slate-400">{m.label}</div>
                    <div className={`text-sm font-bold mt-0.5 truncate ${m.accent || "text-white"}`}>{m.val}</div>
                  </div>
                ))}
              </div>

              {/* Progress + Controls */}
              <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300 font-semibold">
                    {activeSession.name} ({progressPct}%)
                    {activeSession.current_keyword_text ? ` • Active: ${activeSession.current_keyword_text}` : ""}
                  </span>
                  <span className="text-[11px] text-slate-400 font-mono">{activeSession.id}</span>
                </div>
                <div className="h-2 rounded-full bg-[#070b14] overflow-hidden border border-white/10">
                  <div className="h-full bg-gradient-to-r from-sky-500 to-emerald-500 transition-all" style={{ width: `${progressPct}%` }} />
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={autoRunning || Number(activeSession.pending_keywords || 0) === 0}
                    onClick={() => void handleStartContinuous()}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>{autoRunning ? "Running Batches..." : activeSession.status === "PAUSED" ? "Resume" : "Start"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!autoRunning && activeSession.status !== "RUNNING"}
                    onClick={() => void handlePause()}
                    className="px-3 py-2 rounded-xl bg-amber-600/20 border border-amber-500/30 text-xs font-bold text-amber-300 inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Pause className="h-3.5 w-3.5" /> Pause
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleStop()}
                    className="px-3 py-2 rounded-xl bg-rose-600/20 border border-rose-500/30 text-xs font-bold text-rose-300 inline-flex items-center gap-1.5"
                  >
                    <Square className="h-3.5 w-3.5" /> Stop
                  </button>
                  <button
                    type="button"
                    onClick={() => void runControlAction("retry_failed")}
                    className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Retry Failed
                  </button>
                  <button
                    type="button"
                    disabled={busy === "process_next_batch" || autoRunning}
                    onClick={() => void runControlAction("process_next_batch", { batch_size: 2 })}
                    className="px-3 py-2 rounded-xl bg-sky-600/20 border border-sky-500/30 text-xs font-bold text-sky-300 inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${busy === "process_next_batch" ? "animate-spin" : ""}`} /> Process Next Batch
                  </button>

                  <div className="flex flex-wrap gap-1.5 ml-auto">
                    <button
                      type="button"
                      onClick={() => setShowImportProfiles((v) => !v)}
                      className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-slate-200 inline-flex items-center gap-1"
                    >
                      <Upload className="h-3.5 w-3.5" /> Import Profile URLs
                    </button>
                    <button
                      type="button"
                      disabled={Number(activeSession.unique_profiles || 0) === 0 || busy === "send_to_b"}
                      onClick={() => void handleSendToModuleB()}
                      className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white inline-flex items-center gap-1.5 disabled:opacity-40"
                    >
                      <Database className="h-3.5 w-3.5" /> Enrich Profiles (Module B)
                    </button>
                  </div>
                </div>

                {/* Exports + Quick Keyword Append */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-400">Export Discovered Profiles:</span>
                    {(["xlsx", "csv", "pdf", "json"] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => void handleExport(fmt)}
                        className="px-2.5 py-1 rounded-lg bg-[#070b14] border border-white/15 hover:border-sky-400 text-[11px] font-bold text-slate-200 uppercase"
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      value={addMoreKeywordsText}
                      onChange={(e) => setAddMoreKeywordsText(e.target.value)}
                      placeholder="Append keyword to queue..."
                      className="px-2.5 py-1 rounded-lg bg-[#070b14] border border-white/10 text-xs text-white w-52"
                    />
                    <button
                      type="button"
                      onClick={() => void handleAddMoreKeywords()}
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-bold text-white inline-flex items-center gap-1"
                    >
                      <Plus className="h-3 w-3" /> Add
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (confirm(`Delete research session "${activeSession.name}"?`)) {
                          void runControlAction("delete_session").then(() => {
                            selectedSessionRef.current = null;
                            void loadStudio(null, false);
                          });
                        }
                      }}
                      className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300"
                      title="Delete session"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {showImportProfiles && (
                  <div className="rounded-xl bg-[#070b14] border border-sky-500/30 p-3 space-y-2">
                    <div className="text-xs font-bold text-white">Import Existing LinkedIn Profile URLs (1 per line)</div>
                    <textarea
                      rows={3}
                      value={pastedProfileUrls}
                      onChange={(e) => setPastedProfileUrls(e.target.value)}
                      placeholder="https://www.linkedin.com/in/example-founder"
                      className="w-full px-3 py-2 rounded-lg bg-[#0d121f] border border-white/10 text-xs font-mono text-white"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleImportProfiles()}
                        className="px-3 py-1.5 rounded-lg bg-sky-600 text-xs font-bold text-white"
                      >
                        Validate & Import URLs
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowImportProfiles(false)}
                        className="px-3 py-1.5 rounded-lg bg-white/10 text-xs text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Tabs */}
              <div className="flex gap-2">
                {[
                  { id: "queue", label: `Keyword Queue (${keywords.length})` },
                  { id: "profiles", label: `Discovered Profile URLs (${profileUrls.length})` },
                  { id: "logs", label: `Search Logs (${logs.length})` },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setViewTab(t.id as any)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold border ${
                      viewTab === t.id
                        ? "bg-sky-600/20 border-sky-500/40 text-white"
                        : "bg-[#0d121f] border-white/10 text-slate-400 hover:text-white"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* Tab Content */}
              <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 max-h-[540px] overflow-y-auto">
                {viewTab === "queue" && (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-xs">
                    <thead>
                      <tr className="text-slate-400 border-b border-white/10">
                        <th className="py-2 pr-3">#</th>
                        <th className="py-2 pr-3">Keyword</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 pr-3">Provider</th>
                        <th className="py-2 pr-3">Found</th>
                        <th className="py-2 pr-3">Dups</th>
                        <th className="py-2">Notes / Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {keywords.map((k) => (
                        <tr key={k.id} className="border-b border-white/5 text-slate-200">
                          <td className="py-2 pr-3 text-slate-500">{k.sort_order}</td>
                          <td className="py-2 pr-3 font-semibold text-white">{k.keyword}</td>
                          <td className="py-2 pr-3">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${statusBadgeClass(k.status)}`}>
                              {k.status}
                            </span>
                          </td>
                          <td className="py-2 pr-3 text-slate-300">{k.provider_used || "—"}</td>
                          <td className="py-2 pr-3 text-emerald-300 font-bold">{k.profiles_found}</td>
                          <td className="py-2 pr-3 text-amber-300">{k.duplicates_skipped}</td>
                          <td className="py-2 text-[11px] text-rose-300">{k.error_message || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                    </table>
                  </div>
                )}

                {viewTab === "profiles" && (
                  <div className="space-y-2">
                    {profileUrls.map((p) => (
                      <div key={p.id} className="rounded-xl bg-[#070b14] border border-white/10 p-3 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-bold text-white">
                            {p.parsed_name || p.normalized_profile_key}
                            {p.parsed_company ? ` • ${p.parsed_company}` : ""}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300">
                              {p.search_provider || "Index"}
                            </span>
                            <a
                              href={p.canonical_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-sky-400 hover:underline inline-flex items-center gap-1 font-mono text-[11px] break-all"
                            >
                              {p.canonical_url} <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                        </div>
                        {p.parsed_headline && <div className="text-[11px] text-slate-300">{p.parsed_headline}</div>}
                        <div className="text-[10px] text-slate-500">
                          Keyword: {p.keyword} {p.parsed_location ? `• Location: ${p.parsed_location}` : ""}
                        </div>
                      </div>
                    ))}
                    {profileUrls.length === 0 && <p className="text-xs text-slate-500">No profile URLs collected yet. Click Start or Process Next Batch.</p>}
                  </div>
                )}

                {viewTab === "logs" && (
                  <div className="space-y-1.5 font-mono text-[11px]">
                    {logs.map((l) => (
                      <div key={l.id} className="rounded-lg bg-[#070b14] border border-white/10 p-2.5 space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span className="text-sky-300 font-bold">
                            [{l.event_type}] {l.provider ? `• ${l.provider}` : ""}
                          </span>
                          <span className="text-slate-500">{new Date(l.created_at).toLocaleString()}</span>
                        </div>
                        {l.query_text && <div className="text-slate-400">Query: {l.query_text}</div>}
                        <div className="text-slate-200">{l.message}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-12 text-center space-y-2">
              <Search className="h-8 w-8 text-sky-400 mx-auto" />
              <h2 className="text-base font-bold text-white">Create Your First LinkedIn Research Session</h2>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Enter manual keywords, paste a bulk list, or upload an Excel/CSV file containing a <code className="text-sky-300">Keyword</code> column on the left to start compliant public profile URL collection.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
