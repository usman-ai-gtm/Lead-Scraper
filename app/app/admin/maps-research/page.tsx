"use client";

import React, { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  parseAndValidateKeywordFile,
  parseAndValidateKeywordLines,
  ParsedKeywordRow,
} from "@/lib/maps-keyword-csv";
import {
  MapPin, Download, Upload, Play, Pause, Square, XCircle, RotateCcw,
  Trash2, CheckCircle2, AlertCircle, Lock, Chrome, Copy, RefreshCw, ExternalLink, Plus, Eye, EyeOff
} from "lucide-react";

function computeHonestBridgeStatus(activeSession: any, agentStatus: any): {
  label: "Not Connected" | "Connecting" | "Connected" | "Running" | "Paused" | "Error";
  color: string;
} {
  const hbIso = agentStatus?.last_heartbeat_at || activeSession?.last_heartbeat_at;
  if (!hbIso) {
    return { label: "Not Connected", color: "text-slate-400 bg-slate-800/70 border-slate-700" };
  }
  const ageMs = Date.now() - new Date(hbIso).getTime();
  if (ageMs > 45000) {
    return { label: "Not Connected", color: "text-slate-400 bg-slate-800/70 border-slate-700" };
  }
  const bStatus = agentStatus?.browser_status || activeSession?.browser_status;
  if (bStatus === "DISCONNECTED") {
    return { label: "Not Connected", color: "text-slate-400 bg-slate-800/70 border-slate-700" };
  }
  if (bStatus === "CAPTCHA_PAUSED") {
    return { label: "Error", color: "text-rose-300 bg-rose-500/20 border-rose-500/40" };
  }
  if (activeSession?.status === "RUNNING") {
    return { label: "Running", color: "text-emerald-300 bg-emerald-500/20 border-emerald-500/40" };
  }
  if (activeSession?.status === "PAUSED") {
    return { label: "Paused", color: "text-amber-300 bg-amber-500/20 border-amber-500/40" };
  }
  return { label: "Connected", color: "text-sky-300 bg-sky-500/20 border-sky-500/40" };
}

export default function GoogleMapsResearchStudioPage() {
  const { user, loading: authLoading } = useAuth();
  const [sessions, setSessions] = useState<any[]>([]);
  const [activeSession, setActiveSession] = useState<any>(null);
  const [agentStatus, setAgentStatus] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]);
  const [urls, setUrls] = useState<any[]>([]);
  const [recoverableSession, setRecoverableSession] = useState<any>(null);
  const [agentToken, setAgentToken] = useState("");
  const [showLaunchCmd, setShowLaunchCmd] = useState(false);

  const [initialLoading, setInitialLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Method 1: Single keyword
  const [singleKeyword, setSingleKeyword] = useState("");
  // Method 2: Multi-keyword paste / file import
  const [batchName, setBatchName] = useState("");
  const [pasteKeywords, setPasteKeywords] = useState("");
  const [parsedKeywords, setParsedKeywords] = useState<ParsedKeywordRow[]>([]);
  const [importHeaderError, setImportHeaderError] = useState("");
  const [importing, setImporting] = useState(false);

  const hasLoadedRef = useRef(false);
  const selectedSessionIdRef = useRef<string | undefined>(undefined);
  const lastUrlCountRef = useRef<number>(0);

  const isTrueMasterOwner =
    user?.role === "SUPER_ADMIN" ||
    (user as any)?.account_type === "MASTER_OWNER";

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const loadStudio = async (sessionId?: string, silent = false, lite = false) => {
    if (!silent) setInitialLoading(true);
    try {
      const targetSid = sessionId || selectedSessionIdRef.current;
      const params = new URLSearchParams();
      if (targetSid) params.set("session_id", targetSid);
      if (lite) params.set("lite", "1");
      const qs = params.toString() ? `?${params.toString()}` : "";
      const res = await fetch(`/api/admin/maps-research/sessions${qs}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        if (!silent) setError(data.detail || "Failed to load Google Maps Research Studio");
        return;
      }
      const prevCount = lastUrlCountRef.current;
      const nextCount = Number(data.active_session?.total_urls_saved || 0);
      setSessions(data.sessions || []);
      setActiveSession(data.active_session || null);
      if (data.agent_status) setAgentStatus(data.agent_status);
      if (data.active_session?.id) {
        selectedSessionIdRef.current = data.active_session.id;
      }
      setItems(data.items || []);
      if (!data.urls_omitted) {
        lastUrlCountRef.current = nextCount;
        setUrls(data.urls || []);
      } else if (nextCount !== prevCount && data.active_session?.id) {
        lastUrlCountRef.current = nextCount;
        // Fetch full URL rows only when new URLs were actually saved
        void loadStudio(data.active_session.id, true, false);
      }
      setRecoverableSession(data.recoverable_session || null);
      if (data.agent_token) setAgentToken(data.agent_token);
    } catch (e: any) {
      if (!silent) setError(e?.message || "Failed to connect to studio backend");
    } finally {
      if (!silent) setInitialLoading(false);
    }
  };

  // Load ONLY once when auth settles (never re-trigger on 3s AuthProvider refreshUser ticks!)
  useEffect(() => {
    if (authLoading) return;
    const hasMapsAccess = isTrueMasterOwner || Boolean((user as any)?.features?.google_maps_research_studio);
    if (!user || !hasMapsAccess) {
      setForbidden(true);
      setInitialLoading(false);
      return;
    }
    if (!hasLoadedRef.current) {
      hasLoadedRef.current = true;
      void loadStudio(undefined, false);
    }
  }, [authLoading, user?.id, isTrueMasterOwner]);

  // Bandwidth-safe polling: 8s (lite) while RUNNING, 60s (lite) while idle/paused (cuts egress ~95%)
  const activeSessionStatus = String(activeSession?.status || "").toUpperCase();
  useEffect(() => {
    const hasMapsAccess = isTrueMasterOwner || Boolean((user as any)?.features?.google_maps_research_studio);
    if (initialLoading || forbidden || !hasMapsAccess) return;
    const pollMs = activeSessionStatus === "RUNNING" ? 8000 : 60000;
    const t = setInterval(() => {
      if (typeof document !== "undefined" && !document.hidden) {
        void loadStudio(selectedSessionIdRef.current, true, true);
      }
    }, pollMs);
    return () => clearInterval(t);
  }, [initialLoading, forbidden, isTrueMasterOwner, activeSessionStatus]);

  const handleAddSingleKeyword = async (e: React.FormEvent) => {
    e.preventDefault();
    const kw = singleKeyword.trim();
    if (!kw) return;
    setError("");
    setSuccess("");
    setImporting(true);
    try {
      const res = await fetch("/api/admin/maps-research/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({
          action: "create",
          append_session_id: activeSession && ["DRAFT", "PAUSED"].includes(activeSession.status) ? activeSession.id : undefined,
          name: `Single Keyword — ${kw.slice(0, 40)}`,
          keywords: [{ keyword: kw }],
        }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.detail || "Failed to add keyword");
      else {
        setSingleKeyword("");
        setSuccess(`Added keyword "${kw}" to queue.`);
        selectedSessionIdRef.current = data.session.id;
        await loadStudio(data.session.id, true);
      }
    } finally {
      setImporting(false);
    }
  };

  const handleParseText = () => {
    setImportHeaderError("");
    const rows = parseAndValidateKeywordLines(pasteKeywords);
    if (rows.length === 0) {
      setImportHeaderError("Paste at least one keyword line.");
      return;
    }
    setParsedKeywords(rows);
  };

  const handleFileSelect = async (file: File | null) => {
    if (!file) return;
    setImportHeaderError("");
    setParsedKeywords([]);
    const res = await parseAndValidateKeywordFile(file);
    if (!res.ok) {
      setImportHeaderError(res.headerError || "Invalid file");
      return;
    }
    setParsedKeywords(res.rows);
    if (!batchName) setBatchName(file.name.replace(/\.(csv|xlsx|xls)$/i, ""));
  };

  const handleConfirmImport = async () => {
    const validRows = parsedKeywords.filter((r) => r.valid);
    if (validRows.length === 0) {
      setError("No valid keyword rows to import.");
      return;
    }
    setImporting(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/admin/maps-research/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({
          action: "create",
          name: batchName || `Keyword Batch (${validRows.length} keywords)`,
          keywords: validRows,
        }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.detail || "Import failed");
      else {
        setSuccess(`Imported ${validRows.length} keywords in exact order into new session "${data.session.name}".`);
        setParsedKeywords([]);
        setPasteKeywords("");
        setBatchName("");
        selectedSessionIdRef.current = data.session.id;
        await loadStudio(data.session.id, true);
      }
    } finally {
      setImporting(false);
    }
  };

  const handleSessionControl = async (
    action: "start" | "pause" | "resume" | "stop" | "cancel" | "delete",
    targetSessionId?: string
  ) => {
    const sid = targetSessionId || activeSession?.id;
    if (!sid) return;
    if (action === "delete" && !confirm("Delete this research session and all its collected URLs permanently?")) return;

    setError("");
    setSuccess("");
    const res = await fetch("/api/admin/maps-research/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ action, session_id: sid }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.detail || `Failed to ${action}`);
    else {
      setSuccess(`Session action "${action.toUpperCase()}" completed cleanly.`);
      if (action === "delete") selectedSessionIdRef.current = undefined;
      await loadStudio(action === "delete" ? undefined : sid, true);
    }
  };

  const handleAuthorizedDownload = async (endpoint: string, fallbackName: string) => {
    const res = await fetch(endpoint, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) {
      setError("Export download failed.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fallbackName;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (initialLoading) {
    return (
      <div className="p-8 flex items-center gap-3 text-slate-400">
        <RefreshCw className="h-5 w-5 animate-spin" />
        <span>Loading Google Maps Research Studio...</span>
      </div>
    );
  }

  if (forbidden || (!isTrueMasterOwner && !(user as any)?.features?.google_maps_research_studio)) {
    return (
      <div className="p-8 max-w-xl mx-auto">
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-rose-200 flex items-start gap-3">
          <Lock className="h-6 w-6 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-lg font-bold">Master Owner Access Required</h2>
            <p className="text-sm text-rose-300/80 mt-1">
              Google Maps Research Studio is strictly restricted to the Master Owner account.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const handleRotateAgentToken = async () => {
    if (!confirm("Revoke previous agent token and generate a fresh token? Existing running agents must be restarted with the new command.")) return;
    setError("");
    setSuccess("");
    const res = await fetch("/api/admin/maps-research/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ action: "rotate_agent_token" }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.detail || "Failed to rotate token");
    else {
      if (data.agent_token) setAgentToken(data.agent_token);
      if (data.agent_status) setAgentStatus(data.agent_status);
      setSuccess("Previous agent token revoked! Fresh token generated.");
    }
  };

  const originUrl = typeof window !== "undefined" ? window.location.origin : "https://lead-scraper-mxs5.vercel.app";
  const connectCmd = `$env:USMAN_API_BASE="${originUrl}"; $env:USMAN_AGENT_TOKEN="${agentToken}"; node agent.js`;
  const bridge = computeHonestBridgeStatus(activeSession, agentStatus);
  const validCount = parsedKeywords.filter((r) => r.valid).length;
  const invalidCount = parsedKeywords.filter((r) => !r.valid).length;

  return (
    <div className="p-6 md:p-8 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 bg-amber-500/10 px-2.5 py-0.5 rounded border border-amber-500/30">
            Master Owner Only — Google Maps URL Extractor
          </span>
          <h1 className="text-2xl font-extrabold text-white mt-1 flex items-center gap-2">
            <MapPin className="h-6 w-6 text-amber-400" />
            Google Maps Research Studio
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Queue single or batch keywords with exact geographical context, collect all permitted canonical Google Maps listing URLs via your local Chrome browser, and export one Excel sheet per keyword.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => void loadStudio(activeSession?.id, true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 bg-white/[0.03] text-slate-200 text-xs font-semibold hover:bg-white/[0.08] cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" /> Refresh Status
          </button>
          <button
            onClick={() => void handleAuthorizedDownload("/api/admin/maps-research/template?format=csv", "google_maps_keyword_template.csv")}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 bg-white/[0.03] text-slate-200 text-xs font-semibold hover:bg-white/[0.08] cursor-pointer"
          >
            <Download className="h-4 w-4" /> Export Keyword Template (.csv)
          </button>
          {activeSession && (
            <>
              <button
                onClick={() =>
                  void handleAuthorizedDownload(
                    `/api/admin/maps-research/export?session_id=${encodeURIComponent(activeSession.id)}&format=xlsx`,
                    `google_maps_per_keyword_urls_${activeSession.id}.xlsx`
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold"
              >
                <Download className="h-4 w-4" /> EXPORT FULL GOOGLE MAPS URLS (.xlsx)
              </button>
              <button
                onClick={() =>
                  void handleAuthorizedDownload(
                    `/api/admin/maps-research/export?session_id=${encodeURIComponent(activeSession.id)}&format=pdf`,
                    `google_maps_urls_${activeSession.id}.pdf`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-xs font-bold cursor-pointer"
              >
                <Download className="h-4 w-4" /> Export PDF
              </button>
            </>
          )}
        </div>
      </div>

      {/* Feedback & Checkpoint Recovery */}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" /> <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-400 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> <span>{success}</span>
        </div>
      )}
      {recoverableSession && recoverableSession.status === "PAUSED" && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-blue-200">
            <strong>Previous research session found:</strong> &ldquo;{recoverableSession.name}&rdquo; ({recoverableSession.completed_keywords}/{recoverableSession.total_keywords} keywords, {recoverableSession.total_urls_saved} URLs saved).
          </div>
          <button
            onClick={() => void handleSessionControl("resume", recoverableSession.id)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Resume Saved Progress
          </button>
        </div>
      )}

      {/* Step-by-Step Windows Local Chrome Automation Bridge */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Chrome className="h-5 w-5 text-sky-500" />
            <span>Local Windows Chrome Automation Bridge</span>
            <span className={`text-xs px-2.5 py-0.5 rounded border font-semibold ${bridge.color}`}>
              {bridge.label}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleRotateAgentToken()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-400 hover:bg-rose-500/10 text-xs font-semibold"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Revoke &amp; Rotate Token
            </button>
            <button
              type="button"
              onClick={() => setShowLaunchCmd(!showLaunchCmd)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
            >
              {showLaunchCmd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {showLaunchCmd ? "Hide Command" : "Show PowerShell Command"}
            </button>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(connectCmd);
                setSuccess("Windows PowerShell launch command copied! Paste directly inside your local-maps-agent folder.");
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
            >
              <Copy className="h-3.5 w-3.5" /> Copy Launch Command
            </button>
          </div>
        </div>

        <ol className="text-xs text-slate-500 dark:text-slate-400 list-decimal pl-5 space-y-1">
          <li>Open <strong>Windows PowerShell</strong> directly inside your <code className="text-slate-300">local-maps-agent</code> folder (run <code className="text-slate-300">npm install</code> once if not already installed).</li>
          <li>Click <strong>Copy Launch Command</strong> above, paste it directly into PowerShell (no extra <code className="text-slate-300">cd</code> needed), and press Enter.</li>
          <li>Chrome opens visibly and sends an instant heartbeat; status above switches to <strong>Connected</strong> immediately.</li>
        </ol>

        {showLaunchCmd && (
          <pre className="p-3 rounded-xl bg-slate-950 text-emerald-300 text-[11px] overflow-x-auto font-mono">
            {connectCmd}
          </pre>
        )}
      </div>

      {/* Add Keywords: Method 1 (Single) & Method 2 (Paste / File) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleAddSingleKeyword}
          className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3"
        >
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Plus className="h-4 w-4 text-amber-400" />
            Method 1: Add Single Keyword
          </h2>
          <p className="text-xs text-slate-400">
            Include geographical context directly in the keyword (searched verbatim in Google Maps).
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="e.g. Appointment setting agency in Philadelphia PA"
              value={singleKeyword}
              onChange={(e) => setSingleKeyword(e.target.value)}
              required
              className="flex-1 px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-xs text-white"
            />
            <button
              type="submit"
              disabled={importing}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer"
            >
              Add to Queue
            </button>
          </div>
        </form>

        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Upload className="h-4 w-4 text-amber-400" />
            Method 2: Multiple Keywords (Paste Lines or Upload CSV/XLSX)
          </h2>
          <div className="flex flex-wrap gap-2 items-center">
            <input
              type="text"
              placeholder="Session Name (optional)"
              value={batchName}
              onChange={(e) => setBatchName(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-white/10 bg-black/40 text-xs text-white flex-1 min-w-[180px]"
            />
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={(e) => void handleFileSelect(e.target.files?.[0] || null)}
              className="text-xs text-slate-300"
            />
          </div>
          <textarea
            rows={3}
            placeholder={"Paste one keyword per line:\nAppointment setting agency in Philadelphia PA\nAppointment setting agency in Portland"}
            value={pasteKeywords}
            onChange={(e) => setPasteKeywords(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-xs text-white"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleParseText}
              disabled={!pasteKeywords.trim()}
              className="px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold disabled:opacity-40"
            >
              Preview Pasted Lines
            </button>
            {parsedKeywords.length > 0 && (
              <button
                type="button"
                disabled={importing || validCount === 0}
                onClick={() => void handleConfirmImport()}
                className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
              >
                Confirm Import ({validCount} Valid Keywords)
              </button>
            )}
          </div>
          {importHeaderError && <p className="text-xs text-rose-400">{importHeaderError}</p>}
          {parsedKeywords.length > 0 && (
            <div className="max-h-40 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl p-2 text-xs space-y-1">
              <div className="font-semibold">
                Preview: {validCount} valid / {invalidCount} invalid (order preserved)
              </div>
              {parsedKeywords.slice(0, 100).map((r) => (
                <div key={r.rowNumber} className="flex justify-between gap-2 border-t border-slate-100 dark:border-white/5 pt-1">
                  <span className="truncate">#{r.rowNumber}: {r.keyword || "(blank)"}</span>
                  <span className={r.valid ? "text-emerald-400" : "text-rose-400"}>{r.valid ? "Valid" : r.error}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Active Session Queue & Controls */}
      {activeSession && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold">{activeSession.name}</h2>
                <span className="text-xs font-bold px-2.5 py-0.5 rounded bg-amber-500/20 text-amber-400">
                  {activeSession.status}
                </span>
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                Completed Keywords: {activeSession.completed_keywords}/{activeSession.total_keywords} | URLs Saved: {activeSession.total_urls_saved} | Duplicates Skipped: {activeSession.duplicate_urls_skipped}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {["DRAFT", "STOPPED"].includes(activeSession.status) && (
                <button
                  onClick={() => void handleSessionControl("start")}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                >
                  <Play className="h-3.5 w-3.5" /> START RESEARCH
                </button>
              )}
              {activeSession.status === "RUNNING" && (
                <button
                  onClick={() => void handleSessionControl("pause")}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold"
                >
                  <Pause className="h-3.5 w-3.5" /> PAUSE
                </button>
              )}
              {activeSession.status === "PAUSED" && (
                <button
                  onClick={() => void handleSessionControl("resume")}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> RESUME
                </button>
              )}
              {["RUNNING", "PAUSED"].includes(activeSession.status) && (
                <button
                  onClick={() => void handleSessionControl("stop")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                >
                  <Square className="h-3.5 w-3.5" /> STOP
                </button>
              )}
            </div>
          </div>

          {/* Per-Keyword Queue Table */}
          <div className="overflow-x-auto max-h-72 border border-white/10 rounded-xl">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-900 text-slate-400 sticky top-0">
                <tr>
                  <th className="p-2.5">#</th>
                  <th className="p-2.5">Keyword</th>
                  <th className="p-2.5">Status</th>
                  <th className="p-2.5">URLs Saved</th>
                  <th className="p-2.5">Duplicates</th>
                  <th className="p-2.5">Export Keyword</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {items.map((it) => (
                  <tr key={it.id}>
                    <td className="p-2.5 font-mono">{it.sort_order}</td>
                    <td className="p-2.5 font-semibold">{it.keyword}</td>
                    <td className="p-2.5">{it.status}</td>
                    <td className="p-2.5 font-mono text-emerald-500">{it.collected_count}</td>
                    <td className="p-2.5 font-mono">{it.duplicates_skipped}</td>
                    <td className="p-2.5">
                      <button
                        onClick={() =>
                          void handleAuthorizedDownload(
                            `/api/admin/maps-research/export?session_id=${encodeURIComponent(activeSession.id)}&keyword_item_id=${it.id}&format=csv`,
                            `${it.keyword.replace(/[^a-z0-9]+/gi, "_")}.csv`
                          )
                        }
                        className="text-sky-400 hover:underline font-semibold"
                      >
                        CSV ({it.collected_count})
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Collected Full Google Maps URLs */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-6 space-y-3">
        <h2 className="text-base font-semibold">
          Collected Individual Google Maps URLs ({urls.length})
        </h2>
        <div className="overflow-x-auto max-h-80">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-3">#</th>
                <th className="py-2 pr-3">Keyword</th>
                <th className="py-2 pr-3">Full Google Maps URL</th>
                <th className="py-2 pr-3">Captured</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {urls.map((u) => (
                <tr key={u.id}>
                  <td className="py-2 pr-3 font-mono">{u.id}</td>
                  <td className="py-2 pr-3 font-semibold">{u.keyword}</td>
                  <td className="py-2 pr-3 max-w-lg truncate">
                    <a
                      href={u.full_maps_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-400 hover:underline inline-flex items-center gap-1 font-mono"
                    >
                      <span className="truncate max-w-md">{u.full_maps_url}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap">{u.collected_date} {u.collected_time}</td>
                </tr>
              ))}
              {urls.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-500">
                    No Google Maps listing URLs saved yet in this session.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Research History */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Research Sessions History ({sessions.length})</h2>
          <button
            onClick={() =>
              void handleAuthorizedDownload(
                "/api/admin/maps-research/export?scope=all&format=xlsx",
                "google_maps_all_sessions.xlsx"
              )
            }
            className="text-xs text-amber-400 hover:underline font-semibold"
          >
            Export All Historical Sessions (.xlsx)
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-3">Session Name</th>
                <th className="py-2 pr-3">Keywords</th>
                <th className="py-2 pr-3">URLs Saved</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="py-2 pr-3 font-semibold">
                    <button
                      onClick={() => {
                        selectedSessionIdRef.current = s.id;
                        void loadStudio(s.id, true);
                      }}
                      className="hover:underline text-left"
                    >
                      {s.name}
                    </button>
                  </td>
                  <td className="py-2 pr-3">{s.completed_keywords}/{s.total_keywords}</td>
                  <td className="py-2 pr-3 font-mono">{s.total_urls_saved}</td>
                  <td className="py-2 pr-3">{s.status}</td>
                  <td className="py-2 pr-3 flex items-center gap-3">
                    <button
                      onClick={() =>
                        void handleAuthorizedDownload(
                          `/api/admin/maps-research/export?session_id=${encodeURIComponent(s.id)}&format=xlsx`,
                          `google_maps_per_keyword_urls_${s.id}.xlsx`
                        )
                      }
                      className="text-sky-400 hover:underline"
                    >
                      Export XLSX
                    </button>
                    <button
                      onClick={() => void handleSessionControl("delete", s.id)}
                      className="text-rose-400 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
