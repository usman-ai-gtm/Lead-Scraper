"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { extractDistributionLeadsFromWorkbook, DistributionLeadInput } from "@/lib/lead-distribution";
import { ENRICHMENT_FILTERS } from "@/lib/enrichment-filters";
import {
  Split,
  Upload,
  Database,
  Mail,
  CheckCircle2,
  AlertCircle,
  Download,
  Send,
  Lock,
  Trash2,
  RefreshCw,
  FileSpreadsheet,
  ArrowRight,
} from "lucide-react";

export default function MasterOwnerLeadDistributionPage() {
  const { user, loading: authLoading } = useAuth();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const hasLoadedRef = useRef(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [gmailAccounts, setGmailAccounts] = useState<any[]>([]);
  const [enrichmentBatches, setEnrichmentBatches] = useState<any[]>([]);
  const [distributions, setDistributions] = useState<any[]>([]);
  const [signatures, setSignatures] = useState<any[]>([]);
  const [activeDist, setActiveDist] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]);
  const [pagination, setPagination] = useState({ page: 1, page_size: 50, total_matching: 0, total_pages: 1 });
  const [slotFilter, setSlotFilter] = useState<string>("ALL");

  // Source Builder State
  const [sourceMode, setSourceMode] = useState<"enrichment_batch" | "daily_mail_merge" | "upload_file">("enrichment_batch");
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [selectedBatchFilter, setSelectedBatchFilter] = useState("only_email");
  const [dailyMmCounts, setDailyMmCounts] = useState<{ pending_or_ready: number; ready_or_approved: number }>({
    pending_or_ready: 0,
    ready_or_approved: 0,
  });
  const [dailyMmFilter, setDailyMmFilter] = useState<"READY_OR_APPROVED" | "APPROVED" | "ALL_ELIGIBLE">("READY_OR_APPROVED");
  const [distName, setDistName] = useState("");
  const [uploadedFilename, setUploadedFilename] = useState("");
  const [parsedRows, setParsedRows] = useState<DistributionLeadInput[]>([]);
  const [rawUploadCount, setRawUploadCount] = useState(0);

  // Sender Selection & Allocation Strategy State
  const [selectedAccountIds, setSelectedAccountIds] = useState<number[]>([]);
  const [customSlotCount, setCustomSlotCount] = useState<number>(0);
  const [requestedTotalLimit, setRequestedTotalLimit] = useState<string>("");
  const [allocationMode, setAllocationMode] = useState<"EQUAL" | "CUSTOM">("EQUAL");
  const [accountTargetMap, setAccountTargetMap] = useState<Record<string, number>>({});
  const [excludeSuppressed, setExcludeSuppressed] = useState(true);
  const [excludePriorCampaigns, setExcludePriorCampaigns] = useState(false);
  const [distributing, setDistributing] = useState(false);

  // Handoff to Cold Email Studio State
  const [handoffDailyLimit, setHandoffDailyLimit] = useState<number>(10);
  const [handoffSignatureId, setHandoffSignatureId] = useState<string>("");
  const [handingOff, setHandingOff] = useState(false);
  const [handoffResult, setHandoffResult] = useState<any>(null);

  const isTrueMasterOwner =
    user?.role === "SUPER_ADMIN" ||
    (user as any)?.account_type === "MASTER_OWNER";

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const loadStudio = async (opts?: { distributionId?: string; slot?: string; page?: number; silent?: boolean }) => {
    const isSilent = opts?.silent ?? false;
    if (!isSilent && !hasLoadedRef.current) {
      setLoading(true);
    } else if (!isSilent) {
      setRefreshing(true);
    }
    try {
      const qs = new URLSearchParams();
      if (opts?.distributionId) qs.set("distribution_id", opts.distributionId);
      if (opts?.slot && opts.slot !== "ALL") qs.set("slot", opts.slot);
      if (opts?.page) qs.set("page", String(opts.page));

      const res = await fetch(`/api/admin/distribution?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Failed to load Lead Distribution Studio");
        return;
      }

      const accs = data.gmail_accounts || [];
      setGmailAccounts(accs);
      if (selectedAccountIds.length === 0 && accs.length > 0) {
        setSelectedAccountIds(accs.map((a: any) => Number(a.id)));
      }
      if (accs.length === 0 && customSlotCount === 0) {
        setCustomSlotCount(3);
      }
      const batches = data.enrichment_batches || [];
      setEnrichmentBatches(batches);
      if (data.daily_mail_merge_counts) {
        setDailyMmCounts(data.daily_mail_merge_counts);
      }
      if (!selectedBatchId && batches[0]?.id) {
        setSelectedBatchId(batches[0].id);
      }
      setDistributions(data.distributions || []);
      setSignatures(data.signatures || []);
      const defSig = (data.signatures || []).find((s: any) => s.is_default) || (data.signatures || [])[0];
      if (!handoffSignatureId && defSig?.id) {
        setHandoffSignatureId(String(defSig.id));
      }
      setActiveDist(data.active_distribution || null);
      setItems(data.items || []);
      if (data.pagination) setPagination(data.pagination);
    } catch (e: any) {
      if (!isSilent || !hasLoadedRef.current) {
        setError(e?.message || "Failed loading Lead Distribution Studio");
      }
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (authLoading) return;
    const hasFeatureAccess =
      isTrueMasterOwner ||
      Boolean((user as any)?.features?.lead_distribution) ||
      Boolean((user as any)?.features?.lead_distribution_studio);
    if (!user || !hasFeatureAccess) {
      setForbidden(true);
      setLoading(false);
      return;
    }
    void loadStudio();
  }, [authLoading, user?.id, isTrueMasterOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFileUpload = async (file: File | null) => {
    setError("");
    setSuccess("");
    setParsedRows([]);
    setRawUploadCount(0);
    if (!file) return;
    setUploadedFilename(file.name);
    if (!distName) {
      setDistName(file.name.replace(/\.(xlsx|xls|csv)$/i, "") + " Split");
    }
    try {
      const buf = await file.arrayBuffer();
      const parsed = extractDistributionLeadsFromWorkbook(buf);
      setParsedRows(parsed.rows);
      setRawUploadCount(parsed.rawRowCount);
      if (parsed.rows.length === 0) {
        setError("No rows with valid email column found in uploaded file.");
      }
    } catch (e: any) {
      setError(e?.message || "Could not parse spreadsheet.");
    }
  };

  const handleCreateDistribution = async () => {
    setError("");
    setSuccess("");
    setHandoffResult(null);

    const linkedSenders = gmailAccounts
      .filter((a) => selectedAccountIds.includes(Number(a.id)))
      .map((a) => ({
        account_id: Number(a.id),
        sender_email: a.sender_email,
        target_limit:
          allocationMode === "CUSTOM" && accountTargetMap[`acc_${a.id}`] != null
            ? Number(accountTargetMap[`acc_${a.id}`])
            : undefined,
      }));
    const extraSlots = Array.from({ length: Math.max(0, customSlotCount) }, (_, idx) => ({
      account_id: null,
      sender_email: null,
      target_limit:
        allocationMode === "CUSTOM" && accountTargetMap[`extra_${idx}`] != null
          ? Number(accountTargetMap[`extra_${idx}`])
          : undefined,
    }));
    const allSenders = [...linkedSenders, ...extraSlots];

    if (allSenders.length === 0) {
      setError("Select at least 1 connected Gmail account or set additional sender slots.");
      return;
    }

    const totalLimitNum = Number(requestedTotalLimit) > 0 ? Math.floor(Number(requestedTotalLimit)) : null;

    setDistributing(true);
    try {
      const payload =
        sourceMode === "enrichment_batch"
          ? {
              action: "create_from_batch",
              batch_id: selectedBatchId,
              filter: selectedBatchFilter,
              name: distName.trim() || undefined,
              senders: allSenders,
              total_limit: totalLimitNum,
              allocation_mode: allocationMode,
              exclude_suppressed: excludeSuppressed,
              exclude_prior_campaigns: excludePriorCampaigns,
            }
          : sourceMode === "daily_mail_merge"
          ? {
              action: "create_from_daily_mail_merge",
              daily_filter: dailyMmFilter,
              name: distName.trim() || undefined,
              senders: allSenders,
              total_limit: totalLimitNum,
              allocation_mode: allocationMode,
              exclude_suppressed: excludeSuppressed,
              exclude_prior_campaigns: excludePriorCampaigns,
            }
          : {
              action: "create_from_rows",
              name: distName.trim() || undefined,
              source_filename: uploadedFilename || "uploaded_leads.xlsx",
              rows: parsedRows,
              senders: allSenders,
              total_limit: totalLimitNum,
              allocation_mode: allocationMode,
              exclude_suppressed: excludeSuppressed,
              exclude_prior_campaigns: excludePriorCampaigns,
            };

      const res = await fetch("/api/admin/distribution", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Distribution failed");
        return;
      }
      const unavailNote =
        Number(data?.summary?.unavailable_count || 0) > 0
          ? ` Requested ${data.summary.requested_total_limit}; ${data.summary.unavailable_count} unavailable after dedupe/suppression (not fabricated).`
          : "";
      setSuccess(
        `Distributed ${Number(data.summary.total_valid_unique).toLocaleString()} unique leads across ${allSenders.length} Gmail bucket(s) with ZERO duplicates (${data.summary.duplicates_removed} duplicate(s) removed).${unavailNote}`
      );
      setSlotFilter("ALL");
      await loadStudio({ distributionId: data.distribution.id, page: 1 });
    } catch (e: any) {
      setError(e?.message || "Distribution request failed");
    } finally {
      setDistributing(false);
    }
  };

  const handleDownloadFile = async (distId: string, params: { type: "summary" | "slot"; slot?: number; format?: "xlsx" | "csv" | "pdf" }, filename: string) => {
    const qs = new URLSearchParams({
      distribution_id: distId,
      type: params.type,
      format: params.format || "xlsx",
    });
    if (params.slot) qs.set("slot", String(params.slot));
    const res = await fetch(`/api/admin/distribution/export?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.detail || "Export failed");
      return;
    }
    const blob = await res.blob();
    const u = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = u;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(u);
  };

  const handleHandoffToColdEmail = async (slotOnly?: number) => {
    if (!activeDist?.id) return;
    setHandingOff(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/admin/distribution", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({
          action: "handoff_to_cold_email",
          distribution_id: activeDist.id,
          signature_id: handoffSignatureId ? Number(handoffSignatureId) : null,
          daily_limit: handoffDailyLimit,
          ...(slotOnly ? { slot: slotOnly } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Handoff failed");
        return;
      }
      setHandoffResult(data);
      setSuccess(data.message || "Created DRAFT campaign(s) in Cold Email Studio.");
    } finally {
      setHandingOff(false);
    }
  };

  const handleDeleteDistribution = async (distId: string) => {
    const res = await fetch("/api/admin/distribution", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ action: "delete_distribution", distribution_id: distId }),
    });
    if (res.ok) {
      setSuccess("Deleted distribution snapshot.");
      await loadStudio();
    }
  };

  if (loading || authLoading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[60vh]">
        <div className="flex flex-col items-center gap-3 text-slate-400">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-purple-500 border-t-transparent" />
          <span className="text-xs font-semibold uppercase tracking-wider">
            Verifying Master Owner Access — Lead Distribution Studio...
          </span>
        </div>
      </div>
    );
  }

  if (forbidden || (!isTrueMasterOwner && !(user as any)?.features?.lead_distribution && !(user as any)?.features?.lead_distribution_studio)) {
    return (
      <div className="p-8 max-w-xl mx-auto mt-16 rounded-2xl border border-rose-500/30 bg-rose-500/10 text-center space-y-3">
        <Lock className="h-10 w-10 text-rose-400 mx-auto" />
        <h1 className="text-xl font-bold text-white">Restricted Master Owner Access</h1>
        <p className="text-sm text-slate-300">
          Lead Distribution Studio is strictly restricted to the verified Master Owner account. Customers and standard Admins cannot access or export sender distributions.
        </p>
      </div>
    );
  }

  const totalSelectedSenders = selectedAccountIds.length + Math.max(0, customSlotCount);
  const assignments: any[] = Array.isArray(activeDist?.sender_assignments_json) ? activeDist.sender_assignments_json : [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-purple-400 bg-purple-500/10 px-2.5 py-0.5 rounded border border-purple-500/30">
            <Lock className="h-3 w-3" /> Master Owner Only · Multi-Gmail Outreach Prep
          </span>
          <h1 className="text-2xl font-extrabold text-white mt-1.5 flex items-center gap-2.5">
            <Split className="h-6 w-6 text-purple-400 shrink-0" />
            <span>Lead Distribution Studio</span>
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Remove duplicate &amp; suppressed emails, split leads equally across 1–10+ Gmail sender accounts with zero cross-sender overlap, download individual Gmail Excel files, or push directly into Cold Email Campaign Studio as DRAFTs.
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => void loadStudio({ distributionId: activeDist?.id })}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-700 text-xs font-semibold hover:bg-slate-800/60 cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin text-purple-400" : ""}`} /> Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError("")} className="underline">Dismiss</button>
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span className="flex-1">{success}</span>
          <button type="button" onClick={() => setSuccess("")} className="underline">Dismiss</button>
        </div>
      )}

      {/* BUILDER PANEL */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Step 1: Lead Source */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Database className="h-4 w-4 text-purple-400" />
              1. Choose Enriched Lead Source
            </h2>
            <div className="inline-flex flex-wrap rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSourceMode("enrichment_batch")}
                className={`px-2.5 py-1 rounded-md font-bold cursor-pointer ${
                  sourceMode === "enrichment_batch" ? "bg-purple-600 text-white" : "text-slate-400"
                }`}
              >
                Enrichment Studio
              </button>
              <button
                type="button"
                onClick={() => setSourceMode("daily_mail_merge")}
                className={`px-2.5 py-1 rounded-md font-bold cursor-pointer ${
                  sourceMode === "daily_mail_merge" ? "bg-purple-600 text-white" : "text-slate-400"
                }`}
              >
                Daily Mail Merge ({dailyMmCounts.ready_or_approved})
              </button>
              <button
                type="button"
                onClick={() => setSourceMode("upload_file")}
                className={`px-2.5 py-1 rounded-md font-bold cursor-pointer ${
                  sourceMode === "upload_file" ? "bg-purple-600 text-white" : "text-slate-400"
                }`}
              >
                Upload XLSX / CSV
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">Distribution Name</label>
            <input
              type="text"
              value={distName}
              onChange={(e) => setDistName(e.target.value)}
              placeholder="e.g. April Agencies 10-Gmail Split"
              className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
            />
          </div>

          {sourceMode === "enrichment_batch" ? (
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Select Enrichment Batch (with Emails)</label>
                <select
                  value={selectedBatchId}
                  onChange={(e) => setSelectedBatchId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
                >
                  {enrichmentBatches.length === 0 ? (
                    <option value="">No batches with enriched emails yet</option>
                  ) : (
                    enrichmentBatches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} — {Number(b.with_email || 0).toLocaleString()} emails ({b.status})
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Email Filter Subset</label>
                <select
                  value={selectedBatchFilter}
                  onChange={(e) => setSelectedBatchFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
                >
                  {ENRICHMENT_FILTERS.filter((f) => ["only_email", "phone_email", "email_website", "phone_email_website"].includes(f.key)).map(
                    (f) => (
                      <option key={f.key} value={f.key}>
                        {f.label} ({f.description})
                      </option>
                    )
                  )}
                </select>
              </div>
            </div>
          ) : sourceMode === "daily_mail_merge" ? (
            <div className="space-y-3">
              <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-200">
                Daily Mail Merge Records: <strong>{dailyMmCounts.ready_or_approved}</strong> ready/approved ·{" "}
                <strong>{dailyMmCounts.pending_or_ready}</strong> unimported total
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Select Daily Mail Merge Records</label>
                <select
                  value={dailyMmFilter}
                  onChange={(e) => setDailyMmFilter(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-xs text-white"
                >
                  <option value="READY_OR_APPROVED">Ready for Review + Approved Records</option>
                  <option value="APPROVED">Approved Records Only</option>
                  <option value="ALL_ELIGIBLE">All Eligible (Excludes Rejected &amp; Duplicates)</option>
                </select>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <label className="block text-[11px] font-semibold text-slate-400">Upload Enriched Excel / CSV File</label>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={(e) => void handleFileUpload(e.target.files?.[0] || null)}
                className="w-full text-xs file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-purple-600 file:text-white hover:file:bg-purple-500 border border-slate-700 rounded-xl p-1.5 bg-slate-950/50 cursor-pointer"
              />
              {rawUploadCount > 0 && (
                <div className="p-2.5 rounded-lg bg-purple-500/10 border border-purple-500/30 text-xs text-purple-200 flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 text-purple-400" />
                  <span>
                    Scanned <strong>{rawUploadCount.toLocaleString()}</strong> row(s); found <strong>{parsedRows.length.toLocaleString()}</strong> row(s) with email addresses.
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-800 text-xs">
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                Requested Total Leads Limit (Optional)
              </label>
              <input
                type="number"
                min={0}
                value={requestedTotalLimit}
                onChange={(e) => setRequestedTotalLimit(e.target.value)}
                placeholder="Blank = all unique leads"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-xs text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">Allocation Mode</label>
              <select
                value={allocationMode}
                onChange={(e) => setAllocationMode(e.target.value as any)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-xs text-white"
              >
                <option value="EQUAL">Equal Round-Robin</option>
                <option value="CUSTOM">Custom Per-Account Caps</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-slate-800 text-xs text-slate-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={excludeSuppressed}
                onChange={(e) => setExcludeSuppressed(e.target.checked)}
              />
              <span>Automatically exclude Suppressed / Unsubscribed emails</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={excludePriorCampaigns}
                onChange={(e) => setExcludePriorCampaigns(e.target.checked)}
              />
              <span>Also skip leads already contacted/queued in earlier Cold Email Campaigns</span>
            </label>
          </div>
        </div>

        {/* Step 2: Select Gmail Accounts */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Mail className="h-4 w-4 text-emerald-400" />
              2. Select Gmail Sender Accounts ({totalSelectedSenders} Selected)
            </h2>
            <Link
              href="/app/accounts"
              className="text-[11px] text-sky-400 hover:underline font-semibold"
            >
              + Connect More Gmails
            </Link>
          </div>

          {gmailAccounts.length > 0 ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">
                  {gmailAccounts.filter((a) => a.sender_health_label === "Active").length} Active •{" "}
                  {gmailAccounts.filter((a) => a.sender_health_label !== "Active").length} Inactive / Revoked
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedAccountIds(
                        gmailAccounts.filter((a) => a.sender_health_label === "Active").map((a) => Number(a.id))
                      )
                    }
                    className="text-emerald-400 hover:underline font-semibold cursor-pointer"
                  >
                    Select Active Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedAccountIds([])}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                {gmailAccounts.map((acc) => {
                  const aid = Number(acc.id);
                  const checked = selectedAccountIds.includes(aid);
                  const hLabel = acc.sender_health_label || (acc.is_active === 1 ? "Active" : "Inactive");
                  return (
                    <label
                      key={aid}
                      className={`flex items-center justify-between p-2.5 rounded-xl border text-xs cursor-pointer ${
                        checked
                          ? "border-emerald-500/50 bg-emerald-500/10 text-white"
                          : "border-slate-800 bg-slate-950/50 text-slate-400"
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedAccountIds((prev) =>
                              e.target.checked ? [...prev, aid] : prev.filter((x) => x !== aid)
                            )
                          }
                        />
                        <span className="font-mono truncate">{acc.sender_email}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                            hLabel === "Active"
                              ? "bg-emerald-500/15 text-emerald-300"
                              : hLabel === "Revoked"
                              ? "bg-rose-500/15 text-rose-300"
                              : "bg-amber-500/15 text-amber-300"
                          }`}
                        >
                          {hLabel}
                        </span>
                      </span>
                      <span className="flex items-center gap-2 shrink-0 ml-2">
                        {allocationMode === "CUSTOM" && checked && (
                          <input
                            type="number"
                            min={0}
                            placeholder="Cap"
                            value={accountTargetMap[`acc_${aid}`] ?? ""}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setAccountTargetMap((prev) => ({
                                ...prev,
                                [`acc_${aid}`]: Math.max(0, Number(e.target.value) || 0),
                              }))
                            }
                            className="w-16 px-2 py-0.5 rounded border border-slate-700 bg-black text-[11px] text-white font-mono"
                          />
                        )}
                        <span className="text-[10px] font-mono text-slate-400">
                          {acc.sent_today_utc ?? 0}/{acc.daily_limit ?? 500} sent today
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
              No Gmail OAuth accounts are linked yet. You can still configure unlinked Gmail slots below to export split Excel files (`Gmail_1.xlsx`..`Gmail_N.xlsx`) cleanly, or connect Gmail via OAuth first.
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <label className="text-xs text-slate-300">
              Additional Generic Sender Slots (e.g. for offline team Gmails):
            </label>
            <input
              type="number"
              min={0}
              max={500}
              value={customSlotCount}
              onChange={(e) => setCustomSlotCount(Math.max(0, Math.min(500, Number(e.target.value) || 0)))}
              className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-xs text-white font-mono"
            />
          </div>

          {allocationMode === "CUSTOM" && customSlotCount > 0 && customSlotCount <= 30 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
              {Array.from({ length: customSlotCount }, (_, idx) => (
                <div key={`extra_${idx}`} className="flex items-center justify-between gap-1.5 p-2 rounded-lg border border-slate-800 bg-slate-950 text-[11px]">
                  <span className="text-slate-300 font-mono">Slot #{selectedAccountIds.length + idx + 1}</span>
                  <input
                    type="number"
                    min={0}
                    placeholder="Cap"
                    value={accountTargetMap[`extra_${idx}`] ?? ""}
                    onChange={(e) =>
                      setAccountTargetMap((prev) => ({
                        ...prev,
                        [`extra_${idx}`]: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-16 px-1.5 py-0.5 rounded border border-slate-700 bg-black text-white font-mono"
                  />
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            disabled={distributing || totalSelectedSenders === 0}
            onClick={() => void handleCreateDistribution()}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer shadow-glow-sm"
          >
            <Split className="h-4 w-4" />
            {distributing
              ? "Deduplicating, Personalizing & Distributing..."
              : `Distribute (${allocationMode === "CUSTOM" ? "Custom Limits" : "Equal"}) Across ${totalSelectedSenders} Account(s)`}
          </button>
        </div>
      </div>

      {/* ACTIVE DISTRIBUTION WORKSPACE */}
      {activeDist && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-bold text-white">{activeDist.name}</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Unique Leads Distributed: <strong className="text-emerald-300">{Number(activeDist.total_valid_leads || 0).toLocaleString()}</strong> · Duplicates Removed: <strong className="text-amber-300">{Number(activeDist.duplicates_removed || 0).toLocaleString()}</strong> · Suppressed/Invalid Skipped: <strong>{Number(activeDist.suppressed_skipped || 0).toLocaleString()}</strong> · Strategy: {activeDist.allocation_mode || "EQUAL"} (Zero Overlap)
              </p>
              {Number(activeDist.unavailable_count || 0) > 0 && (
                <div className="mt-2 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-200 inline-block">
                  Requested {Number(activeDist.requested_total_limit || 0).toLocaleString()} unique leads; exported {Number(activeDist.total_valid_leads || 0).toLocaleString()}.{" "}
                  <strong>{Number(activeDist.unavailable_count || 0).toLocaleString()} unavailable</strong> after deduplication/suppression (no fake leads fabricated).
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  void handleDownloadFile(
                    activeDist.id,
                    { type: "summary", format: "xlsx" },
                    `Distribution_Summary_${activeDist.id}.xlsx`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" /> Summary (.xlsx)
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleDownloadFile(
                    activeDist.id,
                    { type: "summary", format: "pdf" },
                    `Distribution_Summary_${activeDist.id}.pdf`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-xs font-bold cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" /> Summary (.pdf)
              </button>
            </div>
          </div>

          {/* Per-Account Allocation Breakdown Summary Table */}
          {assignments.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-950/70 border-b border-slate-800 text-[10px] uppercase text-slate-400">
                    <th className="py-2 px-3">Account Identifier</th>
                    <th className="py-2 px-3">Gmail Address</th>
                    <th className="py-2 px-3">Target</th>
                    <th className="py-2 px-3">Assigned</th>
                    <th className="py-2 px-3">Unique</th>
                    <th className="py-2 px-3">Dups Regenerated</th>
                    <th className="py-2 px-3">Remaining</th>
                    <th className="py-2 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {assignments.map((a) => (
                    <tr key={`row_${a.slot}`}>
                      <td className="py-2 px-3 font-bold text-purple-300">{a.label}</td>
                      <td className="py-2 px-3 font-mono text-slate-300">{a.senderEmail || "Unlinked Export Slot"}</td>
                      <td className="py-2 px-3 font-mono text-slate-400">{a.target_allocation != null ? a.target_allocation : "Auto"}</td>
                      <td className="py-2 px-3 font-mono font-bold text-emerald-300">{Number(a.assigned_count ?? a.count ?? 0)}</td>
                      <td className="py-2 px-3 font-mono text-white">{Number(a.unique_email_count ?? a.count ?? 0)}</td>
                      <td className="py-2 px-3 font-mono text-amber-300">{Number(a.duplicate_count ?? 0)}</td>
                      <td className="py-2 px-3 font-mono text-slate-400">{Number(a.remaining_count ?? 0)}</td>
                      <td className="py-2 px-3">
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-bold">
                          {a.export_status || "READY_FOR_EXPORT"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Sender Assignment Buckets */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {assignments.map((a) => (
              <div
                key={a.slot}
                className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-purple-300">{a.label}</span>
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono text-[11px] font-bold">
                      {Number(a.count || 0).toLocaleString()} leads
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate mt-1">
                    {a.senderEmail || "Unlinked Sender Slot (Export Ready)"}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      void handleDownloadFile(
                        activeDist.id,
                        { type: "slot", slot: a.slot, format: "xlsx" },
                        `${a.label}_${activeDist.id}.xlsx`
                      )
                    }
                    className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-[11px] font-bold text-white cursor-pointer"
                  >
                    <Download className="h-3 w-3" /> XLSX
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleDownloadFile(
                        activeDist.id,
                        { type: "slot", slot: a.slot, format: "csv" },
                        `${a.label}_${activeDist.id}.csv`
                      )
                    }
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-[11px] font-semibold text-slate-200 cursor-pointer"
                  >
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleDownloadFile(
                        activeDist.id,
                        { type: "slot", slot: a.slot, format: "pdf" },
                        `${a.label}_${activeDist.id}.pdf`
                      )
                    }
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-[11px] font-semibold text-rose-200 cursor-pointer"
                  >
                    PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextSlot = String(a.slot);
                      setSlotFilter(nextSlot);
                      void loadStudio({ distributionId: activeDist.id, slot: nextSlot, page: 1, silent: true });
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-[11px] text-slate-300 cursor-pointer"
                  >
                    Preview
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* 1-Click Handoff into Cold Email Studio (DRAFT Only) */}
          <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/20 p-4 flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1 max-w-xl">
              <div className="text-xs font-bold text-indigo-200 flex items-center gap-1.5">
                <Send className="h-4 w-4 text-indigo-400" />
                Push Distributed Buckets Directly to Cold Email Campaign Studio (DRAFT Mode)
              </div>
              <p className="text-[11px] text-slate-400">
                Creates one separate campaign draft per Gmail bucket preserving business details, personalized cold emails, review insights, and daily caps. Nothing auto-sends without your explicit click inside Cold Email Studio.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-2.5 text-xs">
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Daily Limit / Gmail</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={handoffDailyLimit}
                  onChange={(e) => setHandoffDailyLimit(Math.max(1, Math.min(500, Number(e.target.value) || 10)))}
                  className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Default Email Signature</label>
                <select
                  value={handoffSignatureId}
                  onChange={(e) => setHandoffSignatureId(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-white"
                >
                  <option value="">No Signature Attached</option>
                  {signatures.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} {s.is_default ? "(Default)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={handingOff}
                onClick={() => void handleHandoffToColdEmail()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                {handingOff ? "Creating Drafts..." : "Create Cold Email Drafts"}
              </button>
            </div>
          </div>

          {handoffResult?.campaigns?.length > 0 && (
            <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-200">
              <span>
                Created <strong>{handoffResult.created_count}</strong> draft campaign(s):{" "}
                {handoffResult.campaigns.map((c: any) => `#${c.id} (${c.sender_label})`).join(", ")}
              </span>
                <Link
                href="/app/outreach"
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
              >
                Open Cold Email <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}

          {/* Assigned Leads Preview Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span className="font-bold text-white">Assigned Leads Preview ({pagination.total_matching.toLocaleString()})</span>
                <select
                  value={slotFilter}
                  onChange={(e) => {
                    setSlotFilter(e.target.value);
                    void loadStudio({ distributionId: activeDist.id, slot: e.target.value, page: 1, silent: true });
                  }}
                  className="px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-950 text-white text-xs"
                >
                  <option value="ALL">All Sender Buckets</option>
                  {assignments.map((a) => (
                    <option key={a.slot} value={String(a.slot)}>
                      {a.label} ({a.count})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={pagination.page <= 1}
                  onClick={() => void loadStudio({ distributionId: activeDist.id, slot: slotFilter, page: pagination.page - 1, silent: true })}
                  className="px-2.5 py-1 rounded border border-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  Prev
                </button>
                <span className="px-2 py-1 text-slate-400">
                  {pagination.page} / {pagination.total_pages}
                </span>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.total_pages}
                  onClick={() => void loadStudio({ distributionId: activeDist.id, slot: slotFilter, page: pagination.page + 1, silent: true })}
                  className="px-2.5 py-1 rounded border border-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-950/70 border-b border-slate-800 text-[10px] uppercase text-slate-400">
                    <th className="py-2.5 px-3">Sender</th>
                    <th className="py-2.5 px-3">Business</th>
                    <th className="py-2.5 px-3">Email</th>
                    <th className="py-2.5 px-3">Personalized Subject</th>
                    <th className="py-2.5 px-3">Keyword</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {items.map((it) => (
                    <tr key={it.id} className="hover:bg-white/[0.02]">
                      <td className="py-2 px-3 font-mono text-purple-300 whitespace-nowrap">
                        {it.sender_label}
                      </td>
                      <td className="py-2 px-3 text-white font-semibold max-w-[180px] truncate">
                        {it.business_name || "—"}
                      </td>
                      <td className="py-2 px-3 font-mono text-emerald-300">{it.email}</td>
                      <td className="py-2 px-3 text-slate-300 max-w-[260px] truncate">{it.personalized_subject || "—"}</td>
                      <td className="py-2 px-3 text-slate-400 max-w-[160px] truncate">{it.original_keyword || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* History */}
      {distributions.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
          <h3 className="text-sm font-bold text-white">Distribution History</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[10px] uppercase text-slate-400">
                  <th className="py-2 px-2.5">Created</th>
                  <th className="py-2 px-2.5">Name / Source</th>
                  <th className="py-2 px-2.5">Valid Unique Leads</th>
                  <th className="py-2 px-2.5">Duplicates Removed</th>
                  <th className="py-2 px-2.5">Gmails</th>
                  <th className="py-2 px-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {distributions.map((d) => (
                  <tr key={d.id} className={activeDist?.id === d.id ? "bg-purple-500/5" : ""}>
                    <td className="py-2 px-2.5 text-slate-400">{new Date(d.created_at).toLocaleString()}</td>
                    <td className="py-2 px-2.5 text-white font-semibold">{d.name}</td>
                    <td className="py-2 px-2.5 text-emerald-300 font-bold">{Number(d.total_valid_leads || 0).toLocaleString()}</td>
                    <td className="py-2 px-2.5 text-amber-300">{Number(d.duplicates_removed || 0).toLocaleString()}</td>
                    <td className="py-2 px-2.5 font-mono">{d.sender_count}</td>
                    <td className="py-2 px-2.5 text-right space-x-1.5">
                      <button
                        type="button"
                        onClick={() => void loadStudio({ distributionId: d.id, page: 1, silent: true })}
                        className="px-2 py-1 rounded border border-slate-700 hover:bg-slate-800 text-[10px] cursor-pointer"
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteDistribution(d.id)}
                        className="px-2 py-1 rounded border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 text-[10px] cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3 inline" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
