"use client";

import React, { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  MessageCircle, Lock, RefreshCw, AlertCircle, CheckCircle2, Play, Pause, Square,
  RotateCcw, Copy, Terminal, ExternalLink, Download, Filter, Eye, Users, ShieldCheck,
  Trash2, SlidersHorizontal, X
} from "lucide-react";
import { WaInputTabs } from "@/components/whatsapp-verification/WaInputTabs";
import { WaProvidersPanel } from "@/components/whatsapp-verification/WaProvidersPanel";
import { WaExportModal } from "@/components/whatsapp-verification/WaExportModal";

const ALL_STATUSES = [
  "WHATSAPP_AVAILABLE",
  "WHATSAPP_NOT_AVAILABLE",
  "INVALID_NUMBER",
  "UNKNOWN",
  "VERIFICATION_FAILED",
  "PENDING",
] as const;

function statusBadgeClass(st: string) {
  const s = String(st || "").toUpperCase();
  if (s === "WHATSAPP_AVAILABLE") return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
  if (s === "WHATSAPP_NOT_AVAILABLE") return "bg-rose-500/20 text-rose-300 border-rose-500/40";
  if (s === "INVALID_NUMBER") return "bg-orange-500/20 text-orange-300 border-orange-500/40";
  if (s === "VERIFICATION_FAILED") return "bg-red-500/20 text-red-300 border-red-500/40";
  if (s === "RUNNING" || s === "PROCESSING" || s === "CONNECTED") return "bg-blue-500/20 text-blue-300 border-blue-500/40";
  if (s === "COMPLETED" || s === "READY" || s === "IDLE") return "bg-teal-500/20 text-teal-300 border-teal-500/40";
  if (s === "PAUSED") return "bg-amber-500/20 text-amber-300 border-amber-500/40";
  return "bg-amber-500/20 text-amber-300 border-amber-500/40";
}

function fmtDateTime(raw?: string | null) {
  if (!raw) return "-";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString("en-GB", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function WhatsAppVerificationStudioPage() {
  const { user, loading: authLoading } = useAuth();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const [batches, setBatches] = useState<any[]>([]);
  const [activeBatch, setActiveBatch] = useState<any>(null);
  const [metrics, setMetrics] = useState<{ speed_per_min: number | null; eta_seconds: number | null }>({
    speed_per_min: null,
    eta_seconds: null,
  });
  const [records, setRecords] = useState<any[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 40, total_matching: 0, total_pages: 1 });
  const [facets, setFacets] = useState<{
    countries: string[];
    categories: string[];
    sources: string[];
    sessions: string[];
    files: string[];
  }>({ countries: [], categories: [], sources: [], sessions: [], files: [] });
  const [logs, setLogs] = useState<any[]>([]);
  const [workerStatus, setWorkerStatus] = useState<any>(null);
  const [workerToken, setWorkerToken] = useState("");
  const [localWorkerDir, setLocalWorkerDir] = useState("F:\\LUXURY DASHBOARD\\LUXURY DASHBOARD\\local-maps-agent");
  const [editingWorkerDir, setEditingWorkerDir] = useState(false);
  const [providers, setProviders] = useState<any[]>([]);
  const [sourcesCatalog, setSourcesCatalog] = useState<any>({
    maps_sessions: [],
    enrichment_batches: [],
    leads_summary: { total_leads: 0, leads_with_phone: 0 },
  });
  const [recentSingleTests, setRecentSingleTests] = useState<any[]>([]);

  // Active batch config state
  const [selectedProvider, setSelectedProvider] = useState("e164_numbering_intel");
  const [batchSize, setBatchSize] = useState(10);
  const [concurrencyLimit, setConcurrencyLimit] = useState(2);
  const [requestDelayMs, setRequestDelayMs] = useState(600);

  // 14 Combinable Filters
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [countryFilter, setCountryFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [sourceTypeFilter, setSourceTypeFilter] = useState("");
  const [sessionFilter, setSessionFilter] = useState("");
  const [fileFilter, setFileFilter] = useState("");
  const [dateFromFilter, setDateFromFilter] = useState("");
  const [dateToFilter, setDateToFilter] = useState("");
  const [searchFilter, setSearchFilter] = useState("");
  const [duplicateMode, setDuplicateMode] = useState<"ALL" | "UNIQUE_ONLY" | "DUPLICATES_ONLY">("ALL");
  const [page, setPage] = useState(1);

  // UI sub-views & selection
  const [selectedRecordIds, setSelectedRecordIds] = useState<number[]>([]);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showProviders, setShowProviders] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [inspectRecord, setInspectRecord] = useState<any>(null);
  const [associatedModal, setAssociatedModal] = useState<{ phone: string; records: any[] } | null>(null);

  // Lifecycle guards preventing AuthProvider 3s tick loops
  const hasLoadedRef = useRef(false);
  const inFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  const selectedBatchRef = useRef<string | null>(null);
  const queryRef = useRef<Record<string, string>>({});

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

  const buildQueryParams = (overrides?: Partial<Record<string, any>>) => {
    const cur = {
      batch_id: selectedBatchRef.current || "",
      statuses: selectedStatuses.join(","),
      country: countryFilter,
      business_category: categoryFilter,
      source_type: sourceTypeFilter,
      source_session_id: sessionFilter,
      source_file: fileFilter,
      date_from: dateFromFilter,
      date_to: dateToFilter,
      search: searchFilter,
      duplicate_mode: duplicateMode,
      page: String(page),
      limit: "40",
      ...queryRef.current,
      ...(overrides || {}),
    };
    queryRef.current = cur;
    const sp = new URLSearchParams();
    Object.entries(cur).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v).trim() !== "") {
        sp.set(k, String(v));
      }
    });
    return sp.toString();
  };

  const loadStudio = async (opts?: { batchId?: string | null; overrides?: Record<string, any>; silent?: boolean }) => {
    const silent = opts?.silent ?? false;
    if (inFlightRef.current && silent) return;
    inFlightRef.current = true;
    if (!silent && !hasLoadedRef.current) {
      setLoading(true);
    } else if (!silent) {
      setRefreshing(true);
    }

    try {
      if (opts?.batchId !== undefined) {
        selectedBatchRef.current = opts.batchId;
      }
      const qs = buildQueryParams({
        ...(opts?.batchId !== undefined ? { batch_id: opts.batchId || "" } : {}),
        ...(opts?.overrides || {}),
      });
      const res = await fetch(`/api/admin/whatsapp-verification/batches?${qs}`, {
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
          setErrorMsg(data.detail || `Failed to load WhatsApp Verification Studio (HTTP ${res.status})`);
        }
        return;
      }

      setErrorMsg("");
      setForbidden(false);
      setBatches(Array.isArray(data.batches) ? data.batches : []);
      setActiveBatch(data.active_batch || null);
      if (data.active_batch?.id) {
        selectedBatchRef.current = data.active_batch.id;
        queryRef.current.batch_id = data.active_batch.id;
        if (!silent) {
          setSelectedProvider(data.active_batch.verification_provider || "e164_numbering_intel");
          setBatchSize(Number(data.active_batch.batch_size || 10));
          setConcurrencyLimit(Number(data.active_batch.concurrency_limit || 2));
          setRequestDelayMs(Number(data.active_batch.request_delay_ms || 600));
        }
      }
      setMetrics(data.metrics || { speed_per_min: null, eta_seconds: null });
      setRecords(Array.isArray(data.records) ? data.records : []);
      if (data.pagination) setPagination(data.pagination);
      if (data.facets) setFacets(data.facets);
      setLogs(Array.isArray(data.logs) ? data.logs : []);
      setWorkerStatus(data.worker_status || null);
      if (data.worker_token) setWorkerToken(data.worker_token);
      if (data.local_worker_dir && !editingWorkerDir) setLocalWorkerDir(data.local_worker_dir);
      if (Array.isArray(data.providers)) setProviders(data.providers);
      if (data.sources_catalog) setSourcesCatalog(data.sources_catalog);
      if (Array.isArray(data.recent_single_tests)) setRecentSingleTests(data.recent_single_tests);
    } catch (e: any) {
      if (isMountedRef.current && (!silent || !hasLoadedRef.current)) {
        setErrorMsg(e?.message || "Connection error loading WhatsApp Verification Studio");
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
    };
  }, []);

  // Load ONLY once when auth settles (immune to 3s AuthProvider refreshUser object reference churn)
  useEffect(() => {
    if (authLoading) return;
    if (!user || !isTrueMasterOwner) {
      setForbidden(true);
      setLoading(false);
      return;
    }
    setForbidden(false);
    if (!hasLoadedRef.current) {
      hasLoadedRef.current = true;
      void loadStudio({ silent: false });
    }
  }, [authLoading, user?.id, isTrueMasterOwner]);

  // Controlled silent sync ONLY while batch is actively RUNNING
  const activeBatchStatus = String(activeBatch?.status || "").toUpperCase();
  useEffect(() => {
    if (loading || forbidden || !isTrueMasterOwner) return;
    if (activeBatchStatus !== "RUNNING") return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && !document.hidden) {
        void loadStudio({ silent: true });
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [loading, forbidden, isTrueMasterOwner, activeBatchStatus]);

  const copyText = (txt: string, label: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(txt);
      setSuccessMsg(`${label} copied to clipboard.`);
    }
  };

  const apiOrigin =
    typeof window !== "undefined" ? window.location.origin : "https://lead-scraper-mxs5.vercel.app";
  const setupCommand = `Set-Location "${localWorkerDir}"`;
  const launchCommand = `$env:USMAN_API_BASE="${apiOrigin}"; $env:USMAN_WA_TOKEN="${workerToken}"; node whatsapp-verify-agent.js`;

  const runBatchAction = async (action: string, extra?: Record<string, any>) => {
    if (!activeBatch?.id && !["rotate_worker_token", "save_worker_dir"].includes(action)) {
      setErrorMsg("Select or import a verification batch first.");
      return;
    }
    setBusy(action);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await fetch("/api/admin/whatsapp-verification/batches", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          action,
          batch_id: activeBatch?.id,
          ...(extra || {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.detail || `Action "${action}" failed.`);
        return;
      }
      if (action === "rotate_worker_token") {
        setWorkerToken(data.worker_token || "");
        setWorkerStatus(data.worker_status || null);
        setSuccessMsg("Worker token rotated cleanly. Copy the updated Launch Command before starting.");
        return;
      }
      if (action === "save_worker_dir") {
        setEditingWorkerDir(false);
        setSuccessMsg("PowerShell local worker directory updated.");
        return;
      }
      if (action === "delete_batch") {
        selectedBatchRef.current = null;
        setSuccessMsg("Verification batch deleted.");
        await loadStudio({ batchId: null, silent: false });
        return;
      }
      setSuccessMsg(`Batch action "${action}" applied cleanly.`);
      await loadStudio({ batchId: data.batch?.id || activeBatch?.id, silent: true });
    } catch (e: any) {
      setErrorMsg(e?.message || `Error executing ${action}`);
    } finally {
      setBusy(null);
    }
  };

  const handleOpenAssociated = async (groupKey: string) => {
    try {
      const res = await fetch("/api/admin/whatsapp-verification/batches", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({ action: "associated_businesses", duplicate_group_key: groupKey }),
      });
      const data = await res.json().catch(() => ({}));
      setAssociatedModal({ phone: groupKey, records: data.records || [] });
    } catch {}
  };

  const handleOpenSelectedChats = () => {
    const selectedRows = records.filter((r) => selectedRecordIds.includes(Number(r.id)) && r.wa_me_link);
    if (selectedRows.length === 0) {
      setErrorMsg("No selected rows have valid normalized wa.me links.");
      return;
    }
    if (selectedRows.length > 5 && !window.confirm(`Open ${selectedRows.length} WhatsApp chat tabs in your browser?`)) {
      return;
    }
    selectedRows.slice(0, 10).forEach((r) => {
      window.open(r.wa_me_link, "_blank", "noopener,noreferrer");
    });
  };

  const applyFilters = (overrides: Record<string, any>) => {
    void loadStudio({ overrides: { ...overrides, page: "1" }, silent: false });
  };

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[60vh] text-slate-300 gap-3">
        <RefreshCw className="h-5 w-5 animate-spin text-emerald-400" />
        <span>Loading WhatsApp Number Verification Studio...</span>
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="max-w-xl mx-auto mt-16 rounded-2xl border border-rose-500/30 bg-rose-950/20 p-8 text-center space-y-3">
        <Lock className="h-10 w-10 text-rose-400 mx-auto" />
        <h1 className="text-xl font-bold text-white">Restricted Master Owner Studio</h1>
        <p className="text-sm text-slate-300">
          WhatsApp Number Verification Studio is permanently locked to the verified Master Owner account.
        </p>
      </div>
    );
  }

  const totalCount = Number(activeBatch?.total_records || 0);
  const processedCount = Number(activeBatch?.processed_count || 0);
  const progressPct = totalCount > 0 ? Math.min(100, Math.round((processedCount / totalCount) * 100)) : 0;

  return (
    <div className="p-4 md:p-6 max-w-[1600px] mx-auto space-y-5 text-slate-100">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-emerald-300 font-semibold mb-1">
            <Lock className="h-3.5 w-3.5" /> Master Owner Exclusive • Honest Contact & Verification Intelligence
          </div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
            <MessageCircle className="h-6 w-6 text-emerald-400" />
            WhatsApp Number Verification Studio
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Multi-source business phone ingestion (Google Maps Research, Business Enrichment, XLSX/CSV, Manual), strict E.164 normalization, duplicate relationship tracking, local-worker verification, click-to-chat wa.me links, and 7-scope exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowProviders((p) => !p)}
            className="px-3 py-2 rounded-xl border border-white/10 bg-slate-900 hover:bg-white/5 text-xs font-semibold flex items-center gap-1.5"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-400" />
            {showProviders ? "Hide Providers" : "Provider Config & Docs"}
          </button>
          <button
            type="button"
            onClick={() => setShowLogs((p) => !p)}
            className="px-3 py-2 rounded-xl border border-white/10 bg-slate-900 hover:bg-white/5 text-xs font-semibold flex items-center gap-1.5"
          >
            <Terminal className="h-3.5 w-3.5 text-blue-400" /> Logs ({logs.length})
          </button>
          <button
            type="button"
            onClick={() => setShowExportModal(true)}
            disabled={!activeBatch}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1.5 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" /> Export XLSX / CSV
          </button>
          <button
            type="button"
            onClick={() => void loadStudio({ silent: false })}
            disabled={refreshing}
            className="px-3 py-2 rounded-xl border border-white/10 bg-slate-900 hover:bg-white/5 text-xs font-semibold flex items-center gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {/* Honest Platform Capability Notice */}
      <div className="rounded-xl border border-amber-500/25 bg-amber-950/20 px-4 py-2.5 text-xs text-amber-200/95 flex items-start gap-2.5">
        <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
        <div>
          <strong>Compliance & Honest Evidence Policy:</strong> Meta deprecated On-Premises <code>/v1/contacts</code> on Oct 23, 2025. Official Cloud API & Twilio Lookup v2 do not permit silent registration lookup for arbitrary third-party consumer numbers without sending paid template messages. This studio <strong>never fakes registered statuses, never scrapes WhatsApp Web, and never sends probing messages</strong>: unproven valid numbers are marked <code>UNKNOWN</code>.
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
            onClick={() => void loadStudio({ silent: false })}
            className="px-3 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-xs font-bold text-rose-100 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button type="button" onClick={() => setSuccessMsg("")} className="text-emerald-300 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showProviders && (
        <WaProvidersPanel
          providers={providers}
          authHeaders={authHeaders}
          onUpdated={(next, msg) => {
            setProviders(next);
            setSuccessMsg(msg);
          }}
          onError={(m) => setErrorMsg(m)}
        />
      )}

      {/* Three Data Input Sources + Owner Test Mode */}
      <WaInputTabs
        authHeaders={authHeaders}
        batches={batches}
        providers={providers}
        sourcesCatalog={sourcesCatalog}
        recentSingleTests={recentSingleTests}
        selectedProvider={selectedProvider}
        onImported={async (bid, msg) => {
          setSuccessMsg(msg);
          await loadStudio({ batchId: bid || selectedBatchRef.current, silent: false });
        }}
        onError={(m) => setErrorMsg(m)}
        onRefreshSingleTests={async () => {
          await loadStudio({ silent: true });
        }}
      />

      {/* Local Windows Worker Connection Panel */}
      <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Terminal className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-white">Local Windows Verification Worker</h2>
            <span
              className={`px-2 py-0.5 rounded-full border text-[11px] font-bold ${statusBadgeClass(
                workerStatus?.effective_status || "DISCONNECTED"
              )}`}
            >
              {workerStatus?.effective_status || "DISCONNECTED"}
            </span>
            {workerStatus?.last_heartbeat_at && (
              <span className="text-[11px] text-slate-400">
                Last Heartbeat: {fmtDateTime(workerStatus.last_heartbeat_at)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void runBatchAction("rotate_worker_token")}
            disabled={busy === "rotate_worker_token"}
            className="px-2.5 py-1 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-[11px] text-rose-200 font-semibold"
          >
            Rotate / Revoke Worker Token
          </button>
        </div>

        <p className="text-[11px] text-slate-400">
          Your computer and local worker must stay ON and connected to process queued batches. No tokens are printed inside server logs; paste these 2 PowerShell commands in order:
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-xl border border-white/10 bg-slate-950/70 p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-300">1. PowerShell Directory Setup Command</span>
              <button
                type="button"
                onClick={() => setEditingWorkerDir((v) => !v)}
                className="text-blue-300 hover:underline"
              >
                {editingWorkerDir ? "Cancel" : "Change Path"}
              </button>
            </div>
            {editingWorkerDir ? (
              <div className="flex gap-2">
                <input
                  value={localWorkerDir}
                  onChange={(e) => setLocalWorkerDir(e.target.value)}
                  className="flex-1 rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => void runBatchAction("save_worker_dir", { local_worker_dir: localWorkerDir })}
                  className="px-3 py-1 rounded-lg bg-blue-600 text-xs font-bold text-white"
                >
                  Save
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <code className="text-[11px] font-mono text-slate-300 truncate">{setupCommand}</code>
                <button
                  type="button"
                  onClick={() => copyText(setupCommand, "Setup Command")}
                  className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-semibold shrink-0 flex items-center gap-1"
                >
                  <Copy className="h-3 w-3" /> Copy PowerShell Setup Command
                </button>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-white/10 bg-slate-950/70 p-3 space-y-2">
            <div className="text-[11px] font-semibold text-slate-300">2. Launch Verification Worker Command</div>
            <div className="flex items-center justify-between gap-2">
              <code className="text-[11px] font-mono text-emerald-300/80 truncate">
                {`$env:USMAN_API_BASE="${apiOrigin}"; $env:USMAN_WA_TOKEN="<masked>"; node whatsapp-verify-agent.js`}
              </code>
              <button
                type="button"
                onClick={() => copyText(launchCommand, "Launch Command")}
                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-bold text-white shrink-0 flex items-center gap-1"
              >
                <Copy className="h-3 w-3" /> Copy Launch Command
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Batch Switcher + 8 Required KPI Cards + Job Controls */}
      {batches.length > 0 && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={activeBatch?.id || ""}
                  onChange={(e) => void loadStudio({ batchId: e.target.value, overrides: { page: "1" }, silent: false })}
                  className="rounded-xl bg-slate-950 border border-white/15 px-3 py-2 text-xs font-semibold text-white min-w-[260px]"
                >
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} [{b.status}] ({b.processed_count}/{b.total_records})
                    </option>
                  ))}
                </select>
                {activeBatch && (
                  <span className={`px-2.5 py-1 rounded-full border text-xs font-bold ${statusBadgeClass(activeBatch.status)}`}>
                    {activeBatch.status}
                  </span>
                )}
              </div>

              {/* Execution Controls */}
              {activeBatch && (
                <div className="flex flex-wrap items-center gap-2">
                  {activeBatch.status !== "RUNNING" ? (
                    <button
                      type="button"
                      onClick={() => void runBatchAction(activeBatch.status === "PAUSED" ? "resume" : "start", { verification_provider: selectedProvider })}
                      disabled={Boolean(busy)}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1.5"
                    >
                      <Play className="h-3.5 w-3.5" /> {activeBatch.status === "PAUSED" ? "Resume" : "Start Verification"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void runBatchAction("pause")}
                      disabled={Boolean(busy)}
                      className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs font-bold text-white flex items-center gap-1.5"
                    >
                      <Pause className="h-3.5 w-3.5" /> Pause
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void runBatchAction("stop")}
                    disabled={Boolean(busy)}
                    className="px-3 py-2 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/30 text-xs font-bold text-rose-200 flex items-center gap-1.5"
                  >
                    <Square className="h-3.5 w-3.5" /> Stop
                  </button>
                  <button
                    type="button"
                    onClick={() => void runBatchAction("verify_all_pending", { verification_provider: selectedProvider })}
                    disabled={Boolean(busy)}
                    className="px-3 py-2 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-xs font-bold text-blue-200"
                  >
                    Verify All Pending
                  </button>
                  <button
                    type="button"
                    onClick={() => void runBatchAction("retry_failed")}
                    disabled={Boolean(busy) || Number(activeBatch.verification_failed_count || 0) === 0}
                    className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold disabled:opacity-40 flex items-center gap-1"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Retry Failed ({activeBatch.verification_failed_count || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => void runBatchAction("retry_unknown")}
                    disabled={Boolean(busy) || Number(activeBatch.unknown_count || 0) === 0}
                    className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold disabled:opacity-40 flex items-center gap-1"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Retry Unknown ({activeBatch.unknown_count || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Delete batch "${activeBatch.name}" and its verification rows? Original Google Maps & Enrichment records will NOT be affected.`)) {
                        void runBatchAction("delete_batch");
                      }
                    }}
                    className="p-2 rounded-xl border border-rose-500/20 text-rose-300 hover:bg-rose-500/10"
                    title="Delete Verification Batch Only"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {activeBatch?.status === "RUNNING" && !workerStatus?.is_live_connected && (
              <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs text-blue-200">
                Batch is marked <strong>RUNNING</strong> and queued cleanly. Paste & run the 2 PowerShell commands above on your Windows PC so the local worker claims and processes these records.
              </div>
            )}

            {/* Batch Processing Parameters */}
            {activeBatch && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 items-end bg-slate-950/60 border border-white/10 rounded-xl p-3 text-xs">
                <div className="col-span-2 sm:col-span-1">
                  <label className="text-[11px] text-slate-400 block mb-1">Provider</label>
                  <select
                    value={selectedProvider}
                    onChange={(e) => setSelectedProvider(e.target.value)}
                    className="w-full rounded-lg bg-slate-900 border border-white/10 px-2 py-1.5 text-xs"
                  >
                    {providers.map((p) => (
                      <option key={p.provider_key} value={p.provider_key}>
                        {p.provider_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Batch Size (1-25)</label>
                  <input
                    type="number"
                    min={1}
                    max={25}
                    value={batchSize}
                    onChange={(e) => setBatchSize(Number(e.target.value))}
                    className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Concurrency (1-5)</label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={concurrencyLimit}
                    onChange={(e) => setConcurrencyLimit(Number(e.target.value))}
                    className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Delay (ms)</label>
                  <input
                    type="number"
                    min={150}
                    max={10000}
                    value={requestDelayMs}
                    onChange={(e) => setRequestDelayMs(Number(e.target.value))}
                    className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void runBatchAction("update_settings", {
                      verification_provider: selectedProvider,
                      batch_size: batchSize,
                      concurrency_limit: concurrencyLimit,
                      request_delay_ms: requestDelayMs,
                    })
                  }
                  className="py-1.5 px-3 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 font-semibold text-xs"
                >
                  Apply Settings
                </button>
              </div>
            )}

            {/* 8 Required Dashboard KPI Stat Cards */}
            {activeBatch && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
                  {[
                    ["Total Imported Numbers", activeBatch.total_records, "text-white"],
                    ["WhatsApp Available", activeBatch.whatsapp_available_count, "text-emerald-300"],
                    ["WhatsApp Not Available", activeBatch.whatsapp_not_available_count, "text-rose-300"],
                    ["Invalid Numbers", activeBatch.invalid_number_count, "text-orange-300"],
                    ["Unknown", activeBatch.unknown_count, "text-amber-300"],
                    ["Verification Failed", activeBatch.verification_failed_count, "text-red-300"],
                    ["Pending", activeBatch.pending_count, "text-blue-300"],
                    ["Successfully Processed", activeBatch.processed_count, "text-teal-300"],
                  ].map(([label, val, colorCls]) => (
                    <div key={String(label)} className="rounded-xl border border-white/10 bg-slate-950/60 p-3">
                      <div className="text-[11px] text-slate-400 leading-tight">{label}</div>
                      <div className={`text-xl font-bold mt-1 ${colorCls}`}>{val ?? 0}</div>
                    </div>
                  ))}
                </div>

                {/* Progress & Honest Telemetry Row */}
                <div className="space-y-1.5">
                  <div className="w-full h-2.5 rounded-full bg-slate-950 overflow-hidden border border-white/10">
                    <div className="h-full bg-emerald-500 transition-all duration-300" style={{ width: `${progressPct}%` }} />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span>
                      Progress: <strong className="text-white">{progressPct}%</strong> ({processedCount}/{totalCount}) • Duplicates Detected: <strong className="text-amber-300">{activeBatch.duplicate_records || 0}</strong>
                      {activeBatch.current_phone ? ` • Current: ${activeBatch.current_phone}` : ""}
                    </span>
                    <span>
                      Speed: <strong className="text-slate-200">{metrics.speed_per_min !== null ? `${metrics.speed_per_min}/min` : "Not running / unmeasured"}</strong> • ETA:{" "}
                      <strong className="text-slate-200">
                        {metrics.eta_seconds !== null ? `~${Math.ceil(metrics.eta_seconds / 60)} min` : "N/A"}
                      </strong>{" "}
                      • Last Verified: <strong className="text-slate-200">{fmtDateTime(activeBatch.last_successful_at)}</strong>
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>

          {showLogs && (
            <div className="rounded-2xl border border-white/10 bg-slate-950/90 p-4 space-y-2 max-h-64 overflow-y-auto text-xs">
              <div className="font-bold text-slate-200">Verification Execution & Audit Logs</div>
              {logs.length === 0 ? (
                <div className="text-slate-500">No execution logs yet.</div>
              ) : (
                logs.map((l) => (
                  <div key={l.id} className="flex items-start justify-between gap-2 border-b border-white/5 pb-1.5 text-[11px]">
                    <span className="text-slate-300">
                      <span className="font-mono text-blue-300 mr-2">[{l.event_type}]</span>
                      {l.message}
                    </span>
                    <span className="text-slate-500 shrink-0">{fmtDateTime(l.created_at)}</span>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 14-Filter Combinable Bar */}
          {activeBatch && (
            <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                  <Filter className="h-3.5 w-3.5 text-emerald-400" /> Combined Filters ({pagination.total_matching} matching rows)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedRecordIds.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => void runBatchAction("verify_selected", { record_ids: selectedRecordIds })}
                        className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white"
                      >
                        Verify Selected ({selectedRecordIds.length})
                      </button>
                      <button
                        type="button"
                        onClick={handleOpenSelectedChats}
                        className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1"
                      >
                        Open Selected Chats <ExternalLink className="h-3 w-3" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedStatuses([]);
                      setCountryFilter("");
                      setCategoryFilter("");
                      setSourceTypeFilter("");
                      setSessionFilter("");
                      setFileFilter("");
                      setDateFromFilter("");
                      setDateToFilter("");
                      setSearchFilter("");
                      setDuplicateMode("ALL");
                      applyFilters({
                        statuses: "",
                        country: "",
                        business_category: "",
                        source_type: "",
                        source_session_id: "",
                        source_file: "",
                        date_from: "",
                        date_to: "",
                        search: "",
                        duplicate_mode: "ALL",
                      });
                    }}
                    className="px-2.5 py-1 rounded-lg border border-white/10 text-[11px] text-slate-300 hover:bg-white/5"
                  >
                    Reset Filters
                  </button>
                </div>
              </div>

              {/* Multi-Status Filter Pills */}
              <div className="flex flex-wrap gap-1.5">
                {ALL_STATUSES.map((st) => {
                  const active = selectedStatuses.includes(st);
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => {
                        const next = active ? selectedStatuses.filter((x) => x !== st) : [...selectedStatuses, st];
                        setSelectedStatuses(next);
                        applyFilters({ statuses: next.join(",") });
                      }}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                        active ? statusBadgeClass(st) : "bg-slate-950/60 border-white/10 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {st}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
                <input
                  value={searchFilter}
                  onChange={(e) => {
                    const v = e.target.value;
                    setSearchFilter(v);
                    applyFilters({ search: v });
                  }}
                  placeholder="Business Name / Phone..."
                  className="col-span-2 rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs"
                />
                <select
                  value={countryFilter}
                  onChange={(e) => { setCountryFilter(e.target.value); applyFilters({ country: e.target.value }); }}
                  className="rounded-lg bg-slate-950 border border-white/10 px-2 py-1.5 text-xs"
                >
                  <option value="">All Countries</option>
                  {facets.countries.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <select
                  value={categoryFilter}
                  onChange={(e) => { setCategoryFilter(e.target.value); applyFilters({ business_category: e.target.value }); }}
                  className="rounded-lg bg-slate-950 border border-white/10 px-2 py-1.5 text-xs"
                >
                  <option value="">All Categories</option>
                  {facets.categories.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <select
                  value={sourceTypeFilter}
                  onChange={(e) => { setSourceTypeFilter(e.target.value); applyFilters({ source_type: e.target.value }); }}
                  className="rounded-lg bg-slate-950 border border-white/10 px-2 py-1.5 text-xs"
                >
                  <option value="">All Data Sources</option>
                  {facets.sources.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <select
                  value={sessionFilter}
                  onChange={(e) => { setSessionFilter(e.target.value); applyFilters({ source_session_id: e.target.value }); }}
                  className="rounded-lg bg-slate-950 border border-white/10 px-2 py-1.5 text-xs"
                >
                  <option value="">All Maps Sessions</option>
                  {facets.sessions.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <select
                  value={fileFilter}
                  onChange={(e) => { setFileFilter(e.target.value); applyFilters({ source_file: e.target.value }); }}
                  className="rounded-lg bg-slate-950 border border-white/10 px-2 py-1.5 text-xs"
                >
                  <option value="">All Files / Batches</option>
                  {facets.files.map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
                <select
                  value={duplicateMode}
                  onChange={(e) => {
                    const v = e.target.value as any;
                    setDuplicateMode(v);
                    applyFilters({ duplicate_mode: v });
                  }}
                  className="rounded-lg bg-slate-950 border border-white/10 px-2 py-1.5 text-xs"
                >
                  <option value="ALL">Unique + Duplicates</option>
                  <option value="UNIQUE_ONLY">Unique Numbers Only</option>
                  <option value="DUPLICATES_ONLY">Shared Duplicates Only</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                <span>Date Verified Range:</span>
                <input
                  type="date"
                  value={dateFromFilter}
                  onChange={(e) => { setDateFromFilter(e.target.value); applyFilters({ date_from: e.target.value }); }}
                  className="rounded-lg bg-slate-950 border border-white/10 px-2 py-1 text-slate-200"
                />
                <span>to</span>
                <input
                  type="date"
                  value={dateToFilter}
                  onChange={(e) => { setDateToFilter(e.target.value); applyFilters({ date_to: e.target.value }); }}
                  className="rounded-lg bg-slate-950 border border-white/10 px-2 py-1 text-slate-200"
                />
              </div>

              {/* Records Table */}
              <div className="overflow-x-auto rounded-xl border border-white/10">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950 text-slate-400 border-b border-white/10">
                    <tr>
                      <th className="p-2.5 w-8">
                        <input
                          type="checkbox"
                          checked={records.length > 0 && selectedRecordIds.length === records.length}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedRecordIds(records.map((r) => Number(r.id)));
                            else setSelectedRecordIds([]);
                          }}
                        />
                      </th>
                      <th className="p-2.5">Business & Source</th>
                      <th className="p-2.5">Phone (Original / E.164)</th>
                      <th className="p-2.5">Verification Status & Evidence</th>
                      <th className="p-2.5">Direct WhatsApp Chat</th>
                      <th className="p-2.5">Business Profile & Picture</th>
                      <th className="p-2.5">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 bg-slate-950/40">
                    {records.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-6 text-center text-slate-500">
                          No records match the current filters.
                        </td>
                      </tr>
                    ) : (
                      records.map((rec) => {
                        const sharedCnt = Number(rec.associated_business_count || 1);
                        return (
                          <tr key={rec.id} className="hover:bg-white/5 align-top">
                            <td className="p-2.5">
                              <input
                                type="checkbox"
                                checked={selectedRecordIds.includes(Number(rec.id))}
                                onChange={(e) => {
                                  const id = Number(rec.id);
                                  if (e.target.checked) setSelectedRecordIds((p) => [...p, id]);
                                  else setSelectedRecordIds((p) => p.filter((x) => x !== id));
                                }}
                              />
                            </td>
                            <td className="p-2.5 space-y-1 max-w-[240px]">
                              <div className="font-semibold text-white truncate">{rec.business_name || "(No Business Name)"}</div>
                              <div className="text-[11px] text-slate-400 truncate">
                                {[rec.business_category, rec.location, rec.country].filter(Boolean).join(" • ") || "-"}
                              </div>
                              <div className="flex flex-wrap gap-1">
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-slate-300 border border-white/10">
                                  {rec.source_type}
                                </span>
                                {sharedCnt > 1 && rec.duplicate_group_key && (
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenAssociated(rec.duplicate_group_key)}
                                    className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 flex items-center gap-1 hover:bg-amber-500/25"
                                  >
                                    <Users className="h-2.5 w-2.5" /> {sharedCnt} businesses
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="p-2.5 space-y-1 font-mono text-[11px]">
                              <div className="text-slate-400">Raw: {rec.original_phone}</div>
                              <div className={rec.normalized_phone ? "text-emerald-300 font-bold" : "text-orange-300"}>
                                {rec.normalized_phone || "Not Normalized"}
                              </div>
                              {rec.normalized_phone && (
                                <button
                                  type="button"
                                  onClick={() => copyText(rec.normalized_phone, "Phone Number")}
                                  className="text-[10px] text-slate-400 hover:text-white inline-flex items-center gap-1"
                                >
                                  <Copy className="h-2.5 w-2.5" /> Copy Number
                                </button>
                              )}
                            </td>
                            <td className="p-2.5 space-y-1 max-w-[260px]">
                              <span className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-bold ${statusBadgeClass(rec.whatsapp_status)}`}>
                                {rec.whatsapp_status}
                              </span>
                              <div className="text-[11px] text-slate-300">{rec.verification_method || rec.confidence_classification || "Queued"}</div>
                              {(rec.error_details || rec.number_validation_error) && (
                                <div className="text-[10px] text-slate-400 line-clamp-2">
                                  {rec.error_details || rec.number_validation_error}
                                </div>
                              )}
                            </td>
                            <td className="p-2.5 space-y-1">
                              {rec.wa_me_link ? (
                                <div className="flex flex-col gap-1 items-start">
                                  <a
                                    href={rec.wa_me_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-[11px] text-emerald-200 font-semibold inline-flex items-center gap-1"
                                  >
                                    Open WhatsApp Chat <ExternalLink className="h-3 w-3" />
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() => copyText(rec.wa_me_link, "WhatsApp Link")}
                                    className="text-[10px] text-slate-400 hover:text-white inline-flex items-center gap-1"
                                  >
                                    <Copy className="h-2.5 w-2.5" /> Copy Link
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[11px] text-slate-500">No link (invalid)</span>
                              )}
                            </td>
                            <td className="p-2.5 max-w-[210px] text-[11px] space-y-1">
                              {rec.wa_business_display_name && (
                                <div className="text-emerald-300 font-semibold">{rec.wa_business_display_name}</div>
                              )}
                              {rec.wa_profile_picture_url ? (
                                <a href={rec.wa_profile_picture_url} target="_blank" rel="noopener noreferrer" className="text-blue-300 underline">
                                  Authorized Business Picture
                                </a>
                              ) : (
                                <span className="text-slate-400 text-[10px]">
                                  {rec.wa_profile_picture_status || "Profile Picture Not Available Through Authorized Sources."}
                                </span>
                              )}
                            </td>
                            <td className="p-2.5">
                              <button
                                type="button"
                                onClick={() => setInspectRecord(rec)}
                                className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 inline-flex items-center gap-1"
                              >
                                <Eye className="h-3 w-3" /> Inspect
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
                <span>
                  Page {pagination.page} of {pagination.total_pages} ({pagination.total_matching} records)
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={pagination.page <= 1}
                    onClick={() => {
                      const nextP = Math.max(1, pagination.page - 1);
                      setPage(nextP);
                      void loadStudio({ overrides: { page: String(nextP) }, silent: false });
                    }}
                    className="px-3 py-1 rounded-lg border border-white/10 bg-slate-950 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={pagination.page >= pagination.total_pages}
                    onClick={() => {
                      const nextP = Math.min(pagination.total_pages, pagination.page + 1);
                      setPage(nextP);
                      void loadStudio({ overrides: { page: String(nextP) }, silent: false });
                    }}
                    className="px-3 py-1 rounded-lg border border-white/10 bg-slate-950 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Associated Businesses Modal */}
      {associatedModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-white/15 bg-slate-900 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                Associated Businesses Sharing {associatedModal.phone} ({associatedModal.records.length})
              </h3>
              <button type="button" onClick={() => setAssociatedModal(null)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-white/10 text-xs">
              {associatedModal.records.map((r) => (
                <div key={r.id} className="py-2.5 space-y-0.5">
                  <div className="font-semibold text-white">{r.business_name || "(Unnamed)"}</div>
                  <div className="text-slate-400">{[r.business_category, r.location, r.country].filter(Boolean).join(" • ")}</div>
                  <div className="text-[11px] text-slate-400">
                    Source: {r.source_type} • Batch {r.batch_id} • Raw: {r.original_phone}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Inspect Full Record Modal */}
      {inspectRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-white/15 bg-slate-900 p-5 space-y-3 max-h-[85vh] overflow-y-auto text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">{inspectRecord.business_name || inspectRecord.original_phone}</h3>
              <button type="button" onClick={() => setInspectRecord(null)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 bg-slate-950/70 rounded-xl p-3 border border-white/10">
              <div><span className="text-slate-400">Status:</span> <strong className="text-white">{inspectRecord.whatsapp_status}</strong></div>
              <div><span className="text-slate-400">Normalized E.164:</span> <strong className="text-emerald-300 font-mono">{inspectRecord.normalized_phone || "None"}</strong></div>
              <div><span className="text-slate-400">Provider:</span> {inspectRecord.verification_provider || "-"}</div>
              <div><span className="text-slate-400">Verified At:</span> {fmtDateTime(inspectRecord.verified_at)}</div>
              <div><span className="text-slate-400">Website:</span> {inspectRecord.website || "-"}</div>
              <div><span className="text-slate-400">Email:</span> {inspectRecord.business_email || "-"}</div>
              <div className="col-span-2"><span className="text-slate-400">Google Maps URL:</span> {inspectRecord.google_maps_url || "-"}</div>
              <div className="col-span-2"><span className="text-slate-400">LinkedIn URL:</span> {inspectRecord.linkedin_profile_url || "-"}</div>
              <div className="col-span-2"><span className="text-slate-400">Profile Picture:</span> {inspectRecord.wa_profile_picture_url || inspectRecord.wa_profile_picture_status}</div>
            </div>
            <div>
              <div className="font-semibold text-slate-300 mb-1">Provider Evidence & Trace JSON</div>
              <pre className="rounded-xl bg-slate-950 border border-white/10 p-3 text-[11px] font-mono text-slate-300 overflow-x-auto">
                {JSON.stringify(inspectRecord.verification_evidence_json || {}, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}

      <WaExportModal
        open={showExportModal}
        onClose={() => setShowExportModal(false)}
        batchId={activeBatch?.id || null}
        selectedRecordIds={selectedRecordIds}
        authHeaders={authHeaders}
        onError={(m) => setErrorMsg(m)}
      />
    </div>
  );
}
