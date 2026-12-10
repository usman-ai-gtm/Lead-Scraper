"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Mail, Download, Upload, Play, Pause, Square, Trash2,
  RefreshCw, CheckCircle2, AlertCircle, Clock, FileSignature,
  ShieldCheck, Send, Eye, Edit3, MessageSquare, UserMinus, Info
} from "lucide-react";
import { parseColdEmailCsv, validateColdCsvRows } from "@/lib/cold-csv";
import { extractDistributionLeadsFromWorkbook } from "@/lib/lead-distribution";
import { composeColdEmailHtml } from "@/lib/cold-email-composer";

interface ImportedRecipientRow {
  rowNumber: number;
  email: string;
  name?: string;
  business_name?: string;
  phone?: string;
  website?: string;
  original_keyword?: string;
  review_summary?: string;
  opportunity_analysis?: string;
  source_urls_json?: Record<string, any>;
  subject: string;
  message: string;
  valid: boolean;
  error?: string;
}

export default function ColdCampaignsStudioPage() {
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [signatures, setSignatures] = useState<any[]>([]);
  const [emailAccounts, setEmailAccounts] = useState<any[]>([]);
  const [planDailyLimit, setPlanDailyLimit] = useState<number>(10);
  const [suppressionsCount, setSuppressionsCount] = useState<number>(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Step 1 & 2: Import / Create Campaign Form State
  const [campaignName, setCampaignName] = useState("");
  const [senderAccountId, setSenderAccountId] = useState<string>("");
  const [signatureId, setSignatureId] = useState<string>("");
  const [dailyLimit, setDailyLimit] = useState<number>(10);
  const [timingMode, setTimingMode] = useState<"FIXED" | "RANDOM">("RANDOM");
  const [fixedDelay, setFixedDelay] = useState(4);
  const [randomMin, setRandomMin] = useState(6);
  const [randomMax, setRandomMax] = useState(8);
  const [excludePriorContacted, setExcludePriorContacted] = useState(true);
  const [parsedRows, setParsedRows] = useState<ImportedRecipientRow[]>([]);
  const [selectedMap, setSelectedMap] = useState<Record<number, boolean>>({});
  const [headerError, setHeaderError] = useState("");
  const [creating, setCreating] = useState(false);

  // Active Campaign Workspace State (Steps 3, 4 & 5)
  const [activeCampaignId, setActiveCampaignId] = useState<number | null>(null);
  const [activeCampaign, setActiveCampaign] = useState<any>(null);
  const [recipients, setRecipients] = useState<any[]>([]);
  const [recPagination, setRecPagination] = useState({ page: 1, total_pages: 1, total_matching: 0 });
  const [statusFilter, setStatusFilter] = useState("ALL");

  // Campaign Live Edit & Preview Controls
  const [editSigId, setEditSigId] = useState<string>("");
  const [editSenderId, setEditSenderId] = useState<string>("");
  const [editDailyLimit, setEditDailyLimit] = useState<number>(10);
  const [savingSettings, setSavingSettings] = useState(false);
  const [sendingApproved, setSendingApproved] = useState(false);

  // Per-Recipient Preview / Edit Modal
  const [previewRec, setPreviewRec] = useState<any>(null);
  const [editRecSubject, setEditRecSubject] = useState("");
  const [editRecMessage, setEditRecMessage] = useState("");
  const [savingRec, setSavingRec] = useState(false);

  const [showDeliverabilityGuide, setShowDeliverabilityGuide] = useState(false);

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const loadCampaignDetail = async (campId: number, opts?: { page?: number; status?: string }) => {
    const qs = new URLSearchParams();
    if (opts?.page) qs.set("page", String(opts.page));
    if (opts?.status) qs.set("status", opts.status);

    const res = await fetch(`/api/cold-campaigns/${campId}?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${getToken()}` },
      cache: "no-store",
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data.campaign) {
      setActiveCampaign(data.campaign);
      setEditSigId(data.campaign.signature_id ? String(data.campaign.signature_id) : "");
      setEditSenderId(data.campaign.sender_account_id ? String(data.campaign.sender_account_id) : "");
      setEditDailyLimit(Number(data.campaign.daily_limit || 10));
    }
    setRecipients(data.recipients || []);
    if (data.pagination) setRecPagination(data.pagination);
  };

  const loadData = async (focusCampId?: number) => {
    setLoading(true);
    try {
      const cRes = await fetch("/api/cold-campaigns", {
        headers: { Authorization: `Bearer ${getToken()}` },
        cache: "no-store",
      });
      const cData = await cRes.json();
      const camps = cData.campaigns || [];
      setCampaigns(camps);
      setSignatures(cData.signatures || []);
      setEmailAccounts(cData.email_accounts || []);
      setPlanDailyLimit(Number(cData.plan_daily_limit || 10));
      setSuppressionsCount(Number(cData.suppressions_count || 0));

      if (!senderAccountId && cData.email_accounts?.[0]?.id) {
        setSenderAccountId(String(cData.email_accounts[0].id));
      }
      if (!signatureId && cData.signatures?.[0]?.id) {
        const defSig = cData.signatures.find((s: any) => s.is_default) || cData.signatures[0];
        setSignatureId(String(defSig.id));
      }

      const targetId = focusCampId || activeCampaignId || camps[0]?.id || null;
      if (targetId) {
        setActiveCampaignId(targetId);
        await loadCampaignDetail(targetId, { page: 1, status: statusFilter });
      } else {
        setActiveCampaign(null);
        setRecipients([]);
      }
    } catch (e: any) {
      setError(e?.message || "Failed to load Cold Email Campaign Studio");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    setHeaderError("");
    setError("");
    setSuccess("");
    setParsedRows([]);

    const lower = file.name.toLowerCase();
    if (!campaignName) {
      setCampaignName(file.name.replace(/\.(xlsx|xls|csv)$/i, ""));
    }

    try {
      if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
        const buf = await file.arrayBuffer();
        const extracted = extractDistributionLeadsFromWorkbook(buf);
        if (extracted.rows.length === 0) {
          setHeaderError("No valid Email column rows found in Excel workbook.");
          return;
        }
        const mapped: ImportedRecipientRow[] = extracted.rows.map((r, idx) => {
          const valid = Boolean(r.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email));
          const subj = String(r.personalized_subject || `Quick idea for ${r.business_name || "your team"}`).trim();
          const msg = String(r.personalized_body || "").trim();
          return {
            rowNumber: idx + 1,
            email: r.email,
            name: r.business_name || "",
            business_name: r.business_name || "",
            phone: r.phone || "",
            website: r.website || "",
            original_keyword: r.original_keyword || "",
            review_summary: r.review_summary || "",
            opportunity_analysis: r.opportunity_analysis || "",
            source_urls_json: r.source_urls_json || {},
            subject: subj,
            message: msg,
            valid: Boolean(valid && subj && msg),
            error: !valid ? "Invalid email" : !msg ? "Missing email body copy" : undefined,
          };
        });
        setParsedRows(mapped);
        const sel: Record<number, boolean> = {};
        mapped.forEach((m) => (sel[m.rowNumber] = m.valid));
        setSelectedMap(sel);
      } else {
        const text = await file.text();
        // Support both distribution CSVs and classic Cold Email CSVs
        if (text.toLowerCase().includes("personalized email body") || text.toLowerCase().includes("sender gmail account")) {
          const enc = new TextEncoder().encode(text);
          const extracted = extractDistributionLeadsFromWorkbook(enc.buffer as ArrayBuffer);
          const mapped: ImportedRecipientRow[] = extracted.rows.map((r, idx) => {
            const valid = Boolean(r.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email));
            const subj = String(r.personalized_subject || `Quick idea for ${r.business_name || "your team"}`).trim();
            const msg = String(r.personalized_body || "").trim();
            return {
              rowNumber: idx + 1,
              email: r.email,
              name: r.business_name || "",
              business_name: r.business_name || "",
              phone: r.phone || "",
              website: r.website || "",
              original_keyword: r.original_keyword || "",
              review_summary: r.review_summary || "",
              opportunity_analysis: r.opportunity_analysis || "",
              source_urls_json: r.source_urls_json || {},
              subject: subj,
              message: msg,
              valid: Boolean(valid && subj && msg),
              error: !valid ? "Invalid email" : !msg ? "Missing email body" : undefined,
            };
          });
          setParsedRows(mapped);
          const sel: Record<number, boolean> = {};
          mapped.forEach((m) => (sel[m.rowNumber] = m.valid));
          setSelectedMap(sel);
        } else {
          const raw = parseColdEmailCsv(text);
          const res = validateColdCsvRows(raw);
          if (!res.headersValid) {
            setHeaderError(res.headerError || "Invalid CSV headers");
            return;
          }
          setParsedRows(res.recipients);
          const sel: Record<number, boolean> = {};
          res.recipients.forEach((r) => (sel[r.rowNumber] = r.valid));
          setSelectedMap(sel);
        }
      }
    } catch (e: any) {
      setHeaderError(e?.message || "Failed parsing spreadsheet");
    }
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess("");
    const toImport = parsedRows
      .filter((r) => selectedMap[r.rowNumber] && r.valid)
      .map((r) => ({ ...r, selected: true }));

    if (toImport.length === 0) {
      setError("Select at least one valid recipient row before creating the campaign.");
      return;
    }

    setCreating(true);
    try {
      const res = await fetch("/api/cold-campaigns", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({
          name: campaignName.trim(),
          sender_account_id: senderAccountId ? Number(senderAccountId) : null,
          signature_id: signatureId ? Number(signatureId) : null,
          daily_limit: Math.min(planDailyLimit, Math.max(1, dailyLimit)),
          timing_mode: timingMode,
          fixed_delay_minutes: fixedDelay,
          random_min_minutes: randomMin,
          random_max_minutes: randomMax,
          exclude_prior_contacted: excludePriorContacted,
          recipients: toImport,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Failed to create campaign");
      } else {
        const h = data.hygiene || {};
        setSuccess(
          `Created DRAFT campaign "${data.campaign.name}" with ${h.imported_count ?? toImport.length} deliverable lead(s) (${h.duplicates_removed || 0} duplicates, ${h.suppressed_skipped || 0} suppressed skipped). Review content & signature below before sending.`
        );
        setCampaignName("");
        setParsedRows([]);
        await loadData(data.campaign.id);
      }
    } finally {
      setCreating(false);
    }
  };

  const handleSaveCampaignSettings = async () => {
    if (!activeCampaign?.id) return;
    setSavingSettings(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch(`/api/cold-campaigns/${activeCampaign.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({
          action: "update_settings",
          sender_account_id: editSenderId ? Number(editSenderId) : null,
          signature_id: editSigId ? Number(editSigId) : null,
          daily_limit: Math.min(planDailyLimit, Math.max(1, editDailyLimit)),
          apply_signature_to_pending: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.detail || "Failed updating campaign settings");
      else {
        setSuccess("Saved Gmail sender, email signature attachment, and daily UTC limit cleanly.");
        await loadData(activeCampaign.id);
      }
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSendTodaysApproved = async () => {
    if (!activeCampaign?.id) return;
    setError("");
    setSuccess("");
    setSendingApproved(true);
    try {
      const res = await fetch(`/api/cold-campaigns/${activeCampaign.id}/send-daily`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ confirm_approved_send: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Approved daily dispatch failed");
      } else {
        setSuccess(
          `Sent ${data.sent_count_now} approved email(s) cleanly today (${data.skipped_count_now || 0} skipped via suppression, ${data.failed_count_now || 0} failed). Daily cap remaining today: ${data.daily_remaining_after}.`
        );
        await loadData(activeCampaign.id);
      }
    } finally {
      setSendingApproved(false);
    }
  };

  const handleAction = async (id: number, action: "start" | "pause" | "resume" | "cancel" | "approve") => {
    setError("");
    const res = await fetch(`/api/cold-campaigns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ action }),
    });
    if (!res.ok) {
      const d = await res.json();
      setError(d.detail || "Action failed");
    } else {
      await loadData(id);
    }
  };

  const handleSaveRecipientEdit = async () => {
    if (!activeCampaign?.id || !previewRec?.id) return;
    setSavingRec(true);
    try {
      const res = await fetch(`/api/cold-campaigns/${activeCampaign.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({
          action: "update_recipient",
          recipient_id: previewRec.id,
          subject: editRecSubject,
          message: editRecMessage,
        }),
      });
      if (res.ok) {
        setSuccess(`Updated message for ${previewRec.email}`);
        setPreviewRec(null);
        await loadCampaignDetail(activeCampaign.id, { page: recPagination.page, status: statusFilter });
      }
    } finally {
      setSavingRec(false);
    }
  };

  const handleMarkOutcome = async (recId: number, outcome: "REPLIED" | "OPTED_OUT") => {
    if (!activeCampaign?.id) return;
    const res = await fetch(`/api/cold-campaigns/${activeCampaign.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ action: "mark_recipient_outcome", recipient_id: recId, outcome }),
    });
    if (res.ok) {
      setSuccess(
        outcome === "OPTED_OUT"
          ? "Marked Opted Out and added email automatically to Workspace Suppression List."
          : "Recorded reply on campaign metrics."
      );
      await loadData(activeCampaign.id);
    }
  };

  const handleDelete = async (id: number) => {
    if (!confirm("Delete this campaign permanently?")) return;
    await fetch(`/api/cold-campaigns/${id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    setActiveCampaignId(null);
    await loadData();
  };

  const selectedSigObj = signatures.find((s) => String(s.id) === editSigId) || null;

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2.5">
            <Mail className="h-6 w-6 text-amber-500 shrink-0" />
            <span>Cold Email Campaign Studio</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-2xl">
            5-step controlled outreach: import Lead Distribution `.xlsx` or CSV, validate suppressions, pair email copy + Email Signature Studio footer, enforce daily UTC send caps, and dispatch ONLY when approved.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowDeliverabilityGuide((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-sky-500/40 text-sky-400 text-xs font-semibold hover:bg-sky-500/10 cursor-pointer"
          >
            <Info className="h-4 w-4" /> SPF / DKIM / DMARC Safety Guide
          </button>
          <Link
            href="/app/signatures"
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <FileSignature className="h-4 w-4 text-amber-400" />
            Email Signature Studio
          </Link>
          <a
            href="/api/cold-campaigns/template"
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold"
          >
            <Download className="h-4 w-4" />
            CSV Template
          </a>
        </div>
      </div>

      {showDeliverabilityGuide && (
        <div className="rounded-2xl border border-sky-500/30 bg-sky-950/20 p-4 text-xs text-slate-300 space-y-1.5">
          <div className="font-bold text-sky-200 flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-sky-400" />
            Mailbox Deliverability &amp; Warm-Up Compliance Checklist
          </div>
          <p>• Never attach unverified or newly created mailboxes to 100+ sends/day immediately — start with Daily Caps of 5–15 emails/day per Gmail and ramp gradually.</p>
          <p>• For Google Workspace custom domains, confirm SPF (<code className="text-sky-300">include:_spf.google.com</code>), DKIM signing, and a DMARC policy are active on DNS.</p>
          <p>• Avoid deceptive `Re:`/`Fwd:` subject lines, excessive links, or spam triggers; keep signatures cleanly formatted at the bottom with an easy opt-out line.</p>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError("")} className="underline">Dismiss</button>
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-400 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span className="flex-1">{success}</span>
          <button type="button" onClick={() => setSuccess("")} className="underline">Dismiss</button>
        </div>
      )}

      {/* STEP 1 & 2: IMPORT FROM LEAD DISTRIBUTION / XLSX / CSV */}
      <form
        onSubmit={handleCreateCampaign}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <Upload className="h-4 w-4 text-amber-500" />
            STEP 1 &amp; 2 — Import Enriched Leads (.xlsx / .csv) &amp; Hygiene Validation
          </h2>
          <span className="text-[11px] font-mono text-slate-400">
            Workspace Suppressions Blocked: <strong className="text-rose-300">{suppressionsCount}</strong> · Plan Max Cap: <strong className="text-emerald-300">{planDailyLimit}/day</strong>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <input
            type="text"
            placeholder="Campaign Name"
            value={campaignName}
            onChange={(e) => setCampaignName(e.target.value)}
            required
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-white"
          />
          <select
            value={senderAccountId}
            onChange={(e) => setSenderAccountId(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-950 text-white"
          >
            <option value="">Default Workspace Gmail</option>
            {emailAccounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.sender_email} ({acc.remaining_today_utc} left)
              </option>
            ))}
          </select>
          <select
            value={signatureId}
            onChange={(e) => setSignatureId(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-950 text-white"
          >
            <option value="">No Email Signature</option>
            {signatures.map((s) => (
              <option key={s.id} value={s.id}>
                Sig: {s.name} {s.is_default ? "(Default)" : ""}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400 whitespace-nowrap">Daily Cap:</span>
            <select
              value={[1, 2, 5, 10, 15].includes(dailyLimit) ? String(dailyLimit) : "custom"}
              onChange={(e) => {
                const v = e.target.value;
                if (v !== "custom") setDailyLimit(Math.min(planDailyLimit, Number(v)));
              }}
              className="px-2 py-2 rounded-xl border border-slate-700 bg-slate-950 text-white flex-1"
            >
              {[1, 2, 5, 10, 15].filter((n) => n <= planDailyLimit).map((n) => (
                <option key={n} value={n}>{n}/day</option>
              ))}
              <option value="custom">Custom ({dailyLimit})</option>
            </select>
            <input
              type="number"
              min={1}
              max={planDailyLimit}
              value={dailyLimit}
              onChange={(e) => setDailyLimit(Math.max(1, Math.min(planDailyLimit, Number(e.target.value) || 1)))}
              className="w-16 px-2 py-2 rounded-xl border border-slate-700 bg-slate-950 text-white font-mono"
            />
          </div>
          <select
            value={timingMode}
            onChange={(e) => setTimingMode(e.target.value as "FIXED" | "RANDOM")}
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-950 text-white"
          >
            <option value="RANDOM">Random Delay ({randomMin}-{randomMax}m)</option>
            <option value="FIXED">Fixed Delay ({fixedDelay}m)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <div className="flex flex-wrap items-center gap-4">
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleFileUpload(e.target.files?.[0] || null)}
              className="text-xs file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-slate-800 file:text-white cursor-pointer"
            />
            <label className="flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={excludePriorContacted}
                onChange={(e) => setExcludePriorContacted(e.target.checked)}
              />
              <span>Skip already-contacted recipients in workspace</span>
            </label>
          </div>
          <button
            type="submit"
            disabled={creating || parsedRows.length === 0}
            className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs cursor-pointer"
          >
            {creating ? "Creating Draft Campaign..." : `Save Draft Campaign (${parsedRows.filter((r) => selectedMap[r.rowNumber] && r.valid).length} Leads)`}
          </button>
        </div>

        {headerError && <p className="text-xs text-rose-400">{headerError}</p>}

        {parsedRows.length > 0 && (
          <div className="overflow-x-auto max-h-56 border border-slate-200 dark:border-slate-800 rounded-xl">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100 dark:bg-slate-800/80 text-slate-500 sticky top-0">
                <tr>
                  <th className="p-2">Keep</th>
                  <th className="p-2">#</th>
                  <th className="p-2">Email</th>
                  <th className="p-2">Business</th>
                  <th className="p-2">Subject</th>
                  <th className="p-2">Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {parsedRows.slice(0, 150).map((r) => (
                  <tr key={r.rowNumber}>
                    <td className="p-2">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedMap[r.rowNumber])}
                        disabled={!r.valid}
                        onChange={(e) => setSelectedMap((prev) => ({ ...prev, [r.rowNumber]: e.target.checked }))}
                      />
                    </td>
                    <td className="p-2">{r.rowNumber}</td>
                    <td className="p-2 font-mono">{r.email}</td>
                    <td className="p-2">{r.business_name || r.name || "—"}</td>
                    <td className="p-2 truncate max-w-[260px]">{r.subject}</td>
                    <td className="p-2">
                      {r.valid ? <span className="text-emerald-400">Valid</span> : <span className="text-rose-400">{r.error}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </form>

      {/* ACTIVE CAMPAIGN WORKSPACE (STEPS 3, 4 & 5) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Sidebar: Campaigns List */}
        <div className="lg:col-span-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Campaigns ({campaigns.length})
            </h3>
            <button type="button" onClick={() => void loadData()} className="text-xs text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer">
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
          </div>
          {loading ? (
            <p className="text-xs text-slate-400">Loading campaigns...</p>
          ) : campaigns.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">
              No campaigns yet. Push buckets from Lead Distribution Studio or import a file above.
            </p>
          ) : (
            <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
              {campaigns.map((c) => {
                const isSel = activeCampaign?.id === c.id;
                return (
                  <div
                    key={c.id}
                    onClick={() => {
                      setActiveCampaignId(c.id);
                      void loadCampaignDetail(c.id, { page: 1, status: statusFilter });
                    }}
                    className={`rounded-xl border p-3 cursor-pointer transition-all space-y-1.5 ${
                      isSel
                        ? "border-amber-500/60 bg-amber-500/10"
                        : "border-slate-800 bg-slate-950/40 hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs text-white truncate">{c.name}</span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-200">
                        {c.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex flex-wrap gap-2">
                      <span>Ready: <strong className="text-sky-300">{c.ready_count}</strong></span>
                      <span>Sent: <strong className="text-emerald-300">{c.submitted_count}</strong></span>
                      <span>Today: {c.sent_today_count}/{c.daily_limit}</span>
                    </div>
                    <div className="flex items-center justify-end gap-1 pt-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDelete(c.id);
                        }}
                        className="p-1 text-rose-400 hover:bg-rose-500/10 rounded cursor-pointer"
                        title="Delete campaign"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Detail Panel: Config, Signature Preview, Explicit Send, Metrics */}
        <div className="lg:col-span-8 space-y-5">
          {activeCampaign ? (
            <>
              {/* Step 5 Live Metrics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {[
                  { label: "Total Queued", val: activeCampaign.ready_count ?? 0, tone: "text-sky-300" },
                  { label: "Sent Today (UTC)", val: activeCampaign.sent_today_count ?? 0, tone: "text-amber-300" },
                  { label: "Daily Remaining", val: activeCampaign.daily_remaining ?? 0, tone: "text-emerald-300" },
                  { label: "Total Sent", val: activeCampaign.submitted_count ?? activeCampaign.sent_count ?? 0, tone: "text-white" },
                  { label: "Replied", val: activeCampaign.reply_count ?? 0, tone: "text-purple-300" },
                  { label: "Opt-Outs / Skip", val: (activeCampaign.opt_out_count ?? 0) + (activeCampaign.skipped_count ?? 0), tone: "text-rose-300" },
                ].map((m) => (
                  <div key={m.label} className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                    <div className="text-[10px] uppercase text-slate-400">{m.label}</div>
                    <div className={`text-lg font-extrabold font-mono mt-0.5 ${m.tone}`}>{Number(m.val).toLocaleString()}</div>
                  </div>
                ))}
              </div>

              {/* Step 3 & 4: Two-Part Content/Signature Settings & Explicit Approval Send */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <span>{activeCampaign.name}</span>
                      <span className={`text-[10px] px-2 py-0.5 rounded font-bold ${activeCampaign.approval_status === "APPROVED" ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"}`}>
                        {activeCampaign.approval_status || "PENDING_APPROVAL"}
                      </span>
                    </h3>
                    {activeCampaign.pause_reason && (
                      <p className="text-[11px] text-rose-300 font-semibold mt-0.5">
                        Circuit Breaker Pause: {activeCampaign.pause_reason}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-400">
                      STEP 3 &amp; 4 — Confirm sender Gmail, attach rendered Email Signature (never raw signature links), verify daily cap, and dispatch today&apos;s batch explicitly.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {activeCampaign.approval_status !== "APPROVED" && (
                      <button
                        type="button"
                        onClick={() => void handleAction(activeCampaign.id, "approve")}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" /> Approve Campaign
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={sendingApproved || Number(activeCampaign.daily_remaining || 0) <= 0 || Number(activeCampaign.ready_count || 0) <= 0}
                      onClick={() => void handleSendTodaysApproved()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-40 text-white text-xs font-extrabold shadow-md cursor-pointer"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {sendingApproved
                        ? "Sending Approved Emails..."
                        : `SEND TODAY'S APPROVED EMAILS (Up to ${Math.min(Number(activeCampaign.daily_remaining || 0), Number(activeCampaign.ready_count || 0))})`}
                    </button>
                    {(activeCampaign.status === "DRAFT" || activeCampaign.status === "PAUSED") ? (
                      <button
                        type="button"
                        onClick={() => void handleAction(activeCampaign.id, activeCampaign.status === "PAUSED" ? "resume" : "start")}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-emerald-500/40 text-emerald-300 text-xs font-semibold hover:bg-emerald-500/10 cursor-pointer"
                        title="Queue spaced background worker sends"
                      >
                        <Play className="h-3.5 w-3.5" /> Scheduler
                      </button>
                    ) : activeCampaign.status === "RUNNING" ? (
                      <button
                        type="button"
                        onClick={() => void handleAction(activeCampaign.id, "pause")}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold cursor-pointer"
                      >
                        <Pause className="h-3.5 w-3.5" /> Pause
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Settings Row */}
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-800 items-end">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Sender Gmail Account</label>
                    <select
                      value={editSenderId}
                      onChange={(e) => setEditSenderId(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-700 bg-slate-950 text-white"
                    >
                      <option value="">Workspace Default Gmail</option>
                      {emailAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.sender_email} ({acc.remaining_today_utc} left)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Email Signature (Appended at End)</label>
                    <select
                      value={editSigId}
                      onChange={(e) => setEditSigId(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-700 bg-slate-950 text-white"
                    >
                      <option value="">No Signature</option>
                      {signatures.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} {s.is_default ? "(Default)" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Daily Send Cap (Max {planDailyLimit})</label>
                    <input
                      type="number"
                      min={1}
                      max={planDailyLimit}
                      value={editDailyLimit}
                      onChange={(e) => setEditDailyLimit(Math.max(1, Math.min(planDailyLimit, Number(e.target.value) || 1)))}
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-700 bg-slate-950 text-white font-mono"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() => void handleSaveCampaignSettings()}
                    className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold cursor-pointer"
                  >
                    {savingSettings ? "Saving..." : "Apply Config to Queue"}
                  </button>
                </div>

                {/* Recipients Table with Inline Inspect / Outcome Actions */}
                <div className="space-y-2 pt-2">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-300">
                        Recipients ({recPagination.total_matching.toLocaleString()})
                      </span>
                      <select
                        value={statusFilter}
                        onChange={(e) => {
                          setStatusFilter(e.target.value);
                          void loadCampaignDetail(activeCampaign.id, { page: 1, status: e.target.value });
                        }}
                        className="px-2 py-1 rounded-lg border border-slate-700 bg-slate-950 text-white text-[11px]"
                      >
                        <option value="ALL">All Statuses</option>
                        <option value="Ready">Ready</option>
                        <option value="Submitted">Sent (Submitted)</option>
                        <option value="Failed">Failed</option>
                        <option value="Skipped">Skipped</option>
                        <option value="OptedOut">Opted Out</option>
                      </select>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={recPagination.page <= 1}
                        onClick={() => void loadCampaignDetail(activeCampaign.id, { page: recPagination.page - 1, status: statusFilter })}
                        className="px-2 py-1 rounded border border-slate-700 disabled:opacity-40 cursor-pointer"
                      >
                        Prev
                      </button>
                      <span className="px-2 py-1 text-slate-400">
                        {recPagination.page}/{recPagination.total_pages}
                      </span>
                      <button
                        type="button"
                        disabled={recPagination.page >= recPagination.total_pages}
                        onClick={() => void loadCampaignDetail(activeCampaign.id, { page: recPagination.page + 1, status: statusFilter })}
                        className="px-2 py-1 rounded border border-slate-700 disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-slate-800">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-950/60 border-b border-slate-800 text-[10px] uppercase text-slate-400">
                          <th className="py-2 px-2.5">Recipient &amp; Business</th>
                          <th className="py-2 px-2.5">Subject</th>
                          <th className="py-2 px-2.5">Status</th>
                          <th className="py-2 px-2.5 text-right">Preview / Outcomes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {recipients.map((r) => (
                          <tr key={r.id} className="hover:bg-white/[0.02]">
                            <td className="py-2 px-2.5">
                              <div className="font-mono text-emerald-300">{r.email}</div>
                              <div className="text-[10px] text-slate-400 truncate max-w-[180px]">
                                {r.business_name || r.name || "—"}
                              </div>
                            </td>
                            <td className="py-2 px-2.5 text-slate-300 max-w-[220px] truncate">{r.subject}</td>
                            <td className="py-2 px-2.5 whitespace-nowrap">
                              <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] font-bold text-slate-200">
                                {r.status}
                              </span>
                              {r.replied && (
                                <span className="ml-1 px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 text-[9px] font-bold">
                                  Replied
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-2.5 text-right space-x-1 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setPreviewRec(r);
                                  setEditRecSubject(r.subject || "");
                                  setEditRecMessage(r.message || "");
                                }}
                                className="px-2 py-1 rounded border border-slate-700 hover:bg-slate-800 text-[10px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Eye className="h-3 w-3" /> Preview / Edit
                              </button>
                              {!r.replied && (
                                <button
                                  type="button"
                                  onClick={() => void handleMarkOutcome(r.id, "REPLIED")}
                                  className="px-2 py-1 rounded border border-purple-500/40 text-purple-300 hover:bg-purple-500/10 text-[10px] cursor-pointer"
                                  title="Record reply"
                                >
                                  <MessageSquare className="h-3 w-3 inline" />
                                </button>
                              )}
                              {!r.opted_out && (
                                <button
                                  type="button"
                                  onClick={() => void handleMarkOutcome(r.id, "OPTED_OUT")}
                                  className="px-2 py-1 rounded border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 text-[10px] cursor-pointer"
                                  title="Mark Opted Out & Suppress permanently"
                                >
                                  <UserMinus className="h-3 w-3 inline" />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-10 text-center text-xs text-slate-400">
              Select a campaign on the left or import an Excel/CSV file above to inspect messages, preview signatures, and approve daily sends.
            </div>
          )}
        </div>
      </div>

      {/* RECIPIENT TWO-PART EMAIL + SIGNATURE PREVIEW & EDIT MODAL */}
      {previewRec && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-5 space-y-4 text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Edit3 className="h-4 w-4 text-amber-400" />
                  Inspect &amp; Edit Email + Live Signature Preview
                </h3>
                <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                  To: {previewRec.email} {previewRec.business_name ? `(${previewRec.business_name})` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewRec(null)}
                className="px-2 py-1 rounded hover:bg-slate-800 text-slate-400 cursor-pointer"
              >
                Close
              </button>
            </div>

            {previewRec.review_summary && (
              <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200">
                <strong>Review Context:</strong> {previewRec.review_summary}
              </div>
            )}

            <div className="space-y-2">
              <label className="block text-[11px] font-semibold text-slate-300">Subject Line</label>
              <input
                type="text"
                value={editRecSubject}
                onChange={(e) => setEditRecSubject(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-white"
              />
              <label className="block text-[11px] font-semibold text-slate-300 pt-1">
                Part 1: Email Body Text
              </label>
              <textarea
                rows={7}
                value={editRecMessage}
                onChange={(e) => setEditRecMessage(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-slate-200 font-sans"
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-300 flex items-center justify-between">
                <span>Part 2: Combined Outbound Preview (Content + Attached Signature at Bottom)</span>
                <span className="text-[10px] text-emerald-300 font-mono">
                  {selectedSigObj ? `Signature: ${selectedSigObj.name}` : "No Signature Attached"}
                </span>
              </div>
              <div
                className="rounded-xl border border-slate-700 bg-white text-slate-900 p-4 text-xs leading-relaxed"
                dangerouslySetInnerHTML={{
                  __html: composeColdEmailHtml(editRecMessage, selectedSigObj?.html_body || ""),
                }}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setPreviewRec(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-700 text-slate-300 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingRec}
                onClick={() => void handleSaveRecipientEdit()}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer"
              >
                {savingRec ? "Saving..." : "Save Recipient Content"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
