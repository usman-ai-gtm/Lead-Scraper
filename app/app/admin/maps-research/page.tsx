"use client";

import React, { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { parseAndValidateKeywordFile, ParsedKeywordRow } from "@/lib/maps-keyword-csv";
import {
  MapPin, Download, Upload, Play, Pause, Square, XCircle, RotateCcw,
  Trash2, CheckCircle2, AlertCircle, Lock, Chrome, Copy, RefreshCw, ExternalLink
} from "lucide-react";

export default function GoogleMapsResearchStudioPage() {
  const { user, loading: authLoading } = useAuth();
  const [sessions, setSessions] = useState<any[]>([]);
  const [activeSession, setActiveSession] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]);
  const [urls, setUrls] = useState<any[]>([]);
  const [recoverableSession, setRecoverableSession] = useState<any>(null);
  const [agentToken, setAgentToken] = useState("");
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Import state
  const [batchName, setBatchName] = useState("");
  const [parsedKeywords, setParsedKeywords] = useState<ParsedKeywordRow[]>([]);
  const [importHeaderError, setImportHeaderError] = useState("");
  const [importing, setImporting] = useState(false);

  const isTrueMasterOwner =
    user?.role === "SUPER_ADMIN" ||
    (user as any)?.account_type === "MASTER_OWNER";

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const loadStudio = async (sessionId?: string, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const qs = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : "";
      const res = await fetch(`/api/admin/maps-research/sessions${qs}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        setLoading(false);
        return;
      }
      const data = await res.json();
      setSessions(data.sessions || []);
      setActiveSession(data.active_session || null);
      setItems(data.items || []);
      setUrls(data.urls || []);
      setRecoverableSession(data.recoverable_session || null);
      if (data.agent_token) setAgentToken(data.agent_token);
    } catch (e: any) {
      if (!silent) setError(e?.message || "Failed to load Google Maps Research Studio");
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (!authLoading && user && isTrueMasterOwner) {
      void loadStudio();
    } else if (!authLoading) {
      setForbidden(!isTrueMasterOwner);
      setLoading(false);
    }
  }, [authLoading, user, isTrueMasterOwner]);

  // Live poll while RUNNING
  useEffect(() => {
    if (!activeSession || activeSession.status !== "RUNNING") return;
    const t = setInterval(() => {
      void loadStudio(activeSession.id, true);
    }, 3000);
    return () => clearInterval(t);
  }, [activeSession?.id, activeSession?.status]);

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
    if (!batchName) setBatchName(file.name.replace(/\.(csv|xlsx)$/i, ""));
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
          name: batchName || `Keyword Batch (${validRows.length})`,
          keywords: validRows,
        }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.detail || "Import failed");
      else {
        setSuccess(`Imported ${validRows.length} valid keywords into new session "${data.session.name}".`);
        setParsedKeywords([]);
        setBatchName("");
        await loadStudio(data.session.id);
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
    if (action === "delete" && !confirm("Delete this research session and its URLs permanently?")) return;
    if (action === "cancel" && !confirm("Cancel this research session? Collected URLs will still be preserved.")) return;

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
      setSuccess(`Session ${action.toUpperCase()} executed cleanly.`);
      await loadStudio(action === "delete" ? undefined : sid);
    }
  };

  const handleAuthorizedDownload = async (endpoint: string, fallbackName: string) => {
    const res = await fetch(endpoint, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) {
      setError("Download failed");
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

  if (authLoading || loading) {
    return (
      <div className="p-8 flex items-center gap-3 text-slate-400">
        <RefreshCw className="h-5 w-5 animate-spin" />
        <span>Loading Google Maps Research Studio...</span>
      </div>
    );
  }

  if (forbidden || !isTrueMasterOwner) {
    return (
      <div className="p-8 max-w-xl mx-auto">
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-rose-200 flex items-start gap-3">
          <Lock className="h-6 w-6 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-lg font-bold">Master Owner Exclusive Module</h2>
            <p className="text-sm text-rose-300/80 mt-1">
              Google Maps Research Studio is strictly locked to the Master Owner account and blocked from all client and standard admin roles.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const originUrl = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const connectCmd = `cd "f:\\LUXURY DASHBOARD\\LUXURY DASHBOARD\\local-maps-agent"; $env:USMAN_API_BASE="${originUrl}"; $env:USMAN_AGENT_TOKEN="${agentToken}"; node agent.js`;
  const invalidCount = parsedKeywords.filter((r) => !r.valid).length;
  const validCount = parsedKeywords.filter((r) => r.valid).length;

  return (
    <div className="p-6 md:p-8 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 bg-amber-500/10 px-2.5 py-0.5 rounded border border-amber-500/30">
            Master Owner Only — Free Local Chrome Automation
          </span>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 flex items-center gap-2">
            <MapPin className="h-6 w-6 text-amber-500" />
            Google Maps Research Studio
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Import hundreds or thousands of keywords via CSV/XLSX, automate local Chrome Google Maps search safely with checkpoints, and capture full canonical listing URLs.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => void handleAuthorizedDownload("/api/admin/maps-research/template?format=csv", "google_maps_keyword_template.csv")}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="h-4 w-4" /> Export Keyword Template (.csv)
          </button>
          <button
            onClick={() => void handleAuthorizedDownload("/api/admin/maps-research/template?format=xlsx", "google_maps_keyword_template.xlsx")}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="h-4 w-4" /> Template (.xlsx)
          </button>
          {activeSession && (
            <button
              onClick={() =>
                void handleAuthorizedDownload(
                  `/api/admin/maps-research/export?session_id=${encodeURIComponent(activeSession.id)}&format=xlsx`,
                  `google_maps_full_urls_${activeSession.id}.xlsx`
                )
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold"
            >
              <Download className="h-4 w-4" /> EXPORT FULL GOOGLE MAPS URLS (.xlsx)
            </button>
          )}
        </div>
      </div>

      {/* Alerts & Checkpoint Recovery */}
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
            <strong>Previous research session found:</strong> &ldquo;{recoverableSession.name}&rdquo; ({recoverableSession.completed_keywords}/{recoverableSession.total_keywords} keywords, {recoverableSession.total_urls_saved} URLs saved). Resume from saved progress?
          </div>
          <button
            onClick={() => void handleSessionControl("resume", recoverableSession.id)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Resume Saved Progress
          </button>
        </div>
      )}

      {/* Local Chrome Agent Connection Panel */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Chrome className="h-5 w-5 text-sky-500" />
            <span>Authorized Local Chrome Automation Bridge</span>
            <span className="text-xs px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono">
              Status: {activeSession?.browser_status || "READY_TO_CONNECT"}
            </span>
          </div>
          <button
            onClick={() => {
              navigator.clipboard.writeText(connectCmd);
              setSuccess("PowerShell Chrome Agent command copied to clipboard!");
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
          >
            <Copy className="h-3.5 w-3.5" /> Copy Launch Command
          </button>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          To open your visible local Chrome browser and stream captured Google Maps URLs directly into PostgreSQL, run the copied command once in PowerShell (zero paid APIs):
        </p>
        <pre className="p-3 rounded-xl bg-slate-950 text-emerald-300 text-[11px] overflow-x-auto font-mono">
          {connectCmd}
        </pre>
      </div>

      {/* Live Progress & Start / Pause / Resume / Stop / Cancel Controls */}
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
              <div className="text-xs text-slate-500 font-mono mt-1">
                Session ID: {activeSession.id}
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
                <>
                  <button
                    onClick={() => void handleSessionControl("stop")}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                  >
                    <Square className="h-3.5 w-3.5" /> STOP
                  </button>
                  <button
                    onClick={() => void handleSessionControl("cancel")}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-500/40 text-rose-400 text-xs font-semibold"
                  >
                    <XCircle className="h-3.5 w-3.5" /> CANCEL
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/60">
              <div className="text-slate-500">Current Keyword</div>
              <div className="font-bold truncate mt-0.5">{activeSession.current_keyword_text || "Waiting..."}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/60">
              <div className="text-slate-500">Location / Country</div>
              <div className="font-bold truncate mt-0.5">
                {[activeSession.current_location_text, activeSession.current_country_text].filter(Boolean).join(", ") || "—"}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/60">
              <div className="text-slate-500">Keywords Done / Total</div>
              <div className="font-bold mt-0.5">
                {activeSession.completed_keywords} / {activeSession.total_keywords}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/60">
              <div className="text-slate-500">Full URLs Saved</div>
              <div className="font-bold text-emerald-500 mt-0.5">{activeSession.total_urls_saved}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/60">
              <div className="text-slate-500">Duplicates Skipped</div>
              <div className="font-bold text-amber-500 mt-0.5">{activeSession.duplicate_urls_skipped}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/60">
              <div className="text-slate-500">Errors</div>
              <div className="font-bold text-rose-400 mt-0.5">{activeSession.errors_count}</div>
            </div>
          </div>
        </div>
      )}

      {/* Import Keywords Section */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-4">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Upload className="h-4 w-4 text-amber-500" />
          Import Keywords (.csv or .xlsx)
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            placeholder="Session Name (optional)"
            value={batchName}
            onChange={(e) => setBatchName(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-xs min-w-[220px]"
          />
          <input
            type="file"
            accept=".csv,.xlsx,.xls"
            onChange={(e) => void handleFileSelect(e.target.files?.[0] || null)}
            className="text-xs"
          />
          {parsedKeywords.length > 0 && (
            <button
              onClick={() => void handleConfirmImport()}
              disabled={importing || validCount === 0}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold"
            >
              {importing ? "Importing..." : `Confirm Import (${validCount} Valid Keywords)`}
            </button>
          )}
        </div>

        {importHeaderError && <p className="text-xs text-rose-400">{importHeaderError}</p>}

        {parsedKeywords.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs">
              Preview: <strong>{parsedKeywords.length}</strong> rows |{" "}
              <span className="text-emerald-400">{validCount} valid</span> |{" "}
              <span className="text-rose-400">{invalidCount} invalid</span>
            </div>
            <div className="max-h-60 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-100 dark:bg-slate-800/80 text-slate-500 sticky top-0">
                  <tr>
                    <th className="p-2">Row</th>
                    <th className="p-2">Keyword</th>
                    <th className="p-2">Location</th>
                    <th className="p-2">Country</th>
                    <th className="p-2">Max</th>
                    <th className="p-2">Validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {parsedKeywords.slice(0, 200).map((r) => (
                    <tr key={r.rowNumber}>
                      <td className="p-2">{r.rowNumber}</td>
                      <td className="p-2">{r.keyword}</td>
                      <td className="p-2">{r.location}</td>
                      <td className="p-2">{r.country}</td>
                      <td className="p-2">{r.max_results}</td>
                      <td className="p-2">
                        {r.valid ? (
                          <span className="text-emerald-400">Valid</span>
                        ) : (
                          <span className="text-rose-400">{r.error}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Collected Full Google Maps URLs Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">
            Collected Full Google Maps Listing URLs ({urls.length})
          </h2>
          {activeSession && (
            <button
              onClick={() =>
                void handleAuthorizedDownload(
                  `/api/admin/maps-research/export?session_id=${encodeURIComponent(activeSession.id)}&format=csv`,
                  `google_maps_urls_${activeSession.id}.csv`
                )
              }
              className="text-xs text-sky-400 hover:underline font-semibold"
            >
              Download CSV
            </button>
          )}
        </div>
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-3">ID</th>
                <th className="py-2 pr-3">Business Name</th>
                <th className="py-2 pr-3">Keyword / Location</th>
                <th className="py-2 pr-3">Full Google Maps URL</th>
                <th className="py-2 pr-3">Captured</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {urls.map((u) => (
                <tr key={u.id}>
                  <td className="py-2 pr-3 font-mono">{u.id}</td>
                  <td className="py-2 pr-3 font-semibold">{u.business_name || "Listing"}</td>
                  <td className="py-2 pr-3">
                    {u.keyword} ({u.location}, {u.country})
                  </td>
                  <td className="py-2 pr-3 max-w-md truncate">
                    <a
                      href={u.full_maps_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-400 hover:underline inline-flex items-center gap-1 font-mono"
                    >
                      <span className="truncate max-w-sm">{u.full_maps_url}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap">{u.collected_date} {u.collected_time}</td>
                </tr>
              ))}
              {urls.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    No full Google Maps listing URLs saved yet for this session.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Research Sessions History */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Research Sessions History ({sessions.length})</h2>
          <button
            onClick={() =>
              void handleAuthorizedDownload(
                "/api/admin/maps-research/export?scope=all&format=xlsx",
                "google_maps_all_sessions_urls.xlsx"
              )
            }
            className="text-xs text-amber-400 hover:underline font-semibold"
          >
            Download All Sessions (.xlsx)
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-3">Session Name</th>
                <th className="py-2 pr-3">Keywords</th>
                <th className="py-2 pr-3">URLs Saved</th>
                <th className="py-2 pr-3">Duplicates</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="py-2 pr-3 font-semibold">
                    <button onClick={() => void loadStudio(s.id)} className="hover:underline text-left">
                      {s.name}
                    </button>
                  </td>
                  <td className="py-2 pr-3">{s.completed_keywords}/{s.total_keywords}</td>
                  <td className="py-2 pr-3 font-mono">{s.total_urls_saved}</td>
                  <td className="py-2 pr-3 font-mono">{s.duplicate_urls_skipped}</td>
                  <td className="py-2 pr-3">{s.status}</td>
                  <td className="py-2 pr-3 flex items-center gap-3">
                    <button
                      onClick={() =>
                        void handleAuthorizedDownload(
                          `/api/admin/maps-research/export?session_id=${encodeURIComponent(s.id)}&format=xlsx`,
                          `google_maps_urls_${s.id}.xlsx`
                        )
                      }
                      className="text-sky-400 hover:underline"
                    >
                      Export
                    </button>
                    <button
                      onClick={() => void handleSessionControl("delete", s.id)}
                      className="text-rose-400 hover:text-rose-300"
                      title="Delete session"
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
