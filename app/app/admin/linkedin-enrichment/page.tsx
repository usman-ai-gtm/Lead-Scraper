"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { LINKEDIN_ENRICHMENT_EXPORT_COLUMNS } from "@/lib/linkedin-exports";
import {
  Database, Upload, Download, Play, Pause, Square, RotateCcw,
  RefreshCw, CheckCircle2, AlertCircle, Lock, ExternalLink,
  Search, Trash2, Users, ArrowLeft, ShieldCheck, Globe, Mail, SlidersHorizontal, X
} from "lucide-react";

function badgeClass(st: string) {
  const s = String(st || "").toLowerCase();
  if (s === "valid" || s === "full" || s === "completed" || s === "connected" || s === "business" || s === "high") {
    return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
  }
  if (s === "running" || s === "processing" || s === "partial" || s === "medium") {
    return "bg-blue-500/20 text-blue-300 border-blue-500/40";
  }
  if (s === "risky" || s === "unknown" || s === "paused" || s === "completed_with_errors" || s === "personal") {
    return "bg-amber-500/20 text-amber-300 border-amber-500/40";
  }
  if (s === "invalid" || s === "failed" || s === "error" || s === "stopped") {
    return "bg-rose-500/20 text-rose-300 border-rose-500/40";
  }
  return "bg-slate-800 text-slate-300 border-white/10";
}

export default function LinkedInProfileEnrichmentPage() {
  const { user, loading: authLoading } = useAuth();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [complianceNotice, setComplianceNotice] = useState("");

  const [batches, setBatches] = useState<any[]>([]);
  const [activeBatch, setActiveBatch] = useState<any>(null);
  const [readySessions, setReadySessions] = useState<any[]>([]);
  const [filtersCatalog, setFiltersCatalog] = useState<any[]>([]);
  const [filterCounts, setFilterCounts] = useState<Record<string, number>>({});
  const [items, setItems] = useState<any[]>([]);
  const [totalFiltered, setTotalFiltered] = useState(0);
  const [logs, setLogs] = useState<any[]>([]);
  const [providers, setProviders] = useState<any[]>([]);
  const [workers, setWorkers] = useState<any[]>([]);

  const [activeFilter, setActiveFilter] = useState("all");
  const [searchText, setSearchText] = useState("");
  const [page, setPage] = useState(1);
  const [viewMode, setViewMode] = useState<"profiles" | "logs">("profiles");
  const [inspectItem, setInspectItem] = useState<any>(null);

  // Import & Creation states
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [uploadName, setUploadName] = useState("");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [pastedUrls, setPastedUrls] = useState("");
  const [batchSize, setBatchSize] = useState(3);

  // Column selection & Export
  const [showColumnPicker, setShowColumnPicker] = useState(false);
  const [selectedFields, setSelectedFields] = useState<string[]>(
    LINKEDIN_ENRICHMENT_EXPORT_COLUMNS.map((c) => c.key)
  );
  const [exportScope, setExportScope] = useState<"filter" | "business_emails" | "verified_emails" | "failed">("filter");

  const [autoRunning, setAutoRunning] = useState(false);
  const autoStopRef = useRef(false);
  const hasLoadedRef = useRef(false);
  const inFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  const selectedBatchRef = useRef<string | null>(null);
  const queryRef = useRef({
    batchId: null as string | null,
    filter: "all",
    search: "",
    page: 1,
  });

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

  const loadWorkspace = async (opts?: { batchId?: string | null; filter?: string; search?: string; page?: number; silent?: boolean }) => {
    const silent = opts?.silent ?? false;
    if (inFlightRef.current && silent) return;
    inFlightRef.current = true;
    if (!silent && !hasLoadedRef.current) {
      setLoading(true);
    } else if (!silent) {
      setRefreshing(true);
    }
    try {
      const next = {
        batchId: opts?.batchId !== undefined ? opts.batchId : selectedBatchRef.current,
        filter: opts?.filter !== undefined ? opts.filter : queryRef.current.filter,
        search: opts?.search !== undefined ? opts.search : queryRef.current.search,
        page: opts?.page !== undefined ? opts.page : queryRef.current.page,
      };
      queryRef.current = next;

      const params = new URLSearchParams();
      if (next.batchId) params.set("batch_id", next.batchId);
      params.set("filter", next.filter);
      params.set("page", String(next.page));
      params.set("limit", "40");
      if (next.search.trim()) params.set("search", next.search.trim());

      const res = await fetch(`/api/admin/linkedin-enrichment/batches?${params.toString()}`, {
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
        if (!silent || !activeBatch) {
          setErrorMsg(data.detail || `Failed to load LinkedIn Enrichment Studio (HTTP ${res.status})`);
        }
        return;
      }
      setErrorMsg("");
      setForbidden(false);
      setComplianceNotice(data.compliance_notice || "");
      setFiltersCatalog(Array.isArray(data.filters_catalog) ? data.filters_catalog : []);
      setBatches(Array.isArray(data.batches) ? data.batches : []);
      setActiveBatch(data.active_batch || null);
      if (data.active_batch?.id) {
        selectedBatchRef.current = data.active_batch.id;
        queryRef.current.batchId = data.active_batch.id;
      }
      setReadySessions(Array.isArray(data.ready_sessions) ? data.ready_sessions : []);
      setSelectedSessionId((prev) => prev || data.ready_sessions?.[0]?.id || "");
      setItems(Array.isArray(data.items) ? data.items : []);
      setTotalFiltered(Number(data.total_filtered || 0));
      setFilterCounts(data.filter_counts || {});
      setLogs(Array.isArray(data.logs) ? data.logs : []);
      setProviders(Array.isArray(data.providers) ? data.providers : []);
      setWorkers(Array.isArray(data.workers) ? data.workers : []);
    } catch (e: any) {
      if (isMountedRef.current && (!silent || !hasLoadedRef.current)) {
        setErrorMsg(e?.message || "Connection error reaching Enrichment Studio");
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
    const hasAccess = isTrueMasterOwner || Boolean((user as any)?.features?.linkedin_profile_enrichment);
    if (!user || !hasAccess) {
      setForbidden(true);
      setLoading(false);
      return;
    }
    setForbidden(false);
    if (!hasLoadedRef.current) {
      hasLoadedRef.current = true;
      const urlParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
      const initialBid = urlParams?.get("batch_id") || null;
      if (initialBid) selectedBatchRef.current = initialBid;
      void loadWorkspace({ batchId: initialBid, silent: false });
    }
  }, [authLoading, user?.id, isTrueMasterOwner]);

  // Controlled silent background sync ONLY while batch is RUNNING (never touches loading spinner)
  const activeBatchStatus = String(activeBatch?.status || "").toUpperCase();
  useEffect(() => {
    const hasAccess = isTrueMasterOwner || Boolean((user as any)?.features?.linkedin_profile_enrichment);
    if (loading || forbidden || !hasAccess) return;
    if (activeBatchStatus !== "RUNNING" && !autoRunning) return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && !document.hidden && !autoRunning) {
        void loadWorkspace({ silent: true });
      }
    }, 10000);
    return () => clearInterval(timer);
  }, [loading, forbidden, isTrueMasterOwner, activeBatchStatus, autoRunning]);

  const handleImportFromSession = async () => {
    if (!selectedSessionId) return;
    setBusy("from_session");
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await fetch("/api/admin/linkedin-enrichment/batches", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({ action: "create_from_session", session_id: selectedSessionId, batch_size: batchSize }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to create enrichment batch");
      selectedBatchRef.current = data.batch.id;
      setSuccessMsg(`Created Enrichment Batch "${data.batch.name}" (${data.batch.total_profiles} profiles).`);
      await loadWorkspace({ batchId: data.batch.id, filter: "all", page: 1 });
    } catch (e: any) {
      setErrorMsg(e?.message || "Import error");
    } finally {
      setBusy(null);
    }
  };

  const handleUploadOrPaste = async () => {
    setBusy("upload");
    setErrorMsg("");
    setSuccessMsg("");
    try {
      let res: Response;
      if (uploadFile) {
        const fd = new FormData();
        fd.append("action", "import_file");
        fd.append("name", uploadName.trim() || uploadFile.name.replace(/\.[^.]+$/, ""));
        fd.append("batch_size", String(batchSize));
        fd.append("file", uploadFile);
        res = await fetch("/api/admin/linkedin-enrichment/batches", {
          method: "POST",
          headers: authHeaders(false),
          body: fd,
        });
      } else {
        res = await fetch("/api/admin/linkedin-enrichment/batches", {
          method: "POST",
          headers: authHeaders(true),
          body: JSON.stringify({
            action: "import_file",
            name: uploadName.trim() || "Pasted LinkedIn Profiles",
            pasted_urls: pastedUrls,
            batch_size: batchSize,
          }),
        });
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to import profile URLs");
      selectedBatchRef.current = data.batch.id;
      setUploadFile(null);
      setPastedUrls("");
      setUploadName("");
      setSuccessMsg(`Imported ${data.batch.total_profiles} LinkedIn profile(s) (${data.batch.duplicate_profiles} duplicates, ${data.batch.invalid_rows} invalid).`);
      await loadWorkspace({ batchId: data.batch.id, filter: "all", page: 1 });
    } catch (e: any) {
      setErrorMsg(e?.message || "Upload failed");
    } finally {
      setBusy(null);
    }
  };

  const runBatchAction = async (action: string, extra: Record<string, any> = {}) => {
    if (!activeBatch?.id) return null;
    setBusy(action);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await fetch("/api/admin/linkedin-enrichment/batches", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({ action, batch_id: activeBatch.id, batch_size: batchSize, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Action ${action} failed`);
      await loadWorkspace({ batchId: activeBatch.id, silent: true });
      return data;
    } catch (e: any) {
      setErrorMsg(e?.message || `Action ${action} failed`);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const handleStartContinuous = async () => {
    if (!activeBatch?.id || autoRunning) return;
    autoStopRef.current = false;
    setAutoRunning(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      let loops = 0;
      while (!autoStopRef.current && loops < 40) {
        loops++;
        const data = await runBatchAction(loops === 1 ? "start" : "process_next_batch", { batch_size: batchSize });
        if (!data?.batch) break;
        const st = String(data.batch.status || "");
        const pending = Number(data.batch.pending_profiles || 0);
        if (pending <= 0 || ["PAUSED", "STOPPED", "COMPLETED", "COMPLETED_WITH_ERRORS", "ERROR"].includes(st)) {
          break;
        }
      }
      setSuccessMsg("LinkedIn Profile Enrichment batch finished cleanly.");
    } finally {
      setAutoRunning(false);
    }
  };

  const handleExport = async (format: "xlsx" | "csv" | "json" | "pdf") => {
    if (!activeBatch?.id) return;
    const params = new URLSearchParams({
      batch_id: activeBatch.id,
      format,
      filter: activeFilter,
      scope: exportScope,
    });
    if (searchText.trim()) params.set("search", searchText.trim());
    if (selectedFields.length > 0 && selectedFields.length < LINKEDIN_ENRICHMENT_EXPORT_COLUMNS.length) {
      params.set("fields", selectedFields.join(","));
    }

    const res = await fetch(`/api/admin/linkedin-enrichment/export?${params.toString()}`, {
      headers: authHeaders(false),
    });
    if (!res.ok) {
      setErrorMsg("Failed to export enriched profiles.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `linkedin_enriched_${activeBatch.id}_${activeFilter}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading || authLoading) {
    return (
      <div className="p-8 text-slate-300 flex items-center gap-3">
        <RefreshCw className="h-5 w-5 animate-spin text-emerald-400" />
        <span>Loading LinkedIn Profile Data Enrichment...</span>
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
            LinkedIn Profile Data Enrichment (Module B) is strictly restricted to the verified Master Owner account.
          </p>
        </div>
      </div>
    );
  }

  const totalP = Number(activeBatch?.total_profiles || 0);
  const doneP = Number(activeBatch?.processed_profiles || 0);
  const pct = totalP > 0 ? Math.min(100, Math.round((doneP / totalP) * 100)) : 0;
  const standardFilters = filtersCatalog.filter((f) => f.group === "STANDARD");
  const combinedFilters = filtersCatalog.filter((f) => f.group === "COMBINED");
  const activeWorker = workers[0] || null;

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-[1650px] mx-auto">
      {/* Header */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-2xl bg-emerald-600/20 border border-emerald-500/40 flex items-center justify-center">
            <Database className="h-6 w-6 text-emerald-400" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-white">LinkedIn Profile Data Enrichment</h1>
              <span className="px-2 py-0.5 rounded bg-purple-500/20 border border-purple-500/30 text-[10px] font-bold text-purple-300">
                MODULE B • OWNER ONLY
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Authorized public metadata enrichment, official company website lookup, source-verified business email extraction & honest MX/provider verification
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/app/admin/linkedin-research"
            className="px-4 py-2 rounded-xl bg-sky-600/20 border border-sky-500/30 hover:bg-sky-600/30 text-xs font-bold text-sky-200 inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Module A: LinkedIn Research Studio</span>
          </Link>
          <button
            type="button"
            onClick={() => void loadWorkspace({ batchId: activeBatch?.id })}
            disabled={refreshing}
            className="px-3 py-2 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} /> {refreshing ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {/* Compliance & Verifier Readiness */}
      <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-[11px] text-slate-300 max-w-3xl">
          <strong className="text-emerald-300">Authorized Enrichment Policy:</strong> {complianceNotice} Missing fields stay empty and unverified emails are never marked as deliverable.
        </div>
        <div className="flex flex-wrap gap-1.5">
          {providers
            .filter((p) => ["serpapi", "serper", "tavily", "exa", "hunter", "zerobounce"].includes(p.provider_key))
            .map((p) => (
              <span
                key={p.provider_key}
                className={`px-2 py-0.5 rounded text-[10px] font-bold border ${badgeClass(
                  p.configured ? p.health_status : "stopped"
                )}`}
              >
                {p.provider_name}: {p.configured ? p.health_status : "NOT CONFIGURED"}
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
            onClick={() => void loadWorkspace({ batchId: selectedBatchRef.current })}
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

      {/* Top Grid: Import & Batch History vs Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* LEFT: Import from Module A Session / Upload CSV-XLSX / Batch Switcher */}
        <div className="lg:col-span-4 space-y-4">
          <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-white">1. Load Profiles to Enrich</h2>

            <div className="space-y-2 rounded-xl bg-[#070b14] border border-white/10 p-3">
              <div className="text-[11px] font-bold text-sky-300">From Module A: LinkedIn Research Studio</div>
              <select
                value={selectedSessionId}
                onChange={(e) => setSelectedSessionId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-[#0d121f] border border-white/10 text-xs text-white"
              >
                <option value="">-- Select Research Session --</option>
                {readySessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.unique_profiles} profiles)
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedSessionId || busy === "from_session"}
                onClick={() => void handleImportFromSession()}
                className="w-full px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-bold text-white disabled:opacity-40"
              >
                {busy === "from_session" ? "Importing..." : "Create Batch from Research Session"}
              </button>
            </div>

            <div className="space-y-2 rounded-xl bg-[#070b14] border border-white/10 p-3">
              <div className="text-[11px] font-bold text-emerald-300">Or Upload CSV / XLSX / Paste Profile URLs</div>
              <input
                value={uploadName}
                onChange={(e) => setUploadName(e.target.value)}
                placeholder="Batch Name (optional)"
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#0d121f] border border-white/10 text-xs text-white"
              />
              <label className="w-full px-3 py-2 rounded-lg border border-dashed border-white/20 bg-[#0d121f] hover:border-emerald-400 text-xs text-slate-300 cursor-pointer flex items-center gap-2 truncate">
                <Upload className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">{uploadFile ? uploadFile.name : "Upload .xlsx, .csv, or .txt"}</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,.txt"
                  className="hidden"
                  onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                />
              </label>
              {!uploadFile && (
                <textarea
                  rows={2}
                  value={pastedUrls}
                  onChange={(e) => setPastedUrls(e.target.value)}
                  placeholder="Or paste linkedin.com/in/... URLs (1 per line)"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#0d121f] border border-white/10 text-xs font-mono text-white"
                />
              )}
              <button
                type="button"
                disabled={busy === "upload" || (!uploadFile && !pastedUrls.trim())}
                onClick={() => void handleUploadOrPaste()}
                className="w-full px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white disabled:opacity-40"
              >
                {busy === "upload" ? "Uploading..." : "Create Enrichment Batch"}
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-white">Enrichment Batches ({batches.length})</h2>
            <div className="space-y-1.5 max-h-64 overflow-y-auto">
              {batches.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    selectedBatchRef.current = b.id;
                    setPage(1);
                    void loadWorkspace({ batchId: b.id, page: 1 });
                  }}
                  className={`w-full text-left p-2.5 rounded-xl border text-xs ${
                    activeBatch?.id === b.id
                      ? "bg-emerald-600/15 border-emerald-500/40 text-white"
                      : "bg-[#070b14] border-white/5 text-slate-300 hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold truncate">{b.name}</span>
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${badgeClass(b.status)}`}>
                      {b.status}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    {b.processed_profiles}/{b.total_profiles} processed • {b.with_email} emails
                  </div>
                </button>
              ))}
              {batches.length === 0 && <p className="text-xs text-slate-500">No LinkedIn enrichment batches yet.</p>}
            </div>
          </div>
        </div>

        {/* RIGHT: Active Batch Controls, Filters, Export & Table */}
        <div className="lg:col-span-8 space-y-4">
          {activeBatch ? (
            <>
              {/* Metrics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
                {[
                  { label: "Total Profiles", val: activeBatch.total_profiles },
                  { label: "Processed", val: activeBatch.processed_profiles },
                  { label: "Pending", val: activeBatch.pending_profiles },
                  { label: "Fully Enriched", val: activeBatch.fully_enriched, accent: "text-emerald-300" },
                  { label: "Partial", val: activeBatch.partially_enriched, accent: "text-sky-300" },
                  { label: "Failed", val: activeBatch.failed_profiles, accent: "text-rose-300" },
                  { label: "Public Emails", val: activeBatch.with_email, accent: "text-emerald-300" },
                  { label: "Verified Valid", val: activeBatch.with_verified_email },
                  { label: "With Website", val: activeBatch.with_website },
                  { label: "With Company", val: activeBatch.with_company },
                  { label: "With Job Title", val: activeBatch.with_title },
                  { label: "Worker State", val: autoRunning ? "PROCESSING" : activeWorker?.status || "IDLE" },
                ].map((m) => (
                  <div key={m.label} className="rounded-xl bg-[#0d121f] border border-white/10 p-2.5">
                    <div className="text-[10px] text-slate-400">{m.label}</div>
                    <div className={`text-sm font-bold mt-0.5 truncate ${m.accent || "text-white"}`}>{m.val}</div>
                  </div>
                ))}
              </div>

              {/* Controls & Exports */}
              <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-white">
                    {activeBatch.name} ({pct}%) — Status:{" "}
                    <span className={`px-2 py-0.5 rounded border text-[10px] ${badgeClass(activeBatch.status)}`}>
                      {activeBatch.status}
                    </span>
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] text-slate-400">Batch Size:</label>
                    <select
                      value={batchSize}
                      onChange={(e) => setBatchSize(Number(e.target.value))}
                      className="px-2 py-1 rounded bg-[#070b14] border border-white/10 text-xs text-white"
                    >
                      <option value={1}>Slow (1)</option>
                      <option value={3}>Balanced (3)</option>
                      <option value={5}>Fast (5)</option>
                    </select>
                  </div>
                </div>

                <div className="h-2 rounded-full bg-[#070b14] overflow-hidden border border-white/10">
                  <div className="h-full bg-gradient-to-r from-emerald-500 to-sky-500 transition-all" style={{ width: `${pct}%` }} />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={autoRunning || Number(activeBatch.pending_profiles || 0) === 0}
                    onClick={() => void handleStartContinuous()}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>{autoRunning ? "Enriching..." : activeBatch.status === "PAUSED" ? "Resume" : "Start Enrichment"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      autoStopRef.current = true;
                      void runBatchAction("pause");
                    }}
                    className="px-3 py-2 rounded-xl bg-amber-600/20 border border-amber-500/30 text-xs font-bold text-amber-300 inline-flex items-center gap-1.5"
                  >
                    <Pause className="h-3.5 w-3.5" /> Pause
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      autoStopRef.current = true;
                      void runBatchAction("stop");
                    }}
                    className="px-3 py-2 rounded-xl bg-rose-600/20 border border-rose-500/30 text-xs font-bold text-rose-300 inline-flex items-center gap-1.5"
                  >
                    <Square className="h-3.5 w-3.5" /> Stop
                  </button>
                  <button
                    type="button"
                    onClick={() => void runBatchAction("retry_failed")}
                    className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Retry Failed
                  </button>
                  <button
                    type="button"
                    disabled={autoRunning || busy === "process_next_batch"}
                    onClick={() => void runBatchAction("process_next_batch")}
                    className="px-3 py-2 rounded-xl bg-sky-600/20 border border-sky-500/30 text-xs font-bold text-sky-300 inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${busy === "process_next_batch" ? "animate-spin" : ""}`} /> Process Next Batch
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void runBatchAction("sync_to_leads", { filter: activeFilter }).then((d) => {
                        if (d) setSuccessMsg(`Synced ${d.inserted} new & ${d.updated} existing leads to Owner Workspace CRM.`);
                      })
                    }
                    className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white ml-auto"
                  >
                    Push to Owner Leads / CRM
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm(`Delete batch "${activeBatch.name}"?`)) {
                        void runBatchAction("delete_batch").then(() => {
                          selectedBatchRef.current = null;
                          void loadWorkspace({ batchId: null });
                        });
                      }
                    }}
                    className="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300"
                    title="Delete batch"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                {/* Export Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-slate-400">Export Scope:</span>
                    <select
                      value={exportScope}
                      onChange={(e) => setExportScope(e.target.value as any)}
                      className="px-2.5 py-1 rounded-lg bg-[#070b14] border border-white/10 text-xs text-white"
                    >
                      <option value="filter">Current Filter ({totalFiltered})</option>
                      <option value="business_emails">Only Public Business Emails</option>
                      <option value="verified_emails">Only Verified Valid Emails</option>
                      <option value="failed">Failed Profiles for Review</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setShowColumnPicker((v) => !v)}
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] text-slate-200 inline-flex items-center gap-1"
                    >
                      <SlidersHorizontal className="h-3 w-3" /> Fields ({selectedFields.length})
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(["xlsx", "csv", "pdf", "json"] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => void handleExport(fmt)}
                        className="px-3 py-1 rounded-lg bg-[#070b14] border border-white/15 hover:border-emerald-400 text-[11px] font-bold text-white uppercase inline-flex items-center gap-1"
                      >
                        <Download className="h-3 w-3" /> {fmt}
                      </button>
                    ))}
                  </div>
                </div>

                {showColumnPicker && (
                  <div className="rounded-xl bg-[#070b14] border border-white/10 p-3 space-y-2">
                    <div className="text-[11px] font-bold text-white">Select Export Columns</div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {LINKEDIN_ENRICHMENT_EXPORT_COLUMNS.map((col) => {
                        const checked = selectedFields.includes(col.key);
                        return (
                          <label key={col.key} className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedFields((prev) =>
                                  prev.includes(col.key) ? prev.filter((x) => x !== col.key) : [...prev, col.key]
                                )
                              }
                            />
                            <span className="truncate">{col.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Filter Bar (Standard + Combined) */}
              <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Database Filters (Single & Combined)
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 top-2" />
                      <input
                        value={searchText}
                        onChange={(e) => setSearchText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void loadWorkspace({ batchId: activeBatch.id, search: searchText, page: 1 });
                        }}
                        placeholder="Search name, company, title, email..."
                        className="pl-8 pr-3 py-1.5 rounded-lg bg-[#070b14] border border-white/10 text-xs text-white w-64"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadWorkspace({ batchId: activeBatch.id, search: searchText, page: 1 })}
                      className="px-3 py-1.5 rounded-lg bg-white/10 text-xs font-bold text-white"
                    >
                      Search
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {standardFilters.map((f) => {
                    const active = activeFilter === f.key;
                    const cnt = filterCounts[f.key] ?? 0;
                    return (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => {
                          setActiveFilter(f.key);
                          setPage(1);
                          void loadWorkspace({ batchId: activeBatch.id, filter: f.key, page: 1 });
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                          active
                            ? "bg-emerald-600/20 border-emerald-500/40 text-white"
                            : "bg-[#070b14] border-white/10 text-slate-400 hover:text-white"
                        }`}
                      >
                        {f.label} <span className="text-slate-300 font-bold">({cnt})</span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/5">
                  <span className="text-[10px] font-bold text-indigo-300 mr-1">Combined:</span>
                  {combinedFilters.map((f) => {
                    const active = activeFilter === f.key;
                    const cnt = filterCounts[f.key] ?? 0;
                    return (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => {
                          setActiveFilter(f.key);
                          setPage(1);
                          void loadWorkspace({ batchId: activeBatch.id, filter: f.key, page: 1 });
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                          active
                            ? "bg-indigo-600/25 border-indigo-500/40 text-white"
                            : "bg-[#070b14] border-white/10 text-slate-400 hover:text-white"
                        }`}
                      >
                        {f.label} <span className="text-indigo-200 font-bold">({cnt})</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* View Mode Switch + Profiles / Logs */}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setViewMode("profiles")}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold border ${
                    viewMode === "profiles" ? "bg-emerald-600/20 border-emerald-500/40 text-white" : "bg-[#0d121f] border-white/10 text-slate-400"
                  }`}
                >
                  Enriched Profiles ({totalFiltered})
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("logs")}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold border ${
                    viewMode === "logs" ? "bg-emerald-600/20 border-emerald-500/40 text-white" : "bg-[#0d121f] border-white/10 text-slate-400"
                  }`}
                >
                  Processing Logs ({logs.length})
                </button>
              </div>

              {viewMode === "profiles" ? (
                <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-2.5">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-slate-400 border-b border-white/10">
                          <th className="py-2 pr-3">Person & LinkedIn URL</th>
                          <th className="py-2 pr-3">Title & Company</th>
                          <th className="py-2 pr-3">Location & Website</th>
                          <th className="py-2 pr-3">Email & Verification</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2">Evidence</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((it) => (
                          <tr key={it.id} className="border-b border-white/5 text-slate-200 align-top">
                            <td className="py-2.5 pr-3">
                              <div className="font-bold text-white">{it.full_name || "Name Not Indexed"}</div>
                              <a
                                href={it.linkedin_url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-[11px] text-sky-400 hover:underline inline-flex items-center gap-1 font-mono"
                              >
                                {it.normalized_profile_key} <ExternalLink className="h-3 w-3" />
                              </a>
                            </td>
                            <td className="py-2.5 pr-3">
                              <div className="font-medium text-slate-200">{it.job_title || it.headline || "—"}</div>
                              <div className="text-[11px] text-slate-400">{it.company_name || "No company listed"}</div>
                            </td>
                            <td className="py-2.5 pr-3">
                              <div className="text-[11px] text-slate-300">{it.location || "—"}</div>
                              {it.company_website ? (
                                <a href={it.company_website} target="_blank" rel="noreferrer" className="text-[11px] text-blue-400 hover:underline">
                                  {it.company_domain || it.company_website}
                                </a>
                              ) : (
                                <span className="text-[11px] text-slate-500">No website</span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3">
                              {it.email ? (
                                <div className="space-y-0.5">
                                  <div className="font-mono text-emerald-300">{it.email}</div>
                                  <div className="flex flex-wrap gap-1">
                                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${badgeClass(it.email_verification_status)}`}>
                                      {it.email_verification_status}
                                    </span>
                                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${badgeClass(it.email_type)}`}>
                                      {it.email_type}
                                    </span>
                                  </div>
                                </div>
                              ) : (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-400 border border-white/10">
                                  Not Found
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${badgeClass(it.enrichment_level)}`}>
                                {it.enrichment_level}
                              </span>
                              <div className="text-[10px] text-slate-500 mt-0.5">Conf: {it.confidence_level}</div>
                            </td>
                            <td className="py-2.5">
                              <button
                                type="button"
                                onClick={() => setInspectItem(it)}
                                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] text-white"
                              >
                                Details
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {items.length === 0 && (
                      <div className="text-xs text-slate-500 py-6 text-center">No profiles match this filter.</div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 space-y-1.5 max-h-[500px] overflow-y-auto font-mono text-[11px]">
                  {logs.map((l) => (
                    <div key={l.id} className="rounded-lg bg-[#070b14] border border-white/10 p-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-emerald-300 font-bold">
                          [{l.event_type}] {l.provider ? `• ${l.provider}` : ""}
                        </span>
                        <span className="text-slate-500">{new Date(l.created_at).toLocaleString()}</span>
                      </div>
                      <div className="text-slate-200 mt-0.5">{l.message}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-12 text-center space-y-2">
              <Database className="h-8 w-8 text-emerald-400 mx-auto" />
              <h2 className="text-base font-bold text-white">No Enrichment Batch Selected</h2>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Import unique LinkedIn profile URLs from Module A (LinkedIn Research Studio) or upload a CSV/XLSX/URL list on the left.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Inspect Provenance Modal */}
      {inspectItem && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-white/15 bg-[#0d121f] p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">{inspectItem.full_name || inspectItem.linkedin_url}</h3>
              <button type="button" onClick={() => setInspectItem(null)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-[11px]">
              <div><strong className="text-slate-400">Profile URL:</strong> <span className="text-sky-300">{inspectItem.linkedin_url}</span></div>
              <div><strong className="text-slate-400">Title:</strong> {inspectItem.job_title || "Not Found"}</div>
              <div><strong className="text-slate-400">Company:</strong> {inspectItem.company_name || "Not Found"}</div>
              <div><strong className="text-slate-400">Location:</strong> {inspectItem.location || "Not Found"}</div>
              <div><strong className="text-slate-400">Website:</strong> {inspectItem.company_website || "Not Found"}</div>
              <div><strong className="text-slate-400">Email:</strong> {inspectItem.email || "Not Found"} ({inspectItem.email_verification_status})</div>
              <div><strong className="text-slate-400">Profile Source:</strong> {inspectItem.profile_source || "—"}</div>
              <div><strong className="text-slate-400">Email Source URL:</strong> {inspectItem.email_source_url || "None"}</div>
              <div><strong className="text-slate-400">On LinkedIn Index:</strong> {inspectItem.email_is_linkedin_public ? "Yes (Verbatim)" : "No (Company Website / Official Source)"}</div>
              <div><strong className="text-slate-400">Provider:</strong> {inspectItem.provider_used || "—"}</div>
            </div>
            {inspectItem.about_summary && (
              <div className="rounded-xl bg-[#070b14] border border-white/10 p-3 text-slate-300">
                <div className="text-[10px] font-bold text-slate-400 mb-1">Summary / Indexed Snippet</div>
                {inspectItem.about_summary}
              </div>
            )}
            <pre className="rounded-xl bg-[#070b14] border border-white/10 p-3 text-[10px] text-slate-300 overflow-x-auto">
              {JSON.stringify(inspectItem.enrichment_sources_json || {}, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
