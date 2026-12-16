"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as XLSX from "xlsx";
import { useAuth } from "@/lib/auth-context";
import {
  FileSpreadsheet,
  ExternalLink,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Send,
  Pause,
  Play,
  Upload,
  Database,
  Lock,
  Unlink,
  Link2,
  Edit3,
  Save,
  Info,
  X,
} from "lucide-react";

export default function GoogleSheetsMailMergeStudioPage() {
  const { user, loading: authLoading } = useAuth();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const hasLoadedRef = useRef(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [config, setConfig] = useState<any>(null);
  const [oauthRedirectUri, setOauthRedirectUri] = useState("");
  const [poolStats, setPoolStats] = useState<any>({ ready_count: 0, moved_count: 0, skipped_dup_count: 0, total_count: 0 });
  const [poolItems, setPoolItems] = useState<any[]>([]);
  const [transfers, setTransfers] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [poolStatusTab, setPoolStatusTab] = useState<"READY" | "MOVED_TO_SHEET" | "ALL">("READY");

  // Config inputs
  const [sheetUrl, setSheetUrl] = useState("");
  const [sheetName, setSheetName] = useState("Sheet1");
  const [chromeProfileLabel, setChromeProfileLabel] = useState("");
  const [campaignSubject, setCampaignSubject] = useState("");
  const [senderDisplayName, setSenderDisplayName] = useState("");
  const [scheduleMode, setScheduleMode] = useState<"MANUAL" | "DAILY" | "WEEKLY_RAMP">("WEEKLY_RAMP");
  const [dailyQuota, setDailyQuota] = useState(5);
  const [week1Quota, setWeek1Quota] = useState(5);
  const [week2Quota, setWeek2Quota] = useState(10);
  const [savingConfig, setSavingConfig] = useState(false);

  // Import & Transfer
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [importing, setImporting] = useState(false);
  const [transferCount, setTransferCount] = useState<number>(5);
  const [transferring, setTransferring] = useState(false);

  // Edit Pool Item modal
  const [editingItem, setEditingItem] = useState<any>(null);
  const [editSubject, setEditSubject] = useState("");
  const [editBody, setEditBody] = useState("");
  const [savingItem, setSavingItem] = useState(false);

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const authHeaders = () => ({
    "Content-Type": "application/json",
    ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
  });

  const loadStudio = async (statusOverride?: "READY" | "MOVED_TO_SHEET" | "ALL", silent = false) => {
    if (!silent && !hasLoadedRef.current) {
      setLoading(true);
    } else if (!silent) {
      setRefreshing(true);
    }
    try {
      const tab = statusOverride || poolStatusTab;
      const res = await fetch(`/api/mail-merge?pool_status=${tab}`, {
        headers: authHeaders(),
        cache: "no-store",
      });
      if (res.status === 403 || res.status === 401) {
        setForbidden(true);
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data?.detail || "Failed loading Google Sheets Mail Merge Studio");
        return;
      }
      setForbidden(false);
      setConfig(data.config);
      setOauthRedirectUri(data.oauth_redirect_uri || "");
      setPoolStats(data.pool_stats || {});
      setPoolItems(data.pool_items || []);
      setTransfers(data.transfers || []);
      setBatches(data.enrichment_batches || []);
      if (!selectedBatchId && data.enrichment_batches?.[0]?.id) {
        setSelectedBatchId(data.enrichment_batches[0].id);
      }

      if (data.config) {
        setSheetUrl(data.config.spreadsheet_url || "");
        setSheetName(data.config.sheet_name || "Sheet1");
        setChromeProfileLabel(data.config.chrome_profile_label || "");
        setCampaignSubject(data.config.campaign_subject || "");
        setSenderDisplayName(data.config.sender_display_name || "");
        setScheduleMode(data.config.schedule_mode || "WEEKLY_RAMP");
        setDailyQuota(Number(data.config.daily_quota || 5));
        setWeek1Quota(Number(data.config.week1_daily_quota || 5));
        setWeek2Quota(Number(data.config.week2_daily_quota || 10));
        setTransferCount(Number(data.config.effective_daily_quota || data.config.daily_quota || 5));
      }
    } catch (e: any) {
      if (!silent || !hasLoadedRef.current) {
        setError(e?.message || "Connection error");
      }
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!authLoading && user) {
      void loadStudio();
    }
  }, [authLoading, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSaveConfig = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSavingConfig(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/mail-merge", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "save_config",
          spreadsheet_url: sheetUrl.trim(),
          sheet_name: sheetName.trim() || "Sheet1",
          chrome_profile_label: chromeProfileLabel.trim(),
          campaign_subject: campaignSubject.trim(),
          sender_display_name: senderDisplayName.trim(),
          schedule_mode: scheduleMode,
          daily_quota: dailyQuota,
          week1_daily_quota: week1Quota,
          week2_daily_quota: week2Quota,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.detail || "Could not save configuration.");
        return;
      }
      setConfig(data.config);
      setSuccess("Google Sheets Mail Merge configuration saved.");
    } finally {
      setSavingConfig(false);
    }
  };

  const handleConnectGoogleSheets = async () => {
    setError("");
    const res = await fetch("/api/mail-merge/oauth/url", { headers: authHeaders() });
    const data = await res.json();
    if (!res.ok || !data?.auth_url) {
      setError(data?.detail || "Could not generate Google Sheets authorization URL.");
      return;
    }
    window.location.href = data.auth_url;
  };

  const handleDisconnectGoogle = async () => {
    if (!confirm("Disconnect this Google Sheets OAuth connection?")) return;
    await fetch("/api/mail-merge", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ action: "disconnect_google" }),
    });
    setSuccess("Google Sheets OAuth disconnected.");
    await loadStudio();
  };

  const handleTogglePause = async () => {
    const res = await fetch("/api/mail-merge", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ action: "save_config", is_paused: !config?.is_paused }),
    });
    const d = await res.json();
    if (res.ok) {
      setConfig(d.config);
      setSuccess(d.config.is_paused ? "Mail Merge transfers paused." : "Mail Merge transfers resumed.");
    }
  };

  const handleImportEnrichment = async () => {
    if (!selectedBatchId) return;
    setImporting(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/mail-merge", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ action: "import_enrichment_batch", batch_id: selectedBatchId, filter: "only_email" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.detail || "Batch import failed");
        return;
      }
      setSuccess(
        `Added ${data.imported_count} new unique lead(s) to Mail Merge Pool (${data.duplicates_skipped} already in pool).`
      );
      await loadStudio("READY");
    } finally {
      setImporting(false);
    }
  };

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    setImporting(true);
    setError("");
    setSuccess("");
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const rows: any[] = [];
      for (const sName of wb.SheetNames) {
        if (sName.toLowerCase().includes("summary") || sName.toLowerCase().includes("error")) continue;
        const ws = wb.Sheets[sName];
        if (!ws) continue;
        const raw = XLSX.utils.sheet_to_json<Record<string, any>>(ws, { defval: "" });
        for (const r of raw) {
          const norm: Record<string, string> = {};
          for (const [k, v] of Object.entries(r)) {
            norm[k.toLowerCase().replace(/[^a-z0-9]/g, "")] = String(v ?? "").trim();
          }
          const email = norm.email || norm.primaryemail || norm.businessemail || norm.contactemail || "";
          if (!email) continue;
          rows.push({
            email,
            business_name: norm.businessname || norm.companyname || norm.company || "",
            first_name: norm.firstname || "",
            last_name: norm.lastname || "",
            website: norm.website || norm.websiteurl || "",
            phone: norm.normalizedphone || norm.phone || "",
            original_keyword: norm.originalkeyword || norm.keyword || "",
            personalized_subject: norm.personalizedsubject || norm.subject || "",
            personalized_body: norm.personalizedemailbody || norm.personalizedbody || norm.emailbody || "",
            review_summary: norm.negativereviewsummary || norm.reviewsummary || "",
          });
        }
      }
      const res = await fetch("/api/mail-merge", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ action: "import_rows", source_name: file.name, rows }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.detail || "File import failed");
        return;
      }
      setSuccess(
        `Imported ${data.imported_count} new unique lead(s) from "${file.name}" (${data.duplicates_skipped} duplicates skipped).`
      );
      await loadStudio("READY");
    } catch (e: any) {
      setError(e?.message || "Failed reading spreadsheet");
    } finally {
      setImporting(false);
    }
  };

  const handleTransferCut = async () => {
    if (config?.is_paused) {
      setError("Resume transfers before running a Sheet CUT batch.");
      return;
    }
    setTransferring(true);
    setError("");
    setSuccess("");
    try {
      const idempKey = `mm-ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await fetch("/api/mail-merge/transfer", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ requested_count: transferCount, idempotency_key: idempKey }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.detail || "Sheet CUT transfer failed");
        return;
      }
      setSuccess(
        `Transactional CUT complete: ${data.transferred_count} lead(s) appended to "${config?.sheet_name || "Sheet1"}" (${data.skipped_duplicate_count} duplicate(s) already in Sheet).`
      );
      await loadStudio();
    } finally {
      setTransferring(false);
    }
  };

  if (loading || authLoading) {
    return (
      <div className="p-10 flex items-center gap-2 text-xs text-slate-400">
        <RefreshCw className="h-4 w-4 animate-spin text-emerald-400" /> Loading Google Sheets Native Mail Merge Studio...
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="max-w-xl mx-auto mt-14 rounded-2xl border border-rose-500/30 bg-[#0d121f] p-8 text-center space-y-3">
        <Lock className="h-9 w-9 text-rose-400 mx-auto" />
        <h2 className="text-lg font-bold text-white">Restricted Feature</h2>
        <p className="text-xs text-slate-400">
          Google Sheets Mail Merge Studio is Master Owner-controlled and has not been enabled for your workspace.
        </p>
        <Link href="/app" className="inline-block px-4 py-2 rounded-xl bg-white/10 text-xs font-bold text-white">
          Return to Dashboard
        </Link>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              Owner Controlled • Native Sheets Bridge
            </span>
          </div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <FileSpreadsheet className="h-6 w-6 text-emerald-400" />
            Google Sheets Native Mail Merge Studio
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Idempotent Transactional CUT of unique leads with personalized subject &amp; body into your target Google Sheet for native Gmail Mail Merge.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/app/admin/daily-mail-merge"
            className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            Open Daily Mail Merge Manager
          </Link>
          {config?.spreadsheet_url && (
            <a
              href={config.spreadsheet_url}
              target="_blank"
              rel="noopener noreferrer"
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open Google Sheet{config.chrome_profile_label ? ` (${config.chrome_profile_label})` : ""}
            </a>
          )}
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadStudio(undefined, false)}
            className="px-3 py-2 rounded-xl border border-white/10 bg-white/[0.04] text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-emerald-400" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" /> <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> <span>{success}</span>
        </div>
      )}

      {/* Truthfulness Notice */}
      <div className="rounded-2xl border border-blue-500/25 bg-blue-500/[0.06] p-4 flex items-start gap-3 text-xs text-blue-100">
        <Info className="h-4 w-4 text-blue-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-bold">How Transactional CUT + Native Gmail Mail Merge Works</div>
          <p className="text-slate-300">
            Leads enter the Pool as <code>READY</code>. When you trigger a transfer, USMAN AI GTM deduplicates against Sheet Column A and writes rows via the Google Sheets API. Rows ONLY change to <code>MOVED_TO_SHEET</code> after Google Sheets returns HTTP 200 OK. Inside your Google Sheet, use Gmail&apos;s built-in <strong>Mail Merge</strong> (in the Chrome profile labeled here) to send directly from Gmail using the Sheet&apos;s Email / First Name / Subject / Email Body columns.
          </p>
        </div>
      </div>

      {/* Live DB KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-4">
          <div className="text-[11px] text-slate-400">Pool Ready (Unsent Queue)</div>
          <div className="text-2xl font-extrabold text-white mt-1">{Number(poolStats.ready_count || 0).toLocaleString()}</div>
        </div>
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-4">
          <div className="text-[11px] text-slate-400">Moved to Sheet (CUT Complete)</div>
          <div className="text-2xl font-extrabold text-emerald-400 mt-1">{Number(poolStats.moved_count || 0).toLocaleString()}</div>
        </div>
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-4">
          <div className="text-[11px] text-slate-400">Active Daily Quota</div>
          <div className="text-2xl font-extrabold text-amber-300 mt-1">
            {config?.effective_daily_quota || 5}/day
            <span className="text-[10px] text-slate-400 font-normal ml-1.5">({config?.schedule_mode || "MANUAL"})</span>
          </div>
        </div>
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-4">
          <div className="text-[11px] text-slate-400">Sheets OAuth Status</div>
          <div className={`text-sm font-extrabold mt-2 ${config?.google_connected ? "text-emerald-400" : "text-amber-300"}`}>
            {config?.google_connected ? `Connected (${config.connected_google_email || "Google Account"})` : "Not Connected Yet"}
          </div>
        </div>
      </div>

      {/* Setup + Import Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Step 1 & 3: OAuth, Sheet URL & Schedule */}
        <form onSubmit={handleSaveConfig} className="lg:col-span-7 rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
            <h2 className="text-sm font-bold text-white">1. Google Sheet &amp; Schedule Configuration</h2>
            <div className="flex items-center gap-2">
              {config?.google_connected ? (
                <button
                  type="button"
                  onClick={handleDisconnectGoogle}
                  className="px-3 py-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs font-bold inline-flex items-center gap-1"
                >
                  <Unlink className="h-3.5 w-3.5" /> Disconnect Sheets OAuth
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleConnectGoogleSheets}
                  className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Link2 className="h-3.5 w-3.5" /> Connect Google Sheets OAuth
                </button>
              )}
            </div>
          </div>

          {oauthRedirectUri && (
            <div className="text-[10px] text-slate-400 bg-black/40 border border-white/[0.06] rounded-lg px-3 py-2 font-mono break-all">
              Authorized Redirect URI required in Google Cloud Console: <strong className="text-slate-200">{oauthRedirectUri}</strong>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">Google Spreadsheet URL</label>
              <input
                type="url"
                value={sheetUrl}
                onChange={(e) => setSheetUrl(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/..."
                className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">Tab / Sheet Name</label>
              <input
                type="text"
                value={sheetName}
                onChange={(e) => setSheetName(e.target.value)}
                placeholder="Sheet1"
                className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">Chrome Profile Reminder Label</label>
              <input
                type="text"
                value={chromeProfileLabel}
                onChange={(e) => setChromeProfileLabel(e.target.value)}
                placeholder="e.g. Work Chrome Profile"
                className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">Default Mail Merge Subject</label>
              <input
                type="text"
                value={campaignSubject}
                onChange={(e) => setCampaignSubject(e.target.value)}
                placeholder="Fallback if row has no custom subject"
                className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">Sender Name Label</label>
              <input
                type="text"
                value={senderDisplayName}
                onChange={(e) => setSenderDisplayName(e.target.value)}
                placeholder="Usman — USMAN AI GTM"
                className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-1">
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">Quota Mode</label>
              <select
                value={scheduleMode}
                onChange={(e) => setScheduleMode(e.target.value as any)}
                className="w-full rounded-xl border border-white/10 bg-[#070b12] px-2.5 py-2 text-xs text-white"
              >
                <option value="MANUAL">Manual Batch</option>
                <option value="DAILY">Daily Quota</option>
                <option value="WEEKLY_RAMP">Weekly Warmup Ramp</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">Week 1 / Day</label>
              <input
                type="number"
                min={1}
                max={2000}
                value={week1Quota}
                onChange={(e) => setWeek1Quota(Number(e.target.value) || 5)}
                className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">Week 2+ / Day</label>
              <input
                type="number"
                min={1}
                max={2000}
                value={week2Quota}
                onChange={(e) => setWeek2Quota(Number(e.target.value) || 10)}
                className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">Steady Quota</label>
              <input
                type="number"
                min={1}
                max={2000}
                value={dailyQuota}
                onChange={(e) => setDailyQuota(Number(e.target.value) || 5)}
                className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
            <button
              type="button"
              onClick={handleTogglePause}
              className={`px-3 py-2 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 ${
                config?.is_paused
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                  : "border-white/10 bg-white/[0.04] text-slate-300"
              }`}
            >
              {config?.is_paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              {config?.is_paused ? "Resume Transfers" : "Pause Transfers"}
            </button>

            <button
              type="submit"
              disabled={savingConfig}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Save className="h-3.5 w-3.5" />
              {savingConfig ? "Saving..." : "Save Sheet Settings"}
            </button>
          </div>
        </form>

        {/* Step 2: Import Pool + Execute CUT */}
        <div className="lg:col-span-5 rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-4">
          <h2 className="text-sm font-bold text-white pb-2 border-b border-white/[0.06]">
            2. Load Lead Pool &amp; Transfer (CUT)
          </h2>

          {/* Import from Enrichment */}
          <div className="space-y-2">
            <label className="text-[11px] font-semibold text-slate-300 flex items-center gap-1.5">
              <Database className="h-3.5 w-3.5 text-purple-400" /> Import from Enrichment Batch
            </label>
            <div className="flex gap-2">
              <select
                value={selectedBatchId}
                onChange={(e) => setSelectedBatchId(e.target.value)}
                className="flex-1 rounded-xl border border-white/10 bg-[#070b12] px-2.5 py-2 text-xs text-white"
              >
                <option value="">Select enrichment batch...</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.with_email} emails)
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={importing || !selectedBatchId}
                onClick={handleImportEnrichment}
                className="px-3 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold disabled:opacity-40"
              >
                Import
              </button>
            </div>
          </div>

          {/* Or Upload XLSX/CSV */}
          <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
            <label className="text-[11px] font-semibold text-slate-300 flex items-center gap-1.5">
              <Upload className="h-3.5 w-3.5 text-emerald-400" /> Or Upload XLSX / CSV File
            </label>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleFileUpload(e.target.files?.[0] || null)}
              className="w-full text-[11px] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-emerald-600 file:text-white file:font-bold text-slate-400"
            />
          </div>

          {/* Transactional CUT Execute */}
          <div className="pt-3 border-t border-white/[0.06] space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <label className="text-slate-300 font-semibold">Batch Size to Move Now:</label>
              <input
                type="number"
                min={1}
                max={500}
                value={transferCount}
                onChange={(e) => setTransferCount(Math.max(1, Math.min(500, Number(e.target.value) || 5)))}
                className="w-24 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1 text-xs text-white font-mono"
              />
            </div>
            <button
              type="button"
              disabled={transferring || !config?.google_connected || !config?.spreadsheet_id || Number(poolStats.ready_count || 0) === 0 || config?.is_paused}
              onClick={handleTransferCut}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Send className="h-4 w-4" />
              {transferring
                ? "Writing to Google Sheet..."
                : `Transfer Next ${Math.min(transferCount, Number(poolStats.ready_count || 0))} Lead(s) to Sheet (CUT)`}
            </button>
            {config?.last_error && (
              <div className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2">
                Last Error: {config.last_error}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Pool Table + Transfer History */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-white">Mail Merge Lead Pool</h3>
          <div className="flex items-center gap-1.5 text-xs">
            {(["READY", "MOVED_TO_SHEET", "ALL"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setPoolStatusTab(tab);
                  void loadStudio(tab, true);
                }}
                className={`px-3 py-1 rounded-lg border font-semibold cursor-pointer ${
                  poolStatusTab === tab
                    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                    : "border-white/10 bg-white/[0.02] text-slate-400"
                }`}
              >
                {tab === "READY" ? `Ready (${poolStats.ready_count || 0})` : tab === "MOVED_TO_SHEET" ? `Moved (${poolStats.moved_count || 0})` : `All (${poolStats.total_count || 0})`}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-white/[0.06]">
          <table className="w-full text-left text-xs">
            <thead className="bg-white/[0.03] text-slate-400 uppercase text-[10px]">
              <tr>
                <th className="px-3 py-2">Email</th>
                <th className="px-3 py-2">Business</th>
                <th className="px-3 py-2">Subject</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Moved / Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-slate-300">
              {poolItems.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    No records in this view. Import from Enrichment Batch or upload an XLSX/CSV above.
                  </td>
                </tr>
              ) : (
                poolItems.map((it) => (
                  <tr key={it.id} className="hover:bg-white/[0.02]">
                    <td className="px-3 py-2 font-mono text-white">{it.recipient_email}</td>
                    <td className="px-3 py-2">{it.business_name || "—"}</td>
                    <td className="px-3 py-2 max-w-xs truncate">{it.subject_line || "—"}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          it.pool_status === "READY"
                            ? "bg-blue-500/15 text-blue-300"
                            : it.pool_status === "MOVED_TO_SHEET"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-amber-500/15 text-amber-300"
                        }`}
                      >
                        {it.pool_status}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {it.pool_status === "READY" ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingItem(it);
                            setEditSubject(it.subject_line || "");
                            setEditBody(it.email_body || "");
                          }}
                          className="text-sky-400 hover:underline inline-flex items-center gap-1 text-[11px]"
                        >
                          <Edit3 className="h-3 w-3" /> Edit Copy
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          {it.moved_at ? new Date(it.moved_at).toLocaleString() : it.sheet_range || "Moved"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {transfers.length > 0 && (
          <div className="pt-2">
            <h4 className="text-xs font-bold text-slate-400 uppercase mb-2">Recent Sheet Transfer Audit Log</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
              {transfers.slice(0, 6).map((tr) => (
                <div key={tr.id} className="rounded-xl border border-white/[0.06] bg-black/40 p-3 flex justify-between items-center">
                  <div>
                    <div className="font-bold text-white">
                      {tr.transferred_count} moved • {tr.skipped_duplicate_count} dup skipped
                    </div>
                    <div className="text-slate-400">{new Date(tr.created_at).toLocaleString()}</div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                      tr.status === "COMPLETED" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"
                    }`}
                  >
                    {tr.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Edit Email Draft Modal */}
      {editingItem && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#0d121f] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Edit Draft for {editingItem.recipient_email}</h3>
              <button type="button" onClick={() => setEditingItem(null)}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">Subject</label>
              <input
                type="text"
                value={editSubject}
                onChange={(e) => setEditSubject(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">Email Body</label>
              <textarea
                rows={7}
                value={editBody}
                onChange={(e) => setEditBody(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingItem(null)} className="px-4 py-2 rounded-xl border border-white/10 text-xs text-slate-300">Cancel</button>
              <button
                type="button"
                disabled={savingItem}
                onClick={async () => {
                  setSavingItem(true);
                  const res = await fetch("/api/mail-merge", {
                    method: "POST",
                    headers: authHeaders(),
                    body: JSON.stringify({
                      action: "update_pool_item",
                      item_id: editingItem.id,
                      subject_line: editSubject,
                      email_body: editBody,
                    }),
                  });
                  setSavingItem(false);
                  if (res.ok) {
                    setEditingItem(null);
                    setSuccess("Updated lead copy cleanly.");
                    await loadStudio();
                  }
                }}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
              >
                {savingItem ? "Saving..." : "Save Copy"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
