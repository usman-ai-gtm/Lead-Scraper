"use client";

import React, { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  Briefcase, Lock, RefreshCw, AlertCircle, CheckCircle2, Play, Pause, Square,
  Download, Search, Globe, Mail, Phone, ExternalLink, Eye, Trash2, Terminal, X
} from "lucide-react";
import {
  BUYER_CATEGORIES,
  BUYER_CATEGORY_DESCRIPTIONS,
  PAKISTAN_CITIES,
  INTERNATIONAL_COUNTRIES,
  BUYER_CRM_STAGES,
  QUALIFICATION_TYPES,
} from "@/lib/buyer-discovery-constants";
import { BuyerDetailDrawer } from "@/components/buyer-discovery/BuyerDetailDrawer";

function stageBadge(stage: string) {
  const s = String(stage || "New");
  if (["Interested", "Meeting Scheduled", "Negotiation", "Offer Received"].includes(s)) {
    return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
  }
  if (["Contacted", "Email Sent", "Follow-up Required"].includes(s)) {
    return "bg-blue-500/20 text-blue-300 border-blue-500/40";
  }
  if (["Not Interested", "Wrong Contact", "Closed"].includes(s)) {
    return "bg-rose-500/20 text-rose-300 border-rose-500/40";
  }
  return "bg-slate-800 text-slate-300 border-white/10";
}

export default function SoftwareBuyerDiscoveryPage() {
  const { user, loading: authLoading } = useAuth();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [runningSteps, setRunningSteps] = useState(false);
  const [stepBanner, setStepBanner] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const [stats, setStats] = useState<any>({});
  const [jobs, setJobs] = useState<any[]>([]);
  const [activeJob, setActiveJob] = useState<any>(null);
  const [providers, setProviders] = useState<any[]>([]);
  const [prospects, setProspects] = useState<any[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 40, total_matching: 0, total_pages: 1 });
  const [logs, setLogs] = useState<any[]>([]);

  // Search Builder Controls
  const [geoMode, setGeoMode] = useState<"PAKISTAN" | "PAKISTAN_CITY" | "INTERNATIONAL" | "WORLDWIDE">("PAKISTAN");
  const [targetCity, setTargetCity] = useState<string>("Lahore");
  const [customCity, setCustomCity] = useState("");
  const [targetCountry, setTargetCountry] = useState("United States");
  const [buyerCategory, setBuyerCategory] = useState<string>(BUYER_CATEGORIES[0]);
  const [customQuery, setCustomQuery] = useState("");
  const [resultsLimit, setResultsLimit] = useState(12);
  const [isRecurring, setIsRecurring] = useState(false);
  const [scheduleIntervalHours, setScheduleIntervalHours] = useState(24);

  // Filters
  const [searchFilter, setSearchFilter] = useState("");
  const [geoFilter, setGeoFilter] = useState("");
  const [qualFilter, setQualFilter] = useState("");
  const [crmFilter, setCrmFilter] = useState("");
  const [hasPhoneFilter, setHasPhoneFilter] = useState(false);
  const [hasEmailFilter, setHasEmailFilter] = useState(false);
  const [page, setPage] = useState(1);

  // Selection, Export & Detail Drawer
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportScope, setExportScope] = useState("all");
  const [exportFormat, setExportFormat] = useState<"csv" | "xlsx" | "pdf">("xlsx");
  const [exporting, setExporting] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [detailDrawer, setDetailDrawer] = useState<any>(null);

  const hasLoadedRef = useRef(false);
  const inFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  const stopRunnerRef = useRef(false);
  const queryRef = useRef<Record<string, string>>({});

  const isTrueMasterOwner =
    user?.role === "SUPER_ADMIN" ||
    (user as any)?.account_type === "MASTER_OWNER" ||
    String((user as any)?.plan || "").toUpperCase() === "OWNER_LIFETIME";
  const hasStudioAccess = isTrueMasterOwner || Boolean((user as any)?.features?.software_buyer_discovery);

  const getToken = () => (typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "");
  const authHeaders = (json = true): Record<string, string> => ({
    ...(json ? { "Content-Type": "application/json" } : {}),
    Authorization: `Bearer ${getToken()}`,
  });

  const buildQs = (overrides?: Record<string, string>) => {
    const cur = {
      search: searchFilter,
      geography_scope: geoFilter,
      qualification_type: qualFilter,
      crm_status: crmFilter,
      has_phone: hasPhoneFilter ? "true" : "",
      has_email: hasEmailFilter ? "true" : "",
      page: String(page),
      limit: "40",
      ...queryRef.current,
      ...(overrides || {}),
    };
    queryRef.current = cur;
    const sp = new URLSearchParams();
    Object.entries(cur).forEach(([k, v]) => {
      if (v && String(v).trim() !== "") sp.set(k, String(v));
    });
    return sp.toString();
  };

  const loadWorkspace = async (opts?: { overrides?: Record<string, string>; silent?: boolean; jobId?: string }) => {
    const silent = opts?.silent ?? false;
    if (inFlightRef.current && silent) return;
    inFlightRef.current = true;
    if (!silent && !hasLoadedRef.current) setLoading(true);
    else if (!silent) setRefreshing(true);

    try {
      const qs = buildQs(opts?.overrides);
      const urlStr = `/api/admin/buyer-discovery?${qs}${opts?.jobId ? `&job_id=${encodeURIComponent(opts.jobId)}` : ""}`;
      const res = await fetch(urlStr, { headers: authHeaders(false), cache: "no-store" });
      if (!isMountedRef.current) return;
      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.detail || `Failed to load Software Buyer Discovery Studio (HTTP ${res.status})`);
        return;
      }
      setErrorMsg("");
      setForbidden(false);
      setStats(data.stats || {});
      setJobs(Array.isArray(data.jobs) ? data.jobs : []);
      setActiveJob(data.active_job || null);
      setProviders(Array.isArray(data.providers) ? data.providers : []);
      setProspects(Array.isArray(data.prospects) ? data.prospects : []);
      if (data.pagination) setPagination(data.pagination);
      setLogs(Array.isArray(data.logs) ? data.logs : []);
    } catch (e: any) {
      if (isMountedRef.current) setErrorMsg(e?.message || "Connection error");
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
      stopRunnerRef.current = true;
    };
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !hasStudioAccess) {
      setForbidden(true);
      setLoading(false);
      return;
    }
    setForbidden(false);
    if (!hasLoadedRef.current) {
      hasLoadedRef.current = true;
      void loadWorkspace({ silent: false });
    }
  }, [authLoading, user?.id, hasStudioAccess]);

  const runJobStepsLoop = async (jobId: string) => {
    stopRunnerRef.current = false;
    setRunningSteps(true);
    let safetySteps = 0;
    try {
      while (!stopRunnerRef.current && isMountedRef.current && safetySteps < 25) {
        safetySteps++;
        const res = await fetch("/api/admin/buyer-discovery", {
          method: "POST",
          headers: authHeaders(true),
          body: JSON.stringify({ action: "process_step", job_id: jobId }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setErrorMsg(data.detail || "Search step failed");
          break;
        }
        setActiveJob(data.job || null);
        setStepBanner(data.step_message || "Discovering & researching buyer websites...");
        await loadWorkspace({ jobId, silent: true });
        if (!data.has_more_steps || data.job?.status !== "RUNNING") {
          if (data.job?.status === "FAILED") {
            setErrorMsg(data.job?.last_error || "All configured search providers failed or exhausted credits.");
          } else if (data.job?.status === "COMPLETED" || data.job?.status === "COMPLETED_WITH_ERRORS") {
            setSuccessMsg(`Buyer discovery finished (${data.job?.prospects_saved || 0} new prospect(s), ${data.job?.duplicates_merged || 0} merged duplicates).`);
          }
          break;
        }
      }
    } finally {
      setRunningSteps(false);
      setStepBanner("");
    }
  };

  const handleStartSearch = async () => {
    const resolvedCity = geoMode === "PAKISTAN_CITY" ? (targetCity === "__OTHER__" ? customCity.trim() : targetCity) : "";
    if (geoMode === "PAKISTAN_CITY" && !resolvedCity) {
      setErrorMsg("Enter a Pakistani city name first.");
      return;
    }
    setErrorMsg("");
    setSuccessMsg("");
    setRunningSteps(true);
    setStepBanner("Initializing search queries via configured providers...");
    try {
      const res = await fetch("/api/admin/buyer-discovery", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          action: "create_and_start",
          geography_mode: geoMode,
          target_city: resolvedCity || null,
          target_country: geoMode === "INTERNATIONAL" ? targetCountry : null,
          buyer_category: buyerCategory,
          custom_query: customQuery.trim() || null,
          results_limit: resultsLimit,
          is_recurring: isRecurring,
          schedule_interval_hours: isRecurring ? scheduleIntervalHours : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.detail || "Unable to start buyer discovery search");
        setRunningSteps(false);
        return;
      }
      setActiveJob(data.job);
      setStepBanner(data.step_message || "");
      await loadWorkspace({ jobId: data.job?.id, silent: true });
      if (data.has_more_steps && data.job?.status === "RUNNING") {
        await runJobStepsLoop(data.job.id);
      } else {
        setRunningSteps(false);
        setStepBanner("");
        if (data.job?.status === "FAILED") {
          setErrorMsg(data.job?.last_error || "Search returned no results due to provider limits/errors.");
        }
      }
    } catch (e: any) {
      setErrorMsg(e?.message || "Failed to execute search");
      setRunningSteps(false);
    }
  };

  const handleJobControl = async (action: "pause" | "resume" | "stop" | "delete_job" | "toggle_schedule", jobId: string, extra?: Record<string, any>) => {
    if (action === "pause" || action === "stop") stopRunnerRef.current = true;
    try {
      const res = await fetch("/api/admin/buyer-discovery", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({ action, job_id: jobId, ...(extra || {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErrorMsg(data.detail || "Job control failed"); return; }
      if (action === "resume" && data.job?.id) {
        setActiveJob(data.job);
        await runJobStepsLoop(data.job.id);
      } else {
        await loadWorkspace({ jobId, silent: false });
      }
    } catch (e: any) {
      setErrorMsg(e?.message || "Job action failed");
    }
  };

  const handleRunDueScheduled = async () => {
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await fetch("/api/admin/buyer-discovery", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({ action: "run_scheduled_due" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErrorMsg(data.detail || "Failed to trigger scheduled jobs"); return; }
      if (data.triggered_job?.id) {
        setActiveJob(data.triggered_job);
        await runJobStepsLoop(data.triggered_job.id);
      } else {
        setSuccessMsg(data.message || "No repeatable buyer search jobs are due right now.");
      }
    } catch (e: any) {
      setErrorMsg(e?.message || "Failed to check scheduled jobs");
    }
  };

  const openProspectDetail = async (id: number) => {
    try {
      const res = await fetch("/api/admin/buyer-discovery", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({ action: "get_prospect_details", prospect_id: id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErrorMsg(data.detail || "Failed to load prospect dossier"); return; }
      setDetailDrawer(data);
    } catch (e: any) {
      setErrorMsg(e?.message || "Failed to fetch details");
    }
  };

  const handleExport = async () => {
    if (exportScope === "selected" && selectedIds.length === 0) {
      setErrorMsg("Select one or more prospects first.");
      return;
    }
    setExporting(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/admin/buyer-discovery/export", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          scope: exportScope,
          format: exportFormat,
          prospect_ids: exportScope === "selected" ? selectedIds : [],
          filters: {
            search: searchFilter,
            geography_scope: geoFilter,
            qualification_type: qualFilter,
            crm_status: crmFilter,
            has_phone: hasPhoneFilter ? "true" : "",
            has_email: hasEmailFilter ? "true" : "",
          },
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setErrorMsg(err.detail || "Export failed");
        return;
      }
      const blob = await res.blob();
      const disp = res.headers.get("content-disposition") || "";
      const fnMatch = disp.match(/filename="([^"]+)"/);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fnMatch?.[1] || `buyer_prospects_${exportScope}.${exportFormat}`;
      a.click();
      URL.revokeObjectURL(url);
      setShowExportModal(false);
    } catch (e: any) {
      setErrorMsg(e?.message || "Export failed");
    } finally {
      setExporting(false);
    }
  };

  const applyFilter = (overrides: Record<string, string>) => {
    setPage(1);
    void loadWorkspace({ overrides: { ...overrides, page: "1" }, silent: false });
  };

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[60vh] text-slate-300 gap-3">
        <RefreshCw className="h-5 w-5 animate-spin text-indigo-400" />
        <span>Loading Software Buyer Discovery Studio...</span>
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="max-w-xl mx-auto mt-16 rounded-2xl border border-rose-500/30 bg-rose-950/20 p-8 text-center space-y-3">
        <Lock className="h-10 w-10 text-rose-400 mx-auto" />
        <h1 className="text-xl font-bold text-white">Restricted Master Owner Studio</h1>
        <p className="text-sm text-slate-300">Software Buyer Discovery Studio is exclusively restricted to the verified Master Owner.</p>
      </div>
    );
  }

  const totalCandidates = Number(activeJob?.candidates_total || 0);
  const doneCandidates = Number(activeJob?.candidates_processed || 0);
  const progressPct = totalCandidates > 0 ? Math.min(100, Math.round((doneCandidates / totalCandidates) * 100)) : 0;

  return (
    <div className="p-4 md:p-6 max-w-[1600px] mx-auto space-y-5 text-slate-100">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-indigo-300 font-semibold mb-1">
            <Lock className="h-3.5 w-3.5" /> Master Owner Exclusive • Acquisition Intelligence & Buyer CRM
          </div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
            <span className="h-9 w-9 rounded-xl bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center">
              <Briefcase className="h-5 w-5 text-indigo-400" />
            </span>
            Software Buyer Discovery Studio
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Discover potential software & SaaS buyers, micro-PE firms, investors, software houses, and acquisition marketplaces across Pakistan and International markets with source-backed qualification & a dedicated Buyer CRM.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void handleRunDueScheduled()} className="px-3 py-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-xs font-semibold text-indigo-200 flex items-center gap-1.5">
            <Play className="h-3.5 w-3.5" /> Run Scheduled
          </button>
          <button type="button" onClick={() => setShowLogs((v) => !v)} className="px-3 py-2 rounded-xl border border-white/10 bg-slate-900 hover:bg-white/5 text-xs font-semibold flex items-center gap-1.5">
            <Terminal className="h-3.5 w-3.5 text-blue-400" /> Activity Logs ({logs.length})
          </button>
          <button type="button" onClick={() => setShowExportModal(true)} className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white flex items-center gap-1.5">
            <Download className="h-3.5 w-3.5" /> Export Prospects
          </button>
          <button type="button" onClick={() => void loadWorkspace({ silent: false })} disabled={refreshing} className="px-3 py-2 rounded-xl border border-white/10 bg-slate-900 hover:bg-white/5 text-xs font-semibold flex items-center gap-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Connected Search Engine Providers Readout */}
      <div className="flex flex-wrap items-center gap-2 text-[11px] bg-slate-900/70 border border-white/10 rounded-xl px-3.5 py-2">
        <span className="font-semibold text-slate-300">Search Providers Fallback Order:</span>
        {providers.map((p) => (
          <span
            key={p.provider_key}
            className={`px-2 py-0.5 rounded border font-semibold ${
              p.health_status === "CONNECTED"
                ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                : p.health_status === "QUOTA_EXHAUSTED"
                ? "bg-rose-500/15 border-rose-500/30 text-rose-300"
                : "bg-slate-800 border-white/10 text-slate-300"
            }`}
          >
            {p.provider_name}: {p.health_status}
          </span>
        ))}
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2"><AlertCircle className="h-4 w-4 shrink-0" /> <span>{errorMsg}</span></div>
          <button type="button" onClick={() => void loadWorkspace({ silent: false })} className="px-3 py-1 rounded-lg bg-rose-500/20 border border-rose-400/30 font-bold">Retry</button>
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 shrink-0" /> <span>{successMsg}</span></div>
          <button type="button" onClick={() => setSuccessMsg("")}><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {/* KPI Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        {[
          ["Total Buyer Prospects", stats.total_prospects ?? 0, "text-white"],
          ["Pakistan / +92 Priority", stats.pakistan_prospects ?? 0, "text-emerald-300"],
          ["International Prospects", stats.international_prospects ?? 0, "text-blue-300"],
          ["With Public Phone", stats.with_phone ?? 0, "text-sky-300"],
          ["With Public Email", stats.with_email ?? 0, "text-indigo-300"],
          ["High Fit (>=55)", stats.high_fit_count ?? 0, "text-amber-300"],
          ["Interested / Active CRM", stats.interested_count ?? 0, "text-teal-300"],
        ].map(([lbl, val, cls]) => (
          <div key={String(lbl)} className="rounded-xl border border-white/10 bg-slate-900/70 p-3">
            <div className="text-[11px] text-slate-400">{lbl}</div>
            <div className={`text-xl font-bold mt-1 ${cls}`}>{val}</div>
          </div>
        ))}
      </div>

      {/* Buyer Research Search Builder */}
      <div className="rounded-2xl border border-indigo-500/25 bg-slate-900/75 p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-indigo-300 flex items-center gap-2">
            <Search className="h-4 w-4" /> Discover Potential Software Buyers & Acquisition Firms
          </h2>
          <span className="text-[11px] text-slate-400">
            Searches public business pages politely; every prospect marked potential only until manual confirmation.
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
          <div className="lg:col-span-2">
            <label className="text-[11px] text-slate-400 block mb-1">Geography</label>
            <select value={geoMode} onChange={(e) => setGeoMode(e.target.value as any)} className="w-full rounded-xl bg-slate-950 border border-white/10 px-2.5 py-2">
              <option value="PAKISTAN">Pakistan (Nationwide)</option>
              <option value="PAKISTAN_CITY">Selected Pakistani City</option>
              <option value="INTERNATIONAL">International (By Country)</option>
              <option value="WORLDWIDE">Worldwide</option>
            </select>
          </div>

          {geoMode === "PAKISTAN_CITY" && (
            <div className="lg:col-span-2">
              <label className="text-[11px] text-slate-400 block mb-1">Pakistani City</label>
              <select value={targetCity} onChange={(e) => setTargetCity(e.target.value)} className="w-full rounded-xl bg-slate-950 border border-white/10 px-2.5 py-2">
                {PAKISTAN_CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
                <option value="__OTHER__">Other City...</option>
              </select>
              {targetCity === "__OTHER__" && (
                <input value={customCity} onChange={(e) => setCustomCity(e.target.value)} placeholder="Type city..." className="mt-1.5 w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5" />
              )}
            </div>
          )}

          {geoMode === "INTERNATIONAL" && (
            <div className="lg:col-span-2">
              <label className="text-[11px] text-slate-400 block mb-1">Target Country</label>
              <select value={targetCountry} onChange={(e) => setTargetCountry(e.target.value)} className="w-full rounded-xl bg-slate-950 border border-white/10 px-2.5 py-2">
                {INTERNATIONAL_COUNTRIES.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
              </select>
            </div>
          )}

          <div className={geoMode === "PAKISTAN" || geoMode === "WORLDWIDE" ? "lg:col-span-4" : "lg:col-span-3"}>
            <label className="text-[11px] text-slate-400 block mb-1">Buyer Category</label>
            <select value={buyerCategory} onChange={(e) => setBuyerCategory(e.target.value)} className="w-full rounded-xl bg-slate-950 border border-white/10 px-2.5 py-2">
              {BUYER_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>

          <div className={geoMode === "PAKISTAN" || geoMode === "WORLDWIDE" ? "lg:col-span-3" : "lg:col-span-2"}>
            <label className="text-[11px] text-slate-400 block mb-1">Custom Search Query (Optional)</label>
            <input value={customQuery} onChange={(e) => setCustomQuery(e.target.value)} placeholder='e.g. "we acquire SaaS" B2B' className="w-full rounded-xl bg-slate-950 border border-white/10 px-2.5 py-2" />
          </div>

          <div className="lg:col-span-1">
            <label className="text-[11px] text-slate-400 block mb-1">Limit (max 50)</label>
            <input type="number" min={3} max={50} value={resultsLimit} onChange={(e) => setResultsLimit(Number(e.target.value))} className="w-full rounded-xl bg-slate-950 border border-white/10 px-2.5 py-2" />
          </div>

          <div className="lg:col-span-2 flex items-end gap-2">
            <button
              type="button"
              onClick={() => void handleStartSearch()}
              disabled={runningSteps}
              className="w-full py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              {runningSteps ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              Start Search
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-400">
          <span>
            <strong className="text-indigo-300">{buyerCategory}:</strong> {BUYER_CATEGORY_DESCRIPTIONS[buyerCategory] || "Searches public buyer websites matching this acquisition profile."}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
              <input type="checkbox" checked={isRecurring} onChange={(e) => setIsRecurring(e.target.checked)} />
              Repeatable Search Schedule
            </label>
            {isRecurring && (
              <select value={scheduleIntervalHours} onChange={(e) => setScheduleIntervalHours(Number(e.target.value))} className="rounded-lg bg-slate-950 border border-white/10 px-2 py-1 text-[11px] text-slate-200">
                <option value={12}>Every 12 hours</option>
                <option value={24}>Daily (24h)</option>
                <option value={72}>Every 3 days</option>
                <option value={168}>Weekly (7d)</option>
              </select>
            )}
          </div>
        </div>

        {/* Active Search Job Progress & Controls */}
        {activeJob && (
          <div className="rounded-xl border border-white/10 bg-slate-950/70 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <select
                  value={activeJob.id}
                  onChange={(e) => void loadWorkspace({ jobId: e.target.value, silent: false })}
                  className="rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1 text-xs font-semibold"
                >
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>{j.name} [{j.status}]</option>
                  ))}
                </select>
                <span className="text-[11px] text-slate-300">
                  Queries: {activeJob.queries_completed}/{activeJob.queries_total} • Researched: {doneCandidates}/{totalCandidates} • Prospects Saved: <strong className="text-emerald-300">{activeJob.prospects_saved}</strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleJobControl("toggle_schedule", activeJob.id, { is_recurring: !activeJob.is_recurring, schedule_interval_hours: activeJob.schedule_interval_hours || 24 })}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${activeJob.is_recurring ? "bg-indigo-500/20 border-indigo-400/40 text-indigo-200" : "bg-slate-900 border-white/10 text-slate-300"}`}
                >
                  {activeJob.is_recurring ? `Scheduled (${activeJob.schedule_interval_hours || 24}h)` : "Make Repeatable"}
                </button>
                {runningSteps || activeJob.status === "RUNNING" ? (
                  <button type="button" onClick={() => void handleJobControl("pause", activeJob.id)} className="px-3 py-1 rounded-lg bg-amber-600 text-white font-bold flex items-center gap-1">
                    <Pause className="h-3 w-3" /> Pause
                  </button>
                ) : activeJob.status === "PAUSED" ? (
                  <button type="button" onClick={() => void handleJobControl("resume", activeJob.id)} className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold flex items-center gap-1">
                    <Play className="h-3 w-3" /> Resume
                  </button>
                ) : null}
                {["RUNNING", "PAUSED"].includes(activeJob.status) && (
                  <button type="button" onClick={() => void handleJobControl("stop", activeJob.id)} className="px-3 py-1 rounded-lg bg-rose-600/20 border border-rose-500/30 text-rose-200 font-bold flex items-center gap-1">
                    <Square className="h-3 w-3" /> Stop
                  </button>
                )}
              </div>
            </div>
            {(runningSteps || totalCandidates > 0) && (
              <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden border border-white/10">
                <div className="h-full bg-indigo-500 transition-all duration-300" style={{ width: `${progressPct}%` }} />
              </div>
            )}
            {stepBanner && <div className="text-[11px] text-indigo-300">{stepBanner}</div>}
            {activeJob.last_error && <div className="text-[11px] text-rose-300">Last Provider Note: {activeJob.last_error}</div>}
          </div>
        )}
      </div>

      {showLogs && (
        <div className="rounded-2xl border border-white/10 bg-slate-950/90 p-4 max-h-56 overflow-y-auto space-y-1.5 text-[11px]">
          <div className="font-bold text-slate-200">Buyer Research & CRM Activity Logs</div>
          {logs.map((l) => (
            <div key={l.id} className="flex justify-between gap-2 border-b border-white/5 pb-1">
              <span className="text-slate-300"><code className="text-indigo-300 mr-2">[{l.event_type}]</code>{l.message}</span>
              <span className="text-slate-500 shrink-0">{new Date(l.created_at).toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}

      {/* Prospects Filters & Table */}
      <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
          <input
            value={searchFilter}
            onChange={(e) => { setSearchFilter(e.target.value); applyFilter({ search: e.target.value }); }}
            placeholder="Search company, domain, email, phone..."
            className="lg:col-span-2 rounded-xl bg-slate-950 border border-white/10 px-3 py-2"
          />
          <select value={geoFilter} onChange={(e) => { setGeoFilter(e.target.value); applyFilter({ geography_scope: e.target.value }); }} className="rounded-xl bg-slate-950 border border-white/10 px-2.5 py-2">
            <option value="">All Geographies</option>
            <option value="PAKISTAN">Pakistan</option>
            <option value="INTERNATIONAL">International</option>
          </select>
          <select value={qualFilter} onChange={(e) => { setQualFilter(e.target.value); applyFilter({ qualification_type: e.target.value }); }} className="rounded-xl bg-slate-950 border border-white/10 px-2.5 py-2">
            <option value="">All Qualification Types</option>
            {QUALIFICATION_TYPES.map((q) => <option key={q} value={q}>{q}</option>)}
          </select>
          <select value={crmFilter} onChange={(e) => { setCrmFilter(e.target.value); applyFilter({ crm_status: e.target.value }); }} className="rounded-xl bg-slate-950 border border-white/10 px-2.5 py-2">
            <option value="">All CRM Stages</option>
            {BUYER_CRM_STAGES.map((st) => <option key={st} value={st}>{st}</option>)}
          </select>
          <div className="flex items-center gap-3 text-[11px]">
            <label className="flex items-center gap-1 cursor-pointer">
              <input type="checkbox" checked={hasPhoneFilter} onChange={(e) => { setHasPhoneFilter(e.target.checked); applyFilter({ has_phone: e.target.checked ? "true" : "" }); }} /> Phone
            </label>
            <label className="flex items-center gap-1 cursor-pointer">
              <input type="checkbox" checked={hasEmailFilter} onChange={(e) => { setHasEmailFilter(e.target.checked); applyFilter({ has_email: e.target.checked ? "true" : "" }); }} /> Email
            </label>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950 text-slate-400 border-b border-white/10">
              <tr>
                <th className="p-2.5 w-8">
                  <input
                    type="checkbox"
                    checked={prospects.length > 0 && selectedIds.length === prospects.length}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedIds(prospects.map((p) => Number(p.id)));
                      else setSelectedIds([]);
                    }}
                  />
                </th>
                <th className="p-2.5">Company & Website</th>
                <th className="p-2.5">Public Contact (Phone / Email)</th>
                <th className="p-2.5">Geography & Category</th>
                <th className="p-2.5">Evidence Qualification</th>
                <th className="p-2.5">Buyer CRM Stage</th>
                <th className="p-2.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 bg-slate-950/40">
              {prospects.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-400">
                    No buyer prospects discovered yet. Select Geography & Buyer Category above and click <strong>Start Search</strong>.
                  </td>
                </tr>
              ) : (
                prospects.map((p) => (
                  <tr key={p.id} className="hover:bg-white/5 align-top">
                    <td className="p-2.5">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(Number(p.id))}
                        onChange={(e) => {
                          const id = Number(p.id);
                          if (e.target.checked) setSelectedIds((prev) => [...prev, id]);
                          else setSelectedIds((prev) => prev.filter((x) => x !== id));
                        }}
                      />
                    </td>
                    <td className="p-2.5 space-y-0.5 max-w-[240px]">
                      <button type="button" onClick={() => void openProspectDetail(Number(p.id))} className="font-semibold text-white hover:text-indigo-300 text-left truncate block w-full">
                        {p.company_name}
                      </button>
                      {p.website && (
                        <a href={/^https?:\/\//i.test(p.website) ? p.website : `https://${p.website}`} target="_blank" rel="noopener noreferrer" className="text-[11px] text-blue-300 hover:underline truncate block">
                          {p.website}
                        </a>
                      )}
                      {p.primary_source_url && <div className="text-[10px] text-slate-500 truncate">Via {p.discovery_provider}: {p.primary_source_url}</div>}
                    </td>
                    <td className="p-2.5 text-[11px] space-y-1">
                      {p.primary_phone ? (
                        <div className="font-mono text-emerald-300 flex items-center gap-1">
                          {p.normalized_phone || p.primary_phone}
                          {p.is_pakistan_phone && <span className="text-[9px] px-1 rounded bg-emerald-500/20 border border-emerald-500/30">+92</span>}
                        </div>
                      ) : <span className="text-slate-500">No verified public phone found</span>}
                      {p.primary_email ? (
                        <div className="text-amber-200 truncate max-w-[200px]">{p.primary_email}</div>
                      ) : <div className="text-slate-500">No public email</div>}
                    </td>
                    <td className="p-2.5 text-[11px]">
                      <div className="text-slate-200">{[p.city, p.country || p.geography_scope].filter(Boolean).join(", ")}</div>
                      <div className="text-slate-400 truncate max-w-[180px]">{p.company_category}</div>
                    </td>
                    <td className="p-2.5 max-w-[260px] space-y-1">
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded bg-indigo-500/20 border border-indigo-500/40 text-indigo-200 text-[10px] font-bold">
                          {p.qualification_type}
                        </span>
                        <span className="text-[11px] font-bold text-amber-300">{p.qualification_score}/100</span>
                      </div>
                      <div className="text-[10px] text-slate-400 line-clamp-2">{p.qualification_reason}</div>
                    </td>
                    <td className="p-2.5">
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${stageBadge(p.crm_status)}`}>
                        {p.crm_status}
                      </span>
                    </td>
                    <td className="p-2.5">
                      <button type="button" onClick={() => void openProspectDetail(Number(p.id))} className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] inline-flex items-center gap-1">
                        <Eye className="h-3 w-3" /> Open CRM
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span>Page {pagination.page} of {pagination.total_pages} ({pagination.total_matching} prospect(s))</span>
          <div className="flex gap-2">
            <button type="button" disabled={pagination.page <= 1} onClick={() => { const p = Math.max(1, pagination.page - 1); setPage(p); void loadWorkspace({ overrides: { page: String(p) }, silent: false }); }} className="px-3 py-1 rounded-lg border border-white/10 bg-slate-950 disabled:opacity-40">Previous</button>
            <button type="button" disabled={pagination.page >= pagination.total_pages} onClick={() => { const p = Math.min(pagination.total_pages, pagination.page + 1); setPage(p); void loadWorkspace({ overrides: { page: String(p) }, silent: false }); }} className="px-3 py-1 rounded-lg border border-white/10 bg-slate-950 disabled:opacity-40">Next</button>
          </div>
        </div>
      </div>

      {/* 8-Scope Export Modal */}
      {showExportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-900 p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Export Software Buyer Prospects</h3>
              <button type="button" onClick={() => setShowExportModal(false)}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            <div className="space-y-1.5">
              {[
                ["all", "All Buyer Prospects"],
                ["selected", `Selected Prospects (${selectedIds.length})`],
                ["filtered", "Filtered Prospects"],
                ["pakistan_only", "Pakistani Prospects Only"],
                ["international_only", "International Prospects Only"],
                ["interested", "Interested Prospects (Interested / Meeting / Negotiation / Offer)"],
                ["with_phone", "Prospects With Phone Numbers"],
                ["with_email", "Prospects With Emails"],
              ].map(([k, lbl]) => (
                <label key={k} className={`flex items-center gap-2 rounded-xl border px-3 py-2 cursor-pointer ${exportScope === k ? "bg-indigo-500/20 border-indigo-500/40 text-indigo-200" : "bg-slate-950/60 border-white/10 text-slate-300"}`}>
                  <input type="radio" name="buyer_exp_scope" checked={exportScope === k} onChange={() => setExportScope(k)} />
                  {lbl}
                </label>
              ))}
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setExportFormat("xlsx")} className={`flex-1 py-2 rounded-xl border font-bold ${exportFormat === "xlsx" ? "bg-blue-600/25 border-blue-400 text-blue-200" : "bg-slate-950 border-white/10"}`}>Excel (.XLSX)</button>
              <button type="button" onClick={() => setExportFormat("csv")} className={`flex-1 py-2 rounded-xl border font-bold ${exportFormat === "csv" ? "bg-blue-600/25 border-blue-400 text-blue-200" : "bg-slate-950 border-white/10"}`}>CSV (.CSV)</button>
              <button type="button" onClick={() => setExportFormat("pdf")} className={`flex-1 py-2 rounded-xl border font-bold ${exportFormat === "pdf" ? "bg-blue-600/25 border-blue-400 text-blue-200" : "bg-slate-950 border-white/10"}`}>PDF (.PDF)</button>
            </div>
            <button type="button" onClick={() => void handleExport()} disabled={exporting} className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 font-bold text-white">
              {exporting ? "Exporting..." : `Download ${exportFormat.toUpperCase()}`}
            </button>
          </div>
        </div>
      )}

      <BuyerDetailDrawer
        detail={detailDrawer}
        onClose={() => setDetailDrawer(null)}
        authHeaders={authHeaders}
        onUpdated={async (p) => {
          setSuccessMsg(`Updated Buyer CRM for ${p.company_name} -> ${p.crm_status}.`);
          await openProspectDetail(Number(p.id));
          await loadWorkspace({ silent: true });
        }}
        onError={(m) => setErrorMsg(m)}
      />
    </div>
  );
}
