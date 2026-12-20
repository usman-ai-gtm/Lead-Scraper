"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import * as XLSX from "xlsx";
import {
  CalendarClock,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  FileSpreadsheet,
  Play,
  Pause,
  Square,
  RotateCcw,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  ThumbsUp,
  ThumbsDown,
  SkipForward,
  Save,
  Wand2,
  Database,
  Upload,
  Link2,
  History,
  Lock,
  Plus,
  Trash2,
  ArrowRight,
  Clock,
  SlidersHorizontal,
  ChevronRight,
  Search,
  AlertTriangle,
} from "lucide-react";

type WorkspaceTab = "review" | "sheet" | "schedule" | "sources" | "records" | "audit";

function DailyMailMergeInner() {
  const { user, loading: authLoading } = useAuth();
  const searchParams = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const hasLoadedRef = useRef(false);
  const [forbidden, setForbidden] = useState(false);

  const [payload, setPayload] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("review");
  const [busyAction, setBusyAction] = useState<string>("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Live PKT Clock string
  const [pktClockText, setPktClockText] = useState("");

  // Sheet Connection Form State
  const [sheetUrlInput, setSheetUrlInput] = useState("");
  const [sheetNameInput, setSheetNameInput] = useState("Sheet1");
  const [chromeProfileInput, setChromeProfileInput] = useState("");
  const [sheetInspection, setSheetInspection] = useState<any>(null);
  const [mappingDraft, setMappingDraft] = useState<Record<string, string>>({});

  // Scheduler Config State
  const [scheduleMode, setScheduleMode] = useState<"MANUAL_DAILY" | "DATE_RANGE" | "WEEKLY_SCHEDULE">("MANUAL_DAILY");
  const [manualDailyLimit, setManualDailyLimit] = useState<number>(5);
  const [weeklyStartDate, setWeeklyStartDate] = useState<string>("");
  const [weeklyLengthDays, setWeeklyLengthDays] = useState<number>(7);
  const [weeklyRules, setWeeklyRules] = useState<Array<{ week: number; daily_limit: number }>>([]);
  const [dateRanges, setDateRanges] = useState<
    Array<{ id: string; label: string; start_date: string; end_date: string; daily_limit: number }>
  >([]);
  const [overrideTodayLimit, setOverrideTodayLimit] = useState<number>(10);
  const [overrideTodayReason, setOverrideTodayReason] = useState<string>("Manual Owner daily adjustment");

  // Source Extraction State
  const [sourceType, setSourceType] = useState<
    "ENRICHMENT_BATCH" | "DISTRIBUTOR" | "SAVED_LEADS" | "MAIN_POOL" | "FILE_ROWS"
  >("ENRICHMENT_BATCH");
  const [selectedBatchId, setSelectedBatchId] = useState<string>("");
  const [extractLimit, setExtractLimit] = useState<number>(150);
  const [uploadedFileRows, setUploadedFileRows] = useState<any[]>([]);
  const [uploadedFileName, setUploadedFileName] = useState<string>("");

  // Review Desk (1-by-1) State
  const [selectedReviewItemId, setSelectedReviewItemId] = useState<number | null>(null);
  const [editSubject, setEditSubject] = useState<string>("");
  const [editBody, setEditBody] = useState<string>("");
  const [rejectReason, setRejectReason] = useState<string>("");
  const [allowQuotaOverrideOnImport, setAllowQuotaOverrideOnImport] = useState<boolean>(false);

  // Queue / Imported Records Filters
  const [recordsStatusFilter, setRecordsStatusFilter] = useState<string>("ALL");
  const [recordsSearchQuery, setRecordsSearchQuery] = useState<string>("");

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const authHeaders = useCallback(
    () => ({
      "Content-Type": "application/json",
      Authorization: `Bearer ${getToken()}`,
    }),
    []
  );

  const syncFormStateFromPayload = useCallback((data: any, forceOverwrite = false) => {
    const sched = data?.schedule;
    const gcfg = data?.google_config;
    if (!sched) return;

    if (forceOverwrite || !hasLoadedRef.current) {
      setSheetUrlInput(String(sched.spreadsheet_url || gcfg?.spreadsheet_url || ""));
      setSheetNameInput(String(sched.sheet_name || gcfg?.sheet_name || "Sheet1"));
      setChromeProfileInput(String(gcfg?.chrome_profile_label || ""));
      setScheduleMode((sched.schedule_mode || "MANUAL_DAILY") as any);
      setManualDailyLimit(Number(sched.manual_daily_limit ?? 5));
      setWeeklyStartDate(String(sched.weekly_start_date || data?.pkt_now?.pktDate || ""));
      setWeeklyLengthDays(Number(sched.weekly_length_days ?? 7));
      setWeeklyRules(
        Array.isArray(sched.weekly_rules_json) && sched.weekly_rules_json.length > 0
          ? sched.weekly_rules_json
          : [
              { week: 1, daily_limit: 5 },
              { week: 2, daily_limit: 10 },
              { week: 3, daily_limit: 15 },
              { week: 4, daily_limit: 20 },
              { week: 5, daily_limit: 25 },
            ]
      );
      setDateRanges(Array.isArray(sched.date_ranges_json) ? sched.date_ranges_json : []);

      const defaultMap: Record<string, string> = {};
      for (const f of data?.mappable_fields || []) {
        defaultMap[f.key] = f.defaultHeader;
      }
      setMappingDraft({ ...defaultMap, ...(sched.column_mapping_json || {}) });

      const firstBatch = data?.sources?.enrichment_batches?.[0]?.id;
      if (firstBatch && !selectedBatchId) {
        setSelectedBatchId(String(firstBatch));
      }
    }
  }, [selectedBatchId]);

  const loadWorkspace = useCallback(
    async (opts?: { silent?: boolean; forceSyncForms?: boolean }) => {
      const silent = opts?.silent ?? false;
      if (!silent && !hasLoadedRef.current) {
        setLoading(true);
      } else if (!silent) {
        setRefreshing(true);
      }

      try {
        const res = await fetch("/api/daily-mail-merge", {
          headers: { Authorization: `Bearer ${getToken()}` },
          cache: "no-store",
        });
        if (res.status === 401 || res.status === 403) {
          setForbidden(true);
          return;
        }
        const data = await res.json();
        if (!res.ok) {
          setError(data?.detail || "Failed to load Daily Mail Merge Manager");
          return;
        }
        setPayload(data);
        syncFormStateFromPayload(data, opts?.forceSyncForms ?? false);
        hasLoadedRef.current = true;
      } catch (e: any) {
        if (!silent) setError(e?.message || "Network error loading Daily Mail Merge Manager");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [syncFormStateFromPayload]
  );

  // Check OAuth callback URL flags on initial load
  useEffect(() => {
    const status = searchParams?.get("status");
    const email = searchParams?.get("email");
    const msg = searchParams?.get("message");
    if (status === "connected") {
      setSuccess(`Google account connected cleanly${email ? ` (${email})` : ""}. Paste Sheet URL and click Verify Connection.`);
      setActiveTab("sheet");
    } else if (status === "error" && msg) {
      setError(`Google OAuth error: ${msg}`);
      setActiveTab("sheet");
    }
  }, [searchParams]);

  useEffect(() => {
    if (!authLoading) {
      void loadWorkspace();
    }
  }, [authLoading, loadWorkspace]);

  // Update PKT live clock cleanly every second without re-fetching API
  useEffect(() => {
    const updateClock = () => {
      try {
        const now = new Date();
        const fmt = new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Karachi",
          year: "numeric",
          month: "short",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: true,
        }).format(now);
        setPktClockText(`${fmt} PKT (Asia/Karachi UTC+5)`);
      } catch {
        setPktClockText("Asia/Karachi (PKT UTC+5)");
      }
    };
    updateClock();
    const id = setInterval(updateClock, 1000);
    return () => clearInterval(id);
  }, []);

  // Silent background polling while schedule is ACTIVE (skips hidden tabs, 30s interval)
  useEffect(() => {
    const isActive = payload?.schedule?.schedule_status === "ACTIVE";
    if (!isActive || forbidden) return;
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void loadWorkspace({ silent: true });
    }, 30000);
    return () => clearInterval(id);
  }, [payload?.schedule?.schedule_status, forbidden, loadWorkspace]);

  const activeReviewItem = useMemo(() => {
    const items: any[] = payload?.items || [];
    if (selectedReviewItemId) {
      const exact = items.find((i) => Number(i.id) === selectedReviewItemId);
      if (exact) return exact;
    }
    return payload?.next_review_item || items.find((i) => i.review_status === "READY_FOR_REVIEW") || items[0] || null;
  }, [payload, selectedReviewItemId]);

  useEffect(() => {
    if (activeReviewItem) {
      setEditSubject(String(activeReviewItem.subject_line || ""));
      setEditBody(String(activeReviewItem.email_body || ""));
    } else {
      setEditSubject("");
      setEditBody("");
    }
  }, [activeReviewItem]);

  const callAction = async (
    actionName: string,
    body: Record<string, any>,
    opts?: { successMessage?: (data: any) => string; afterSuccess?: (data: any) => void }
  ) => {
    setError("");
    setSuccess("");
    setBusyAction(actionName);
    try {
      const res = await fetch("/api/daily-mail-merge", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ action: actionName, ...body }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.detail || `${actionName} failed`);
        return null;
      }
      if (data?.payload) {
        setPayload(data.payload);
        syncFormStateFromPayload(data.payload, actionName === "save_config" || actionName === "override_today_quota");
      }
      if (opts?.successMessage) {
        setSuccess(opts.successMessage(data));
      }
      if (opts?.afterSuccess) {
        opts.afterSuccess(data);
      }
      return data;
    } catch (e: any) {
      setError(e?.message || `Action ${actionName} failed`);
      return null;
    } finally {
      setBusyAction("");
    }
  };

  const handleConnectGoogleOAuth = async () => {
    setError("");
    setBusyAction("oauth_url");
    try {
      const res = await fetch("/api/mail-merge/oauth/url?return_to=%2Fapp%2Fadmin%2Fdaily-mail-merge", {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      const data = await res.json();
      if (!res.ok || !data?.auth_url) {
        setError(data?.detail || "Could not start Google OAuth connection.");
        return;
      }
      window.location.href = data.auth_url;
    } catch (e: any) {
      setError(e?.message || "OAuth initialization failed");
    } finally {
      setBusyAction("");
    }
  };

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    setError("");
    setSuccess("");
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) {
        setError("Spreadsheet contains no sheets.");
        return;
      }
      const rows = XLSX.utils.sheet_to_json<any>(wb.Sheets[firstSheet], { defval: "" });
      const normalized = rows
        .map((r) => {
          const email =
            r.email ||
            r.Email ||
            r["Email Address"] ||
            r["Recipient Email"] ||
            r["E-mail"] ||
            "";
          const biz =
            r.business_name ||
            r["Business Name"] ||
            r.company ||
            r.Company ||
            r.Name ||
            "";
          const contact =
            r.contact_name ||
            r["Contact Name"] ||
            r["First Name"] ||
            r.first_name ||
            "";
          return {
            email: String(email || "").trim(),
            business_name: String(biz || "").trim(),
            contact_name: String(contact || "").trim(),
            website: String(r.website || r.Website || "").trim(),
            phone: String(r.phone || r.Phone || "").trim(),
            country: String(r.country || r.Country || "").trim(),
            city: String(r.city || r.City || "").trim(),
            google_maps_url: String(r.google_maps_url || r["Google Maps URL"] || "").trim(),
            keyword: String(r.keyword || r.original_keyword || r.Keyword || "").trim(),
            review_summary: String(r.review_summary || r["Personalization Evidence"] || "").trim(),
          };
        })
        .filter((r) => r.email);

      setUploadedFileName(file.name);
      setUploadedFileRows(normalized);
      setSuccess(`Parsed ${normalized.length.toLocaleString()} row(s) with email addresses from "${file.name}". Click "Extract into Review Queue" to import.`);
    } catch (e: any) {
      setError(e?.message || "Failed to parse CSV/XLSX file.");
    }
  };

  const handleRunScheduledPrepareTick = async () => {
    setError("");
    setSuccess("");
    setBusyAction("tick");
    try {
      const res = await fetch("/api/daily-mail-merge/tick", {
        method: "POST",
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.detail || "Scheduled prepare tick failed");
        return;
      }
      await loadWorkspace({ silent: true });
      const row = data?.processed?.[0];
      setSuccess(
        row
          ? `Scheduler tick complete: prepared ${row.prepared_now} new draft(s) for Owner review (${row.imported_today}/${row.target_limit} imported today PKT).`
          : "Scheduler tick checked — schedule is currently PAUSED or STOPPED."
      );
    } catch (e: any) {
      setError(e?.message || "Tick request failed");
    } finally {
      setBusyAction("");
    }
  };

  const filteredRecords = useMemo(() => {
    const list: any[] = payload?.items || [];
    const q = recordsSearchQuery.trim().toLowerCase();
    return list.filter((it) => {
      if (recordsStatusFilter !== "ALL") {
        if (recordsStatusFilter === "IMPORTED" && it.import_status !== "IMPORTED") return false;
        else if (recordsStatusFilter === "IMPORT_PENDING" && !["IMPORT_PENDING", "IMPORT_FAILED"].includes(it.import_status)) return false;
        else if (recordsStatusFilter !== "IMPORTED" && recordsStatusFilter !== "IMPORT_PENDING" && it.review_status !== recordsStatusFilter)
          return false;
      }
      if (!q) return true;
      return (
        String(it.business_name || "").toLowerCase().includes(q) ||
        String(it.recipient_email || "").toLowerCase().includes(q) ||
        String(it.unique_record_id || "").toLowerCase().includes(q) ||
        String(it.subject_line || "").toLowerCase().includes(q)
      );
    });
  }, [payload?.items, recordsStatusFilter, recordsSearchQuery]);

  if (loading || authLoading) {
    return (
      <div className="p-8 flex items-center gap-2.5 text-xs text-slate-400">
        <RefreshCw className="h-4 w-4 animate-spin text-emerald-400" />
        <span>Loading Daily Mail Merge Manager...</span>
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="max-w-xl mx-auto mt-14 rounded-2xl border border-rose-500/30 bg-[#0d121f] p-8 text-center space-y-3">
        <Lock className="h-10 w-10 text-rose-400 mx-auto" />
        <h2 className="text-lg font-bold text-white">Restricted Owner Feature</h2>
        <p className="text-xs text-slate-400">
          Daily Mail Merge Manager is controlled by the Master Owner Private Features system and has not been enabled for your workspace.
        </p>
        <Link href="/app" className="inline-block px-4 py-2 rounded-xl bg-white/10 text-xs font-bold text-white">
          Return to Dashboard
        </Link>
      </div>
    );
  }

  const stats = payload?.stats || {};
  const sched = payload?.schedule || {};
  const gcfg = payload?.google_config || {};
  const weeklySummary: any[] = payload?.weekly_summary || [];
  const upcomingDates: any[] = payload?.upcoming_dates || [];
  const auditLogs: any[] = payload?.audit_logs || [];
  const readyQueueItems: any[] = (payload?.items || []).filter((i: any) => i.review_status === "READY_FOR_REVIEW");

  const expl = activeReviewItem?.explanation_json || {};
  const evidenceItems: any[] = Array.isArray(activeReviewItem?.evidence_items_json)
    ? activeReviewItem.evidence_items_json
    : [];
  const sourceLinks: string[] = Array.isArray(expl?.source_links) ? expl.source_links : [];

  const isDoneToday = stats.daily_completion_status === "DONE";
  const isWaitingMore = stats.daily_completion_status === "WAITING FOR MORE APPROVED RECORDS";

  return (
    <div className="p-4 sm:p-6 max-w-[1440px] mx-auto space-y-5 pb-20">
      {/* Top Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              <ShieldCheck className="h-3 w-3" /> Owner Private Feature • 1-by-1 Human Approval Required
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2.5 py-0.5 rounded bg-slate-800 text-sky-300 border border-slate-700">
              <Clock className="h-3 w-3" /> {pktClockText || `${payload?.pkt_now?.pktDate || ""} ${payload?.pkt_now?.pktTime || ""} PKT`}
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white flex items-center gap-2.5">
            <CalendarClock className="h-6 w-6 text-emerald-400 shrink-0" />
            <span>Daily Mail Merge Manager</span>
          </h1>
          <p className="text-xs text-slate-400 max-w-3xl">
            Flexible PKT daily quotas (Manual, Multiple Date Ranges, Week 1–5+ Ramps), live website &amp; review verification, strict uniqueness guard, Roman English explanation audit, and manual one-by-one approval before any row enters Google Sheets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sched.schedule_status !== "ACTIVE" ? (
            <button
              type="button"
              disabled={busyAction !== ""}
              onClick={() =>
                void callAction("schedule_control", { command: sched.schedule_status === "PAUSED" ? "RESUME" : "START" }, {
                  successMessage: () => "Daily Mail Merge schedule is now ACTIVE (PKT quota tracking enabled).",
                })
              }
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" /> {sched.schedule_status === "PAUSED" ? "Resume Schedule" : "Start Schedule"}
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction !== ""}
              onClick={() =>
                void callAction("schedule_control", { command: "PAUSE" }, {
                  successMessage: () => "Schedule PAUSED cleanly without losing progress.",
                })
              }
              className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Pause className="h-3.5 w-3.5" /> Pause
            </button>
          )}
          <button
            type="button"
            disabled={busyAction !== "" || sched.schedule_status === "STOPPED"}
            onClick={() =>
              void callAction("schedule_control", { command: "STOP" }, {
                successMessage: () => "Schedule STOPPED.",
              })
            }
            className="px-3 py-2 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Square className="h-3.5 w-3.5" /> Stop
          </button>
          <button
            type="button"
            disabled={busyAction !== ""}
            onClick={() => void handleRunScheduledPrepareTick()}
            className="px-3 py-2 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Wand2 className="h-3.5 w-3.5" /> Run Prepare Tick
          </button>
          <Link
            href="/app/admin/mail-merge"
            className="px-3 py-2 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" /> Main Mail Merge
          </Link>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadWorkspace({ silent: false })}
            className="px-3 py-2 rounded-xl border border-white/10 bg-white/[0.04] text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-emerald-400" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Feedback Alerts */}
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError("")} className="underline text-[11px] cursor-pointer">
            Dismiss
          </button>
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span className="flex-1">{success}</span>
          <button type="button" onClick={() => setSuccess("")} className="underline text-[11px] cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Truthful PKT Daily Quota Status Banner */}
      <div
        className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 text-xs ${
          isDoneToday
            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"
            : isWaitingMore
            ? "border-amber-500/40 bg-amber-500/10 text-amber-100"
            : "border-sky-500/30 bg-sky-500/[0.08] text-sky-100"
        }`}
      >
        <div className="flex items-start gap-2.5">
          {isDoneToday ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : isWaitingMore ? (
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          ) : (
            <Sparkles className="h-4 w-4 text-sky-400 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="font-extrabold tracking-wide uppercase text-[11px]">
              Daily PKT Status ({payload?.pkt_now?.pktDate || "Today"}): {stats.daily_completion_status || "READY"}
            </div>
            <div className="text-slate-300 mt-0.5">
              {stats.daily_completion_banner || "Ready for review."} — Rule: <strong>{stats.today_rule_label || sched.schedule_mode}</strong>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <span className="px-2.5 py-1 rounded-lg bg-black/30 border border-white/10">
            Schedule: <strong className={sched.schedule_status === "ACTIVE" ? "text-emerald-300" : "text-amber-300"}>{sched.schedule_status || "PAUSED"}</strong>
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-black/30 border border-white/10">
            Google Sheet: <strong className={gcfg.google_connected ? "text-emerald-300" : "text-amber-300"}>{gcfg.google_connected ? "Connected" : "OAuth Not Connected"}</strong>
          </span>
        </div>
      </div>

      {/* Live DB Metrics Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-xl border border-white/[0.08] bg-[#0c1017] p-3.5">
          <div className="text-[11px] text-slate-400">Today Quota (PKT)</div>
          <div className="text-xl font-extrabold text-amber-300 mt-0.5">
            {Number(stats.today_imported || 0)} / {Number(stats.today_target || 0)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Remaining today: {Number(stats.today_remaining || 0)}</div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#0c1017] p-3.5">
          <div className="text-[11px] text-slate-400">Ready for Approval</div>
          <div className="text-xl font-extrabold text-emerald-400 mt-0.5">{Number(stats.total_awaiting_review || 0)}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">1-by-1 Owner Review</div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#0c1017] p-3.5">
          <div className="text-[11px] text-slate-400">Queued (Unprocessed)</div>
          <div className="text-xl font-extrabold text-sky-300 mt-0.5">{Number(stats.total_queued || 0).toLocaleString()}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">Source leads waiting</div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#0c1017] p-3.5">
          <div className="text-[11px] text-slate-400">Total Sheet Imported</div>
          <div className="text-xl font-extrabold text-white mt-0.5">{Number(stats.total_imported || 0).toLocaleString()}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">Failed / Pending: {Number(stats.total_failed_imports || 0)}</div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#0c1017] p-3.5">
          <div className="text-[11px] text-slate-400">Rejected / Skipped</div>
          <div className="text-xl font-extrabold text-slate-200 mt-0.5">
            {Number(stats.total_rejected || 0)} / {Number(stats.total_skipped || 0)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Never added to Sheet</div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#0c1017] p-3.5">
          <div className="text-[11px] text-slate-400">Dup / Needs Evidence</div>
          <div className="text-xl font-extrabold text-rose-300 mt-0.5">
            {Number(stats.total_duplicates_detected || 0)} / {Number(stats.total_needs_evidence || 0)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Blocked from fake claims</div>
        </div>
      </div>

      {/* Tab Bar */}
      <div className="flex flex-wrap gap-1.5 border-b border-white/[0.08] pb-2">
        {(
          [
            { id: "review", label: `1-by-1 Review Desk (${readyQueueItems.length})`, icon: Sparkles },
            { id: "sheet", label: "Google Sheet & Column Mapping", icon: FileSpreadsheet },
            { id: "schedule", label: "PKT Schedule & Quotas", icon: CalendarClock },
            { id: "sources", label: "Lead Sources & CSV Import", icon: Database },
            { id: "records", label: `All Queue & Imported (${Number(stats.total_source_records || 0)})`, icon: ArrowRight },
            { id: "audit", label: `Audit Logs (${auditLogs.length})`, icon: History },
          ] as Array<{ id: WorkspaceTab; label: string; icon: any }>
        ).map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition-all ${
                active
                  ? "bg-emerald-600 text-white shadow-sm"
                  : "bg-white/[0.03] text-slate-400 hover:text-white hover:bg-white/[0.07] border border-white/[0.06]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* ================= TAB 1: ONE-BY-ONE HUMAN REVIEW DESK ================= */}
      {activeTab === "review" && (
        <div className="space-y-4">
          {/* Control Strip */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyAction !== ""}
                onClick={() =>
                  void callAction("prepare_next", {}, {
                    successMessage: (d) =>
                      d?.prepared?.item
                        ? `Prepared "${d.prepared.item.business_name || d.prepared.item.recipient_email}" (${d.prepared.item.review_status}).`
                        : "No pending unprocessed leads left in queue.",
                    afterSuccess: (d) => {
                      if (d?.prepared?.item?.id) setSelectedReviewItemId(Number(d.prepared.item.id));
                    },
                  })
                }
                className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <ChevronRight className="h-4 w-4" />
                {busyAction === "prepare_next" ? "Inspecting Website & Drafting..." : "Inspect & Prepare Next Lead (1-by-1)"}
              </button>
              <button
                type="button"
                disabled={busyAction !== ""}
                onClick={() =>
                  void callAction("prepare_quota_batch", { count: Math.max(1, Math.min(10, Number(stats.today_remaining || 5))) }, {
                    successMessage: (d) =>
                      `Staged ${d.prepared_count || 0} record(s) into Review Desk. Nothing written to Google Sheets yet.`,
                  })
                }
                className="px-3.5 py-2 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-400" /> Prepare Drafts for Today ({Math.max(1, Math.min(10, Number(stats.today_remaining || 5)))})
              </button>
            </div>

            {readyQueueItems.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400 mr-1">Ready Queue:</span>
                {readyQueueItems.slice(0, 6).map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => setSelectedReviewItemId(Number(it.id))}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer truncate max-w-[160px] ${
                      activeReviewItem?.id === it.id
                        ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-200"
                        : "bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500"
                    }`}
                  >
                    {it.business_name || it.recipient_email}
                  </button>
                ))}
              </div>
            )}
          </div>

          {!activeReviewItem ? (
            <div className="rounded-2xl border border-dashed border-slate-700 bg-[#0c1017] p-10 text-center space-y-3">
              <Sparkles className="h-8 w-8 text-slate-500 mx-auto" />
              <div className="text-sm font-bold text-white">No Record Currently Open in Review Desk</div>
              <p className="text-xs text-slate-400 max-w-lg mx-auto">
                Extract leads in <strong>Lead Sources &amp; CSV Import</strong> or click <strong>Inspect &amp; Prepare Next Lead</strong> above to run real website &amp; review verification for the next business.
              </p>
              <div className="flex justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActiveTab("sources")}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                >
                  Open Lead Sources
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* LEFT: Business Details, Live Evidence, Roman English Audit */}
              <div className="lg:col-span-6 space-y-4">
                <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-white/[0.06] pb-3">
                    <div>
                      <div className="text-[10px] font-mono text-slate-400">{activeReviewItem.unique_record_id}</div>
                      <h2 className="text-lg font-extrabold text-white">{activeReviewItem.business_name || "Unnamed Business"}</h2>
                      <div className="text-xs font-mono text-emerald-300">{activeReviewItem.recipient_email}</div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                      <span className="px-2 py-1 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                        Review: {activeReviewItem.review_status}
                      </span>
                      <span
                        className={`px-2 py-1 rounded border ${
                          activeReviewItem.import_status === "IMPORTED"
                            ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                            : activeReviewItem.import_status === "IMPORT_PENDING" || activeReviewItem.import_status === "IMPORT_FAILED"
                            ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                            : "bg-slate-800 text-slate-300 border-slate-700"
                        }`}
                      >
                        Sheet: {activeReviewItem.import_status}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-xl bg-black/30 border border-white/[0.05]">
                      <div className="text-[10px] text-slate-400">Contact / Phone</div>
                      <div className="text-slate-200 font-semibold truncate">{activeReviewItem.contact_name || "—"} · {activeReviewItem.phone || "No Phone"}</div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-black/30 border border-white/[0.05]">
                      <div className="text-[10px] text-slate-400">Location &amp; Source</div>
                      <div className="text-slate-200 font-semibold truncate">
                        {[activeReviewItem.city, activeReviewItem.country].filter(Boolean).join(", ") || "Location N/A"} ({activeReviewItem.lead_source || activeReviewItem.source_type})
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-black/30 border border-white/[0.05]">
                      <div className="text-[10px] text-slate-400">Website</div>
                      {activeReviewItem.website ? (
                        <a href={activeReviewItem.website} target="_blank" rel="noopener noreferrer" className="text-sky-400 hover:underline truncate block font-mono">
                          {activeReviewItem.website}
                        </a>
                      ) : (
                        <span className="text-slate-500">Not listed</span>
                      )}
                    </div>
                    <div className="p-2.5 rounded-xl bg-black/30 border border-white/[0.05]">
                      <div className="text-[10px] text-slate-400">Uniqueness &amp; Verification</div>
                      <div className="text-slate-200 font-semibold">
                        {activeReviewItem.uniqueness_status} · Similarity {Math.round(Number(activeReviewItem.similarity_score || 0) * 100)}% · Evidence: {activeReviewItem.evidence_status}
                      </div>
                    </div>
                  </div>

                  {activeReviewItem.import_error && (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                      <strong>Import Error:</strong> {activeReviewItem.import_error}
                    </div>
                  )}

                  {/* Evidence Items */}
                  <div className="space-y-2 pt-1">
                    <div className="text-xs font-bold text-slate-200 flex items-center justify-between">
                      <span>Verified Business &amp; Website Findings ({evidenceItems.length})</span>
                      {activeReviewItem.primary_evidence_url && (
                        <a
                          href={activeReviewItem.primary_evidence_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] text-sky-400 hover:underline inline-flex items-center gap-1"
                        >
                          Open Primary Source <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    {evidenceItems.length === 0 ? (
                      <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3">
                        No verified website or review evidence found for this lead yet.
                      </div>
                    ) : (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                        {evidenceItems.map((ev, idx) => (
                          <div key={idx} className="rounded-xl border border-white/[0.06] bg-black/30 p-2.5 text-xs space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] font-bold uppercase text-emerald-300">
                                {ev.evidence_type} ({ev.verified ? "Verified" : "Unverified"})
                              </span>
                              {ev.source_url && /^https?:\/\//i.test(ev.source_url) && (
                                <a href={ev.source_url} target="_blank" rel="noopener noreferrer" className="text-[10px] text-sky-400 hover:underline truncate max-w-[220px]">
                                  {ev.source_url}
                                </a>
                              )}
                            </div>
                            <div className="text-slate-200">{ev.finding}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* ROMAN ENGLISH EXPLANATION CARD */}
                <div className="rounded-2xl border border-purple-500/30 bg-[#0d1020] p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2 border-b border-purple-500/20 pb-2.5">
                    <h3 className="text-sm font-extrabold text-purple-200 flex items-center gap-2">
                      <Wand2 className="h-4 w-4 text-purple-400" />
                      Why Was This Email Created? (Roman English Audit)
                    </h3>
                    <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-200 text-[10px] font-bold border border-purple-500/30">
                      {expl.verification_status || activeReviewItem.evidence_status || "Pending"}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 text-xs">
                    {[
                      { k: "Observed Finding", v: expl.observed_finding },
                      { k: "Proof", v: expl.proof },
                      { k: "Why It Matters", v: expl.why_it_matters },
                      { k: "Email Strategy", v: expl.email_strategy },
                      { k: "Expected Benefit", v: expl.expected_benefit },
                      { k: "Personalization Quality", v: expl.personalization_quality },
                    ].map((row) => (
                      <div key={row.k} className="rounded-xl bg-black/30 border border-white/[0.05] p-2.5">
                        <div className="text-[10px] font-bold uppercase text-purple-300">{row.k}</div>
                        <div className="text-slate-200 mt-0.5 leading-relaxed">{row.v || "—"}</div>
                      </div>
                    ))}
                  </div>

                  {Array.isArray(expl.supported_by_evidence) && expl.supported_by_evidence.length > 0 && (
                    <div className="text-xs space-y-1">
                      <div className="text-[10px] font-bold uppercase text-emerald-300">Supported by Evidence</div>
                      <ul className="list-disc pl-4 text-slate-300 space-y-0.5">
                        {expl.supported_by_evidence.map((item: string, idx: number) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {Array.isArray(expl.assumptions_or_suggestions) && expl.assumptions_or_suggestions.length > 0 && (
                    <div className="text-xs space-y-1">
                      <div className="text-[10px] font-bold uppercase text-amber-300">Assumptions or Suggestions</div>
                      <ul className="list-disc pl-4 text-slate-300 space-y-0.5">
                        {expl.assumptions_or_suggestions.map((item: string, idx: number) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {sourceLinks.length > 0 && (
                    <div className="text-xs space-y-1">
                      <div className="text-[10px] font-bold uppercase text-sky-300">Source Links</div>
                      <div className="flex flex-wrap gap-1.5">
                        {sourceLinks.map((lnk, idx) => (
                          <a
                            key={idx}
                            href={lnk}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-sky-500/10 border border-sky-500/30 text-sky-300 text-[11px] hover:underline"
                          >
                            {lnk} <ExternalLink className="h-3 w-3" />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* RIGHT: Editable Subject & Body, Sheet Row Preview & Explicit Approval Controls */}
              <div className="lg:col-span-6 space-y-4">
                <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
                    <h3 className="text-sm font-bold text-white">Generated Personalized Email (Editable Before Approval)</h3>
                    <button
                      type="button"
                      disabled={busyAction !== "" || activeReviewItem.import_status === "IMPORTED"}
                      onClick={() =>
                        void callAction("regenerate_item", { item_id: activeReviewItem.id }, {
                          successMessage: () => "Generated a fresh evidence-backed email angle.",
                        })
                      }
                      className="px-3 py-1.5 rounded-lg border border-purple-500/40 bg-purple-500/15 hover:bg-purple-500/25 text-purple-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${busyAction === "regenerate_item" ? "animate-spin" : ""}`} />
                      Regenerate Email
                    </button>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 mb-1">Subject Line</label>
                    <input
                      type="text"
                      value={editSubject}
                      disabled={activeReviewItem.import_status === "IMPORTED"}
                      onChange={(e) => setEditSubject(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 mb-1">Personalized Email Body</label>
                    <textarea
                      rows={11}
                      value={editBody}
                      disabled={activeReviewItem.import_status === "IMPORTED"}
                      onChange={(e) => setEditBody(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-700 bg-slate-950 text-xs text-slate-100 leading-relaxed font-sans"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyAction !== "" || activeReviewItem.import_status === "IMPORTED"}
                      onClick={() =>
                        void callAction("edit_item", {
                          item_id: activeReviewItem.id,
                          subject_line: editSubject,
                          email_body: editBody,
                        }, {
                          successMessage: () => "Manual edits saved & verified against workspace duplicate check.",
                        })
                      }
                      className="px-3.5 py-2 rounded-xl border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                    >
                      <Save className="h-3.5 w-3.5" /> Edit &amp; Save Draft
                    </button>

                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 ml-auto cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowQuotaOverrideOnImport}
                        onChange={(e) => setAllowQuotaOverrideOnImport(e.target.checked)}
                      />
                      <span>Allow quota override if today PKT limit reached</span>
                    </label>
                  </div>

                  {/* Primary Approval / Import Action Buttons */}
                  <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                    {activeReviewItem.import_status === "IMPORT_PENDING" || activeReviewItem.import_status === "IMPORT_FAILED" ? (
                      <button
                        type="button"
                        disabled={busyAction !== ""}
                        onClick={() =>
                          void callAction("retry_import", {
                            item_id: activeReviewItem.id,
                            allow_quota_override: allowQuotaOverrideOnImport,
                          }, {
                            successMessage: (d) => d?.import_result?.message || "Sheet import recovered cleanly.",
                          })
                        }
                        className="w-full py-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <RotateCcw className="h-4 w-4" /> Retry Pending Google Sheet Import
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={
                          busyAction !== "" ||
                          activeReviewItem.import_status === "IMPORTED" ||
                          activeReviewItem.review_status === "REJECTED" ||
                          !editSubject.trim() ||
                          !editBody.trim()
                        }
                        onClick={() =>
                          void callAction("approve_and_import", {
                            item_id: activeReviewItem.id,
                            allow_quota_override: allowQuotaOverrideOnImport,
                          }, {
                            successMessage: (d) =>
                              d?.import_result?.message || "Approved & inserted into Google Sheet!",
                            afterSuccess: (d) => {
                              const nextId = d?.next_prepared?.item?.id || d?.payload?.next_review_item?.id || null;
                              setSelectedReviewItemId(nextId ? Number(nextId) : null);
                            },
                          })
                        }
                        className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <ThumbsUp className="h-4 w-4" />
                        {busyAction === "approve_and_import"
                          ? "Verifying Sheet & Importing..."
                          : activeReviewItem.import_status === "IMPORTED"
                          ? `Already Imported (Sheet Row ${activeReviewItem.sheet_row_number || "?"})`
                          : "Approve & Import to Google Sheet"}
                      </button>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Optional reject note..."
                        className="px-2.5 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
                      />
                      <button
                        type="button"
                        disabled={busyAction !== "" || activeReviewItem.import_status === "IMPORTED"}
                        onClick={() =>
                          void callAction("reject_item", {
                            item_id: activeReviewItem.id,
                            reason: rejectReason.trim() || "Rejected by Master Owner during review",
                          }, {
                            successMessage: () => "Record rejected. Excluded from Google Sheets.",
                            afterSuccess: (d) => {
                              setRejectReason("");
                              setSelectedReviewItemId(d?.payload?.next_review_item?.id ? Number(d.payload.next_review_item.id) : null);
                            },
                          })
                        }
                        className="px-3 py-2 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                      >
                        <ThumbsDown className="h-3.5 w-3.5" /> Reject Record
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== "" || activeReviewItem.import_status === "IMPORTED"}
                        onClick={() =>
                          void callAction("skip_item", { item_id: activeReviewItem.id }, {
                            successMessage: () => "Record skipped for now and moved to next lead.",
                            afterSuccess: (d) => {
                              setSelectedReviewItemId(d?.payload?.next_review_item?.id ? Number(d.payload.next_review_item.id) : null);
                            },
                          })
                        }
                        className="px-3 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                      >
                        <SkipForward className="h-3.5 w-3.5" /> Skip for Now
                      </button>
                    </div>
                  </div>
                </div>

                {/* Exact Mapped Sheet Row Preview */}
                <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-4 space-y-2">
                  <div className="text-xs font-bold text-slate-300">Exact Mapped Google Sheet Row Preview</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                    {[
                      ["Unique Record ID", activeReviewItem.unique_record_id],
                      ["Email Address", activeReviewItem.normalized_email],
                      ["Business Name", activeReviewItem.business_name],
                      ["Scheduled Date", payload?.pkt_now?.pktDate],
                      ["Scheduled Time", payload?.pkt_now?.pktTime],
                      ["Approval Status", activeReviewItem.import_status === "IMPORTED" ? "APPROVED" : "PENDING OWNER CLICK"],
                    ].map(([k, v]) => (
                      <div key={k as string} className="p-2 rounded-lg bg-black/30 border border-white/[0.05]">
                        <div className="text-[10px] text-slate-500">{k}</div>
                        <div className="text-slate-200 font-mono truncate">{v || "—"}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 2: GOOGLE SHEET & COLUMN MAPPING ================= */}
      {activeTab === "sheet" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
              <h2 className="text-sm font-bold text-white">1. Connect Google Account &amp; Sheet</h2>
              <button
                type="button"
                disabled={busyAction !== ""}
                onClick={() => void handleConnectGoogleOAuth()}
                className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Link2 className="h-3.5 w-3.5" /> {gcfg.google_connected ? "Reconnect Google Account" : "Connect Google Account"}
              </button>
            </div>

            <div className="rounded-xl border border-white/[0.06] bg-black/30 p-3 text-xs space-y-1">
              <div>
                OAuth Status:{" "}
                <strong className={gcfg.google_connected ? "text-emerald-400" : "text-amber-300"}>
                  {gcfg.google_connected ? `Connected (${gcfg.connected_google_email || "Google Account"})` : "Not Connected Yet"}
                </strong>
              </div>
              <div>
                Verification Status:{" "}
                <strong className="text-slate-200">{sched.last_connection_status || "NOT_TESTED"}</strong>
              </div>
              {sched.last_connection_error && (
                <div className="text-rose-300 text-[11px]">{sched.last_connection_error}</div>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Google Spreadsheet URL or ID</label>
                <input
                  type="text"
                  value={sheetUrlInput}
                  onChange={(e) => setSheetUrlInput(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white font-mono"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Worksheet Tab Name</label>
                  {sheetInspection?.worksheets?.length > 0 ? (
                    <select
                      value={sheetNameInput}
                      onChange={(e) => setSheetNameInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
                    >
                      {sheetInspection.worksheets.map((w: any) => (
                        <option key={w.sheetId} value={w.title}>
                          {w.title}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={sheetNameInput}
                      onChange={(e) => setSheetNameInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Chrome Profile Label (Optional)</label>
                  <input
                    type="text"
                    value={chromeProfileInput}
                    onChange={(e) => setChromeProfileInput(e.target.value)}
                    placeholder="e.g. Outreach Gmail #1"
                    className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={busyAction !== ""}
                  onClick={() =>
                    void callAction("save_config", {
                      spreadsheet_url: sheetUrlInput,
                      sheet_name: sheetNameInput,
                      chrome_profile_label: chromeProfileInput,
                    }, {
                      successMessage: () => "Google Sheet configuration saved.",
                    })
                  }
                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold cursor-pointer"
                >
                  Save Sheet URL
                </button>
                <button
                  type="button"
                  disabled={busyAction !== ""}
                  onClick={() =>
                    void callAction("inspect_sheet", {
                      spreadsheet_url: sheetUrlInput,
                      sheet_name: sheetNameInput,
                    }, {
                      successMessage: (d) => d?.inspection?.message || "Sheet read connection verified.",
                      afterSuccess: (d) => {
                        setSheetInspection(d.inspection);
                        if (d?.inspection?.column_mapping) setMappingDraft(d.inspection.column_mapping);
                        if (d?.inspection?.selected_worksheet) setSheetNameInput(d.inspection.selected_worksheet);
                      },
                    })
                  }
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                >
                  Verify &amp; Detect Headers
                </button>
                <button
                  type="button"
                  disabled={busyAction !== ""}
                  onClick={() =>
                    void callAction("test_sheet_write", {
                      spreadsheet_url: sheetUrlInput,
                      sheet_name: sheetNameInput,
                      test_write: true,
                    }, {
                      successMessage: (d) => d?.inspection?.message || "Read & Write permissions verified.",
                      afterSuccess: (d) => setSheetInspection(d.inspection),
                    })
                  }
                  className="px-3.5 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-xs font-bold cursor-pointer"
                >
                  Test Write Access
                </button>
              </div>
            </div>
          </div>

          {/* 19-Field Column Mapping */}
          <div className="lg:col-span-7 rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
              <div>
                <h2 className="text-sm font-bold text-white">2. Column Mapping (Sheet Row 1 Headers)</h2>
                <p className="text-[11px] text-slate-400">
                  Detected Headers:{" "}
                  {Array.isArray(sched.detected_headers_json) && sched.detected_headers_json.length > 0
                    ? sched.detected_headers_json.join(", ")
                    : "Click Verify & Detect Headers (or use defaults)"}
                </p>
              </div>
              <button
                type="button"
                disabled={busyAction !== ""}
                onClick={() =>
                  void callAction("save_column_mapping", { column_mapping: mappingDraft }, {
                    successMessage: () => "Column mapping saved cleanly.",
                  })
                }
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" /> Save Column Mapping
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[460px] overflow-y-auto pr-1">
              {(payload?.mappable_fields || []).map((f: any) => (
                <div key={f.key} className="rounded-xl border border-white/[0.06] bg-black/30 p-2.5">
                  <label className="block text-[10px] font-bold text-slate-300 mb-1">
                    {f.label} {f.required && <span className="text-rose-400">*</span>}
                  </label>
                  <input
                    type="text"
                    value={mappingDraft[f.key] ?? f.defaultHeader}
                    onChange={(e) => setMappingDraft((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-xs text-white"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 3: PKT SCHEDULE & FLEXIBLE QUOTAS ================= */}
      {activeTab === "schedule" && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-emerald-400" />
                  Daily Schedule Mode (Asia/Karachi PKT)
                </h2>
                <button
                  type="button"
                  disabled={busyAction !== ""}
                  onClick={() =>
                    void callAction(
                      "save_config",
                      {
                        schedule_mode: scheduleMode,
                        manual_daily_limit: manualDailyLimit,
                        weekly_start_date: weeklyStartDate,
                        weekly_length_days: weeklyLengthDays,
                        weekly_rules: weeklyRules,
                        date_ranges: dateRanges,
                      },
                      {
                        successMessage: () => `Saved ${scheduleMode} schedule rules cleanly.`,
                      }
                    )
                  }
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" /> Save Schedule Settings
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    { id: "MANUAL_DAILY", title: "Manual Daily Limit", sub: "Fixed PKT quota e.g. 5 or 10/day" },
                    { id: "DATE_RANGE", title: "Multiple Date Ranges", sub: "Specific date windows + limits" },
                    { id: "WEEKLY_SCHEDULE", title: "Week-by-Week Ramp", sub: "Week 1=5, Week 2=10, Week 3=15..." },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setScheduleMode(m.id)}
                    className={`p-3 rounded-xl border text-left cursor-pointer ${
                      scheduleMode === m.id
                        ? "border-emerald-500 bg-emerald-500/15 text-white"
                        : "border-slate-800 bg-slate-950/60 text-slate-400 hover:text-white"
                    }`}
                  >
                    <div className="text-xs font-bold">{m.title}</div>
                    <div className="text-[10px] mt-0.5 opacity-80">{m.sub}</div>
                  </button>
                ))}
              </div>

              <div className="rounded-xl border border-white/[0.06] bg-black/30 p-3.5 space-y-2">
                <label className="block text-[11px] font-semibold text-slate-300">
                  Default / Manual Daily Limit (1–2000)
                </label>
                <input
                  type="number"
                  min={1}
                  max={2000}
                  value={manualDailyLimit}
                  onChange={(e) => setManualDailyLimit(Math.max(1, Math.min(2000, Number(e.target.value) || 5)))}
                  className="w-36 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-xs text-white font-mono"
                />
              </div>

              {scheduleMode === "DATE_RANGE" && (
                <div className="space-y-3 rounded-xl border border-white/[0.06] bg-black/30 p-4">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-white">Date Range Quota Rules (PKT YYYY-MM-DD)</div>
                    <button
                      type="button"
                      onClick={() => {
                        const dt = payload?.pkt_now?.pktDate || "2026-12-16";
                        setDateRanges((prev) => [
                          ...prev,
                          { id: `range-${Date.now()}`, label: `Window ${prev.length + 1}`, start_date: dt, end_date: dt, daily_limit: 10 },
                        ]);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="h-3 w-3" /> Add Date Range
                    </button>
                  </div>
                  {dateRanges.map((r, idx) => (
                    <div key={r.id || idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-slate-950 p-2 rounded-lg border border-slate-800">
                      <input
                        type="text"
                        value={r.label}
                        onChange={(e) =>
                          setDateRanges((prev) => prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))
                        }
                        placeholder="Label"
                        className="sm:col-span-3 px-2 py-1 rounded border border-slate-700 bg-black text-xs text-white"
                      />
                      <input
                        type="date"
                        value={r.start_date}
                        onChange={(e) =>
                          setDateRanges((prev) => prev.map((x, i) => (i === idx ? { ...x, start_date: e.target.value } : x)))
                        }
                        className="sm:col-span-3 px-2 py-1 rounded border border-slate-700 bg-black text-xs text-white"
                      />
                      <input
                        type="date"
                        value={r.end_date}
                        onChange={(e) =>
                          setDateRanges((prev) => prev.map((x, i) => (i === idx ? { ...x, end_date: e.target.value } : x)))
                        }
                        className="sm:col-span-3 px-2 py-1 rounded border border-slate-700 bg-black text-xs text-white"
                      />
                      <input
                        type="number"
                        min={0}
                        max={2000}
                        value={r.daily_limit}
                        onChange={(e) =>
                          setDateRanges((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, daily_limit: Number(e.target.value) || 0 } : x))
                          )
                        }
                        className="sm:col-span-2 px-2 py-1 rounded border border-slate-700 bg-black text-xs text-white font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setDateRanges((prev) => prev.filter((_, i) => i !== idx))}
                        className="sm:col-span-1 text-rose-400 hover:text-rose-300 flex justify-center cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {scheduleMode === "WEEKLY_SCHEDULE" && (
                <div className="space-y-3 rounded-xl border border-white/[0.06] bg-black/30 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-white">Week-by-Week Quota Configuration</div>
                    <button
                      type="button"
                      onClick={() =>
                        setWeeklyRules((prev) => [
                          ...prev,
                          {
                            week: prev.length + 1,
                            daily_limit: Math.min(2000, (prev[prev.length - 1]?.daily_limit || 5) + 5),
                          },
                        ])
                      }
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="h-3 w-3" /> Add Week
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">Schedule Start Date (PKT)</label>
                      <input
                        type="date"
                        value={weeklyStartDate}
                        onChange={(e) => setWeeklyStartDate(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">Days per Week (default 7)</label>
                      <input
                        type="number"
                        min={1}
                        max={31}
                        value={weeklyLengthDays}
                        onChange={(e) => setWeeklyLengthDays(Math.max(1, Math.min(31, Number(e.target.value) || 7)))}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-white font-mono"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {weeklyRules.map((w, idx) => (
                      <div key={idx} className="p-2 rounded-lg border border-slate-800 bg-slate-950 flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-300">Week {w.week}</span>
                        <input
                          type="number"
                          min={0}
                          max={2000}
                          value={w.daily_limit}
                          onChange={(e) =>
                            setWeeklyRules((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, daily_limit: Number(e.target.value) || 0 } : x))
                            )
                          }
                          className="w-16 px-2 py-1 rounded border border-slate-700 bg-black text-xs text-white font-mono"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right: Today Manual Override + Counter Reset Only + 7-Day Preview */}
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-3">
                <h3 className="text-sm font-bold text-white">Today PKT Override &amp; Safe Counter Reset</h3>
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Today Override Limit</label>
                    <input
                      type="number"
                      min={0}
                      max={2000}
                      value={overrideTodayLimit}
                      onChange={(e) => setOverrideTodayLimit(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Reason</label>
                    <input
                      type="text"
                      value={overrideTodayReason}
                      onChange={(e) => setOverrideTodayReason(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-white"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busyAction !== ""}
                    onClick={() =>
                      void callAction("override_today_quota", {
                        limit: overrideTodayLimit,
                        reason: overrideTodayReason,
                      }, {
                        successMessage: () => `Today's PKT quota overridden to ${overrideTodayLimit}.`,
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer"
                  >
                    Set Today Override
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== ""}
                    onClick={() =>
                      void callAction("override_today_quota", { clear: true }, {
                        successMessage: () => "Cleared today's manual override.",
                      })
                    }
                    className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
                  >
                    Clear Override
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== ""}
                    onClick={() => {
                      if (window.confirm("Reset ONLY today's PKT quota counter baseline? Existing Google Sheet rows and history remain completely untouched.")) {
                        void callAction("reset_today_counters", {}, {
                          successMessage: () => "Today's PKT counter reset to 0 cleanly (all history & Sheet rows preserved).",
                        });
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-200 text-xs font-bold cursor-pointer ml-auto"
                  >
                    Reset Today Counter Only
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-2.5">
                <h3 className="text-sm font-bold text-white">7-Day PKT Schedule Preview</h3>
                <div className="space-y-1.5 text-xs">
                  {upcomingDates.map((d) => (
                    <div key={d.date} className="flex items-center justify-between p-2 rounded-lg bg-black/30 border border-white/[0.05]">
                      <span className="font-mono text-slate-300">{d.date}</span>
                      <span className="text-[11px] text-slate-400 truncate max-w-[160px]">{d.rule_label}</span>
                      <span className="font-mono font-bold text-emerald-300">{d.target_limit}/day</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Weekly Progress Summary Table */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-3">
            <h3 className="text-sm font-bold text-white">Week-by-Week Progress Summary (Asia/Karachi PKT)</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[10px] uppercase text-slate-400">
                    <th className="py-2 px-3">Week</th>
                    <th className="py-2 px-3">PKT Date Range</th>
                    <th className="py-2 px-3">Daily Limit</th>
                    <th className="py-2 px-3">Imported Count</th>
                    <th className="py-2 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {weeklySummary.map((w) => (
                    <tr key={w.week} className={w.is_current_week ? "bg-emerald-500/5" : ""}>
                      <td className="py-2 px-3 font-bold text-white">Week {w.week}</td>
                      <td className="py-2 px-3 font-mono text-slate-300">{w.start_date} .. {w.end_date}</td>
                      <td className="py-2 px-3 font-mono text-amber-300">{w.daily_limit}/day</td>
                      <td className="py-2 px-3 font-mono text-emerald-300">{w.imported_count}</td>
                      <td className="py-2 px-3">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${w.is_current_week ? "bg-emerald-500/20 text-emerald-300" : "bg-slate-800 text-slate-400"}`}>
                          {w.is_current_week ? "CURRENT WEEK" : w.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 4: LEAD SOURCES & CSV/XLSX IMPORT ================= */}
      {activeTab === "sources" && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-4 max-w-4xl">
          <div className="border-b border-white/[0.06] pb-3">
            <h2 className="text-sm font-bold text-white">Extract Leads Safely into Daily Review Queue</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Reads strictly in read-only mode from existing modules without modifying your running Enrichment batch, Maps sessions, or Distributor history. Extracted records enter <code>PENDING_EXTRACT</code> until approved 1-by-1.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: "ENRICHMENT_BATCH", label: "Business Enrichment Batch" },
                { id: "DISTRIBUTOR", label: "Lead Distributor Batch" },
                { id: "SAVED_LEADS", label: "Saved Workspace Leads" },
                { id: "MAIN_POOL", label: "Main Mail Merge Pool" },
                { id: "FILE_ROWS", label: "Upload CSV / XLSX File" },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setSourceType(s.id);
                  if (s.id === "ENRICHMENT_BATCH") {
                    setSelectedBatchId(String(payload?.sources?.enrichment_batches?.[0]?.id || ""));
                  } else if (s.id === "DISTRIBUTOR") {
                    setSelectedBatchId(String(payload?.sources?.distributions?.[0]?.id || ""));
                  }
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                  sourceType === s.id
                    ? "bg-emerald-600 border-emerald-500 text-white"
                    : "bg-slate-950 border-slate-800 text-slate-400 hover:text-white"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {sourceType === "ENRICHMENT_BATCH" && (
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Select Enrichment Batch (Read-Only Safe Extraction)</label>
              <select
                value={selectedBatchId}
                onChange={(e) => setSelectedBatchId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
              >
                {(payload?.sources?.enrichment_batches || []).map((b: any) => (
                  <option key={b.id} value={b.id}>
                    {b.name} — {Number(b.with_email || 0).toLocaleString()} emails ({b.status})
                  </option>
                ))}
              </select>
            </div>
          )}

          {sourceType === "DISTRIBUTOR" && (
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Select Lead Distributor Batch</label>
              <select
                value={selectedBatchId}
                onChange={(e) => setSelectedBatchId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
              >
                {(payload?.sources?.distributions || []).length === 0 ? (
                  <option value="">No distributions found yet</option>
                ) : (
                  (payload?.sources?.distributions || []).map((d: any) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.total_valid_leads} unique leads across {d.sender_count} accounts)
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          {sourceType === "SAVED_LEADS" && (
            <div className="p-3 rounded-xl bg-black/30 border border-white/[0.06] text-xs text-slate-300">
              Available Saved Leads with email addresses: <strong>{Number(payload?.sources?.saved_leads_with_email || 0).toLocaleString()}</strong>
            </div>
          )}

          {sourceType === "FILE_ROWS" && (
            <div className="space-y-2">
              <label className="block text-[11px] text-slate-400">Upload CSV or XLSX with Business &amp; Email Columns</label>
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={(e) => void handleFileUpload(e.target.files?.[0] || null)}
                className="w-full text-xs file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-emerald-600 file:text-white border border-slate-700 rounded-xl p-1.5 bg-slate-950 cursor-pointer"
              />
            </div>
          )}

          <div className="flex flex-wrap items-end gap-3 pt-2">
            <div>
              <label className="block text-[10px] text-slate-400 mb-1">Max Records to Extract</label>
              <input
                type="number"
                min={1}
                max={2000}
                value={extractLimit}
                onChange={(e) => setExtractLimit(Math.max(1, Math.min(2000, Number(e.target.value) || 100)))}
                className="w-28 px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white font-mono"
              />
            </div>
            <button
              type="button"
              disabled={busyAction !== "" || (sourceType === "FILE_ROWS" && uploadedFileRows.length === 0)}
              onClick={() =>
                void callAction(
                  "import_source",
                  {
                    source_type: sourceType,
                    source_batch_id: selectedBatchId,
                    source_name: uploadedFileName || undefined,
                    rows: sourceType === "FILE_ROWS" ? uploadedFileRows : undefined,
                    limit: extractLimit,
                  },
                  {
                    successMessage: (d) =>
                      `Extracted ${d?.import_summary?.extracted_eligible || 0} lead(s) cleanly (${d?.import_summary?.duplicates_detected || 0} duplicates skipped). Ready for 1-by-1 review!`,
                    afterSuccess: () => setActiveTab("review"),
                  }
                )
              }
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer"
            >
              <Upload className="h-4 w-4" />
              {busyAction === "import_source" ? "Extracting & Deduplicating..." : "Extract into Daily Review Queue"}
            </button>
          </div>
        </div>
      )}

      {/* ================= TAB 5: ALL QUEUE & IMPORTED RECORDS ================= */}
      {activeTab === "records" && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={recordsSearchQuery}
                  onChange={(e) => setRecordsSearchQuery(e.target.value)}
                  placeholder="Search business, email, ID..."
                  className="pl-8 pr-3 py-1.5 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
                />
              </div>
              <select
                value={recordsStatusFilter}
                onChange={(e) => setRecordsStatusFilter(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="READY_FOR_REVIEW">Ready for Review</option>
                <option value="PENDING_EXTRACT">Pending Extract</option>
                <option value="IMPORTED">Imported to Google Sheet</option>
                <option value="IMPORT_PENDING">Import Pending / Failed</option>
                <option value="REJECTED">Rejected</option>
                <option value="SKIPPED">Skipped</option>
                <option value="NEEDS_EVIDENCE">Needs Evidence</option>
                <option value="DUPLICATE_DETECTED">Duplicate Detected</option>
              </select>
            </div>
            <span className="text-xs text-slate-400">Showing {filteredRecords.length} record(s)</span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-950 border-b border-slate-800 text-[10px] uppercase text-slate-400">
                  <th className="py-2.5 px-3">Business &amp; Record ID</th>
                  <th className="py-2.5 px-3">Email</th>
                  <th className="py-2.5 px-3">Review Status</th>
                  <th className="py-2.5 px-3">Sheet Import</th>
                  <th className="py-2.5 px-3">PKT Timestamp</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filteredRecords.map((it: any) => (
                  <tr key={it.id} className="hover:bg-white/[0.02]">
                    <td className="py-2 px-3">
                      <div className="font-bold text-white truncate max-w-[210px]">{it.business_name || "—"}</div>
                      <div className="text-[10px] font-mono text-slate-500">{it.unique_record_id}</div>
                    </td>
                    <td className="py-2 px-3 font-mono text-emerald-300">{it.normalized_email}</td>
                    <td className="py-2 px-3">
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 text-[10px] font-bold">
                        {it.review_status}
                      </span>
                    </td>
                    <td className="py-2 px-3">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          it.import_status === "IMPORTED"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : it.import_status === "IMPORT_PENDING" || it.import_status === "IMPORT_FAILED"
                            ? "bg-rose-500/20 text-rose-300"
                            : "bg-slate-900 text-slate-400"
                        }`}
                      >
                        {it.import_status}
                        {it.sheet_row_number ? ` (Row ${it.sheet_row_number})` : ""}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-400">
                      {it.imported_pkt_date ? `${it.imported_pkt_date} ${it.imported_pkt_time || ""}` : "—"}
                    </td>
                    <td className="py-2 px-3 text-right space-x-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedReviewItemId(Number(it.id));
                          setActiveTab("review");
                        }}
                        className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Inspect
                      </button>
                      {(it.review_status === "SKIPPED" || it.review_status === "NEEDS_EVIDENCE") && it.import_status !== "IMPORTED" && (
                        <button
                          type="button"
                          onClick={() => void callAction("requeue_item", { item_id: it.id })}
                          className="px-2.5 py-1 rounded border border-sky-500/40 text-sky-300 text-[11px] cursor-pointer"
                        >
                          Requeue
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= TAB 6: AUDIT LOGS & HISTORY ================= */}
      {activeTab === "audit" && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-3">
          <h2 className="text-sm font-bold text-white">Persistent Audit Trail (Asia/Karachi PKT)</h2>
          {auditLogs.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400 border border-dashed border-slate-800 rounded-xl">
              No Daily Mail Merge actions logged yet.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-950 border-b border-slate-800 text-[10px] uppercase text-slate-400">
                    <th className="py-2 px-3">PKT Time</th>
                    <th className="py-2 px-3">Action</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Actor</th>
                    <th className="py-2 px-3">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {auditLogs.map((a: any) => (
                    <tr key={a.id}>
                      <td className="py-2 px-3 font-mono text-slate-400 whitespace-nowrap">
                        {a.pkt_date} {a.pkt_time}
                      </td>
                      <td className="py-2 px-3 font-bold text-sky-300 whitespace-nowrap">{a.action}</td>
                      <td className="py-2 px-3">
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] font-bold">{a.status}</span>
                      </td>
                      <td className="py-2 px-3 text-slate-300">{a.actor_label || "System"}</td>
                      <td className="py-2 px-3 text-slate-200">{a.detail || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function DailyMailMergeManagerPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 flex items-center gap-2 text-xs text-slate-400">
          <RefreshCw className="h-4 w-4 animate-spin text-emerald-400" /> Loading Daily Mail Merge Manager...
        </div>
      }
    >
      <DailyMailMergeInner />
    </Suspense>
  );
}
