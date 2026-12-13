"use client";

import React, { useState } from "react";
import {
  MapPin, FileSpreadsheet, PhoneCall, Upload, Search, CheckCircle2, AlertCircle,
  ExternalLink, Copy, RefreshCw, Plus, ShieldCheck, Globe, UserCheck
} from "lucide-react";
import { WA_COUNTRY_CHOICES, buildWaMeLink } from "@/lib/whatsapp-verify-phone";

interface WaInputTabsProps {
  authHeaders: (json?: boolean) => Record<string, string>;
  batches: any[];
  providers: any[];
  sourcesCatalog: {
    maps_sessions: any[];
    enrichment_batches: any[];
    leads_summary: { total_leads: number; leads_with_phone: number };
  };
  recentSingleTests: any[];
  selectedProvider: string;
  onImported: (batchId: string, message: string) => Promise<void>;
  onError: (msg: string) => void;
  onRefreshSingleTests: () => Promise<void>;
}

function statusPill(st: string) {
  const s = String(st || "").toUpperCase();
  if (s === "WHATSAPP_AVAILABLE") return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
  if (s === "WHATSAPP_NOT_AVAILABLE") return "bg-rose-500/20 text-rose-300 border-rose-500/40";
  if (s === "INVALID_NUMBER") return "bg-orange-500/20 text-orange-300 border-orange-500/40";
  if (s === "VERIFICATION_FAILED") return "bg-red-500/20 text-red-300 border-red-500/40";
  if (s === "PENDING") return "bg-blue-500/20 text-blue-300 border-blue-500/40";
  return "bg-amber-500/20 text-amber-300 border-amber-500/40"; // UNKNOWN
}

export function WaInputTabs({
  authHeaders,
  batches,
  providers,
  sourcesCatalog,
  recentSingleTests,
  selectedProvider,
  onImported,
  onError,
  onRefreshSingleTests,
}: WaInputTabsProps) {
  const [activeTab, setActiveTab] = useState<"maps" | "file" | "manual">("manual");
  const [targetBatchId, setTargetBatchId] = useState<string>("");
  const [customBatchName, setCustomBatchName] = useState<string>("");
  const [busy, setBusy] = useState<string | null>(null);

  // Tab A: Maps / Enrichment / Leads source preview
  const [sourceKind, setSourceKind] = useState<"maps_session" | "enrichment_batch" | "leads_db">("maps_session");
  const [sourceId, setSourceId] = useState<string>(sourcesCatalog?.maps_sessions?.[0]?.id || "");
  const [mapsSearch, setMapsSearch] = useState("");
  const [mapsPreview, setMapsPreview] = useState<{ total_available: number; already_imported_count: number; records: any[] } | null>(null);
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [mapsFallbackCountry, setMapsFallbackCountry] = useState<string>("");

  // Tab B: File Upload + Column Mapper
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [fileCountry, setFileCountry] = useState<string>("");
  const [filePreview, setFilePreview] = useState<any>(null);
  const [colMapping, setColMapping] = useState<Record<string, string>>({});

  // Tab C: Manual Paste + Owner Test My Number
  const [singlePhone, setSinglePhone] = useState("");
  const [singleCountry, setSingleCountry] = useState("");
  const [singleWebsite, setSingleWebsite] = useState("");
  const [singleCheckWeb, setSingleCheckWeb] = useState(true);
  const [singleProvider, setSingleProvider] = useState(selectedProvider || "e164_numbering_intel");
  const [confirmPaidLookup, setConfirmPaidLookup] = useState(false);
  const [singleTestResult, setSingleTestResult] = useState<any>(null);

  const [manualText, setManualText] = useState("");
  const [manualCountry, setManualCountry] = useState("");

  const copyText = (val: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(val);
    }
  };

  // --- Source A handlers ---
  const handlePreviewMapsSource = async (overrideKind?: string, overrideId?: string) => {
    const k = (overrideKind || sourceKind) as any;
    const id = overrideId !== undefined ? overrideId : sourceId;
    if (k !== "leads_db" && !id) {
      onError("Please select a Google Maps Research session or Enrichment batch.");
      return;
    }
    setBusy("preview_maps");
    onError("");
    try {
      const res = await fetch("/api/admin/whatsapp-verification/batches", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          action: "preview_maps_source",
          source_kind: k,
          source_id: id,
          search: mapsSearch,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onError(data.detail || "Failed to load records from selected source.");
        return;
      }
      setMapsPreview(data);
      setSelectedSourceIds([]);
    } catch (e: any) {
      onError(e?.message || "Failed to preview source records.");
    } finally {
      setBusy(null);
    }
  };

  const handleImportMapsSource = async (mode: "ALL" | "SELECTED") => {
    if (sourceKind !== "leads_db" && !sourceId) {
      onError("Select a source first.");
      return;
    }
    if (mode === "SELECTED" && selectedSourceIds.length === 0) {
      onError("Select at least one record checkbox to import.");
      return;
    }
    setBusy(`import_maps_${mode}`);
    onError("");
    try {
      const res = await fetch("/api/admin/whatsapp-verification/batches", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          action: "import_maps_source",
          source_kind: sourceKind,
          source_id: sourceId,
          import_mode: mode,
          selected_source_ids: selectedSourceIds,
          target_batch_id: targetBatchId || null,
          batch_name: customBatchName || undefined,
          verification_provider: selectedProvider,
          default_country: mapsFallbackCountry || null,
          skip_existing: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onError(data.detail || "Import failed");
        return;
      }
      const msg = `Imported ${data.insertedCount} number(s) (${data.validNormalizedCount} valid E.164, ${data.invalidCount} invalid/ambiguous, ${data.duplicateWithinAndCrossCount} duplicates, ${data.skippedAlreadyImportedCount} already-imported skipped).`;
      await onImported(data.batch?.id || "", msg);
      setSelectedSourceIds([]);
    } catch (e: any) {
      onError(e?.message || "Import error");
    } finally {
      setBusy(null);
    }
  };

  // --- Source B handlers ---
  const handlePreviewUploadedFile = async (overrideMap?: Record<string, string>) => {
    if (!uploadFile) {
      onError("Select an XLSX, XLS, or CSV file first.");
      return;
    }
    setBusy("preview_file");
    onError("");
    try {
      const fd = new FormData();
      fd.append("action", "preview_file");
      fd.append("file", uploadFile);
      if (fileCountry) fd.append("default_country", fileCountry);
      if (overrideMap && Object.keys(overrideMap).length > 0) {
        fd.append("column_mapping", JSON.stringify(overrideMap));
      }
      const res = await fetch("/api/admin/whatsapp-verification/batches", {
        method: "POST",
        headers: authHeaders(false),
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onError(data.detail || "Failed to parse spreadsheet");
        return;
      }
      setFilePreview(data.preview);
      setColMapping(data.preview?.analysis?.mapping || {});
    } catch (e: any) {
      onError(e?.message || "Failed to inspect file");
    } finally {
      setBusy(null);
    }
  };

  const handleCommitUploadedFile = async () => {
    if (!uploadFile) return;
    setBusy("import_file");
    onError("");
    try {
      const fd = new FormData();
      fd.append("action", "import_file");
      fd.append("file", uploadFile);
      if (fileCountry) fd.append("default_country", fileCountry);
      if (targetBatchId) fd.append("target_batch_id", targetBatchId);
      if (customBatchName) fd.append("batch_name", customBatchName);
      fd.append("verification_provider", selectedProvider);
      fd.append("column_mapping", JSON.stringify(colMapping));
      const res = await fetch("/api/admin/whatsapp-verification/batches", {
        method: "POST",
        headers: authHeaders(false),
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onError(data.detail || "File import failed");
        return;
      }
      const msg = `Imported ${data.insertedCount} row(s) from ${uploadFile.name} (${data.validNormalizedCount} valid E.164, ${data.invalidCount} invalid/ambiguous, ${data.duplicateWithinAndCrossCount} duplicates).`;
      setFilePreview(null);
      setUploadFile(null);
      await onImported(data.batch?.id || "", msg);
    } catch (e: any) {
      onError(e?.message || "File upload error");
    } finally {
      setBusy(null);
    }
  };

  // --- Source C handlers ---
  const handleRunSingleTest = async () => {
    if (!singlePhone.trim()) {
      onError("Enter your phone number to test.");
      return;
    }
    setBusy("single_test");
    onError("");
    try {
      const res = await fetch("/api/admin/whatsapp-verification/test-number", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          phone_number: singlePhone.trim(),
          country: singleCountry || null,
          provider_key: singleProvider,
          website: singleWebsite.trim() || null,
          check_website_signal: singleCheckWeb,
          confirm_paid_lookup: confirmPaidLookup,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onError(data.detail || "Single-number test failed");
        return;
      }
      setSingleTestResult(data.result);
      await onRefreshSingleTests();
    } catch (e: any) {
      onError(e?.message || "Single-number test error");
    } finally {
      setBusy(null);
    }
  };

  const handleImportManual = async () => {
    if (!manualText.trim()) {
      onError("Paste at least one phone number.");
      return;
    }
    setBusy("import_manual");
    onError("");
    try {
      const res = await fetch("/api/admin/whatsapp-verification/batches", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          action: "import_manual",
          raw_numbers: manualText,
          country: manualCountry || null,
          target_batch_id: targetBatchId || null,
          batch_name: customBatchName || undefined,
          verification_provider: selectedProvider,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onError(data.detail || "Manual import failed");
        return;
      }
      const msg = `Imported ${data.insertedCount} manual number(s) (${data.validNormalizedCount} valid E.164, ${data.invalidCount} invalid/ambiguous, ${data.duplicateWithinAndCrossCount} duplicates).`;
      setManualText("");
      await onImported(data.batch?.id || "", msg);
    } catch (e: any) {
      onError(e?.message || "Manual import error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("manual")}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border ${
              activeTab === "manual"
                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                : "bg-slate-950/60 text-slate-300 border-white/10 hover:bg-white/5"
            }`}
          >
            <PhoneCall className="h-3.5 w-3.5" /> Test My Number & Manual Paste
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("maps")}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border ${
              activeTab === "maps"
                ? "bg-blue-500/20 text-blue-300 border-blue-500/40"
                : "bg-slate-950/60 text-slate-300 border-white/10 hover:bg-white/5"
            }`}
          >
            <MapPin className="h-3.5 w-3.5" /> Google Maps & Enrichment Data
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("file")}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border ${
              activeTab === "file"
                ? "bg-purple-500/20 text-purple-300 border-purple-500/40"
                : "bg-slate-950/60 text-slate-300 border-white/10 hover:bg-white/5"
            }`}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" /> Upload LinkedIn / Enrichment File
          </button>
        </div>

        {/* Shared Target Batch Destination for Imports */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={targetBatchId}
            onChange={(e) => setTargetBatchId(e.target.value)}
            className="rounded-xl bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="">+ Create New Verification Batch</option>
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                Append to: {b.name} ({b.total_records})
              </option>
            ))}
          </select>
          {!targetBatchId && (
            <input
              value={customBatchName}
              onChange={(e) => setCustomBatchName(e.target.value)}
              placeholder="Optional Batch Name..."
              className="rounded-xl bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-slate-200 w-48"
            />
          )}
        </div>
      </div>

      {/* TAB C: TEST MY NUMBER + MANUAL ENTRY */}
      {activeTab === "manual" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Owner Testing Mode (Single Number) */}
          <div className="lg:col-span-6 rounded-xl border border-emerald-500/20 bg-slate-950/60 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-emerald-300 flex items-center gap-2">
                <UserCheck className="h-4 w-4" /> Test My Number (Owner Quick Verification)
              </h3>
              <span className="text-[11px] text-slate-400">No bulk job • Zero messages sent</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                value={singlePhone}
                onChange={(e) => setSinglePhone(e.target.value)}
                placeholder="e.g. +923001234567 or 03001234567"
                className="rounded-xl bg-slate-900 border border-white/10 px-3 py-2 text-xs text-slate-100"
              />
              <select
                value={singleCountry}
                onChange={(e) => setSingleCountry(e.target.value)}
                className="rounded-xl bg-slate-900 border border-white/10 px-3 py-2 text-xs text-slate-100"
              >
                <option value="">Require +CountryCode (No Guessing)</option>
                {WA_COUNTRY_CHOICES.map((c) => (
                  <option key={c.iso} value={c.iso}>
                    {c.name} ({c.dialCode})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                value={singleWebsite}
                onChange={(e) => setSingleWebsite(e.target.value)}
                placeholder="Optional business website (check wa.me badge)"
                className="rounded-xl bg-slate-900 border border-white/10 px-3 py-2 text-xs text-slate-100"
              />
              <select
                value={singleProvider}
                onChange={(e) => setSingleProvider(e.target.value)}
                className="rounded-xl bg-slate-900 border border-white/10 px-3 py-2 text-xs text-slate-100"
              >
                {providers.map((p) => (
                  <option key={p.provider_key} value={p.provider_key}>
                    {p.provider_name} {p.configured ? "" : "(Not Configured)"}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={singleCheckWeb}
                  onChange={(e) => setSingleCheckWeb(e.target.checked)}
                />
                Inspect public website for declared wa.me links
              </label>
              {singleProvider === "twilio_lookup" && (
                <label className="flex items-center gap-2 text-amber-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmPaidLookup}
                    onChange={(e) => setConfirmPaidLookup(e.target.checked)}
                  />
                  Confirm paid Twilio lookup (~$0.008)
                </label>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handleRunSingleTest()}
              disabled={busy === "single_test"}
              className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {busy === "single_test" ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              Run Single-Number Verification Test
            </button>

            {singleTestResult && (
              <div className="rounded-xl border border-white/10 bg-slate-900 p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={`px-2 py-0.5 rounded-full border font-bold text-[11px] ${statusPill(singleTestResult.whatsapp_status)}`}>
                    {singleTestResult.whatsapp_status}
                  </span>
                  <span className="text-slate-400 font-mono">
                    {singleTestResult.normalized?.normalizedE164 || "Not Normalized"}
                    {singleTestResult.normalized?.countryIso ? ` • ${singleTestResult.normalized.countryIso}` : ""}
                  </span>
                </div>
                <p className="text-slate-300">
                  <strong className="text-slate-100">Method:</strong> {singleTestResult.verification_method} ({singleTestResult.confidence_classification})
                </p>
                {singleTestResult.error_details && (
                  <p className="text-amber-300/90 text-[11px] leading-relaxed">{singleTestResult.error_details}</p>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  {singleTestResult.normalized?.waMeLink ? (
                    <>
                      <a
                        href={singleTestResult.normalized.waMeLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/30 text-emerald-200 font-semibold flex items-center gap-1"
                      >
                        Open WhatsApp Chat <ExternalLink className="h-3 w-3" />
                      </a>
                      <button
                        type="button"
                        onClick={() => copyText(singleTestResult.normalized.waMeLink)}
                        className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 flex items-center gap-1"
                      >
                        <Copy className="h-3 w-3" /> Copy Link
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText(singleTestResult.normalized.normalizedE164)}
                        className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 flex items-center gap-1"
                      >
                        <Copy className="h-3 w-3" /> Copy Number
                      </button>
                    </>
                  ) : (
                    <span className="text-[11px] text-rose-300">No wa.me link generated (invalid or ambiguous number).</span>
                  )}
                </div>
                <div className="pt-1 border-t border-white/5 text-[11px] text-slate-400">
                  <strong className="text-slate-300">Business Profile & Picture:</strong>{" "}
                  {singleTestResult.business_profile?.profile_picture_url ? (
                    <a href={singleTestResult.business_profile.profile_picture_url} target="_blank" rel="noopener noreferrer" className="text-blue-300 underline">
                      Authorized Picture URL ({singleTestResult.business_profile.display_name || "WABA"})
                    </a>
                  ) : (
                    singleTestResult.business_profile?.profile_picture_status || "Profile Picture Not Available Through Authorized Sources."
                  )}
                </div>
              </div>
            )}

            {recentSingleTests.length > 0 && (
              <div className="text-[11px] text-slate-400 space-y-1 pt-1">
                <div className="font-semibold text-slate-300">Recent Owner Tests:</div>
                <div className="max-h-24 overflow-y-auto space-y-1">
                  {recentSingleTests.slice(0, 5).map((t) => (
                    <div key={t.id} className="flex items-center justify-between bg-slate-900/60 rounded-lg px-2 py-1">
                      <span className="font-mono text-slate-200">{t.normalized_phone || t.original_phone}</span>
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] ${statusPill(t.whatsapp_status)}`}>
                        {t.whatsapp_status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Bulk Manual Paste */}
          <div className="lg:col-span-6 rounded-xl border border-white/10 bg-slate-950/60 p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Plus className="h-4 w-4 text-blue-400" /> Paste Multiple Phone Numbers (1 per line)
            </h3>
            <p className="text-[11px] text-slate-400">
              Supports international +E.164 formats or local numbers paired with an explicit country selection. Ambiguous numbers missing country codes are flagged as INVALID_NUMBER without guessing.
            </p>
            <textarea
              rows={6}
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder={"+1 813-491-7717\n+92 300 1234567\n+44 20 7946 0958\n03219876543"}
              className="w-full rounded-xl bg-slate-900 border border-white/10 p-3 text-xs font-mono text-slate-100"
            />
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={manualCountry}
                onChange={(e) => setManualCountry(e.target.value)}
                className="rounded-xl bg-slate-900 border border-white/10 px-3 py-2 text-xs text-slate-100 flex-1"
              >
                <option value="">Require International +Code (No Country Assumed)</option>
                {WA_COUNTRY_CHOICES.map((c) => (
                  <option key={c.iso} value={c.iso}>
                    Fallback Country for Local Numbers: {c.name} ({c.dialCode})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleImportManual()}
                disabled={busy === "import_manual"}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white flex items-center gap-1.5 disabled:opacity-60"
              >
                {busy === "import_manual" ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                Import Numbers into Batch
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB A: GOOGLE MAPS & ENRICHMENT RECORDS */}
      {activeTab === "maps" && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <select
              value={sourceKind}
              onChange={(e) => {
                const k = e.target.value as any;
                setSourceKind(k);
                setMapsPreview(null);
                if (k === "maps_session") setSourceId(sourcesCatalog?.maps_sessions?.[0]?.id || "");
                else if (k === "enrichment_batch") setSourceId(sourcesCatalog?.enrichment_batches?.[0]?.id || "");
                else setSourceId("leads");
              }}
              className="md:col-span-3 rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-xs text-slate-100"
            >
              <option value="maps_session">Google Maps Research Sessions ({sourcesCatalog.maps_sessions.length})</option>
              <option value="enrichment_batch">Business Contact Enrichment Batches ({sourcesCatalog.enrichment_batches.length})</option>
              <option value="leads_db">Saved Leads Database ({sourcesCatalog.leads_summary?.leads_with_phone || 0} with phone)</option>
            </select>

            {sourceKind === "maps_session" && (
              <select
                value={sourceId}
                onChange={(e) => { setSourceId(e.target.value); setMapsPreview(null); }}
                className="md:col-span-4 rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-xs text-slate-100"
              >
                {sourcesCatalog.maps_sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.enriched_phones_count} phones / {s.total_urls_saved} URLs)
                  </option>
                ))}
              </select>
            )}
            {sourceKind === "enrichment_batch" && (
              <select
                value={sourceId}
                onChange={(e) => { setSourceId(e.target.value); setMapsPreview(null); }}
                className="md:col-span-4 rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-xs text-slate-100"
              >
                {sourcesCatalog.enrichment_batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.with_phone} phones / {b.total_processed} processed)
                  </option>
                ))}
              </select>
            )}
            {sourceKind === "leads_db" && (
              <div className="md:col-span-4 rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-xs text-slate-300 flex items-center">
                Workspace Leads with Phone: {sourcesCatalog.leads_summary?.leads_with_phone || 0}
              </div>
            )}

            <input
              value={mapsSearch}
              onChange={(e) => setMapsSearch(e.target.value)}
              placeholder="Filter business/keyword/phone..."
              className="md:col-span-3 rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-xs text-slate-100"
            />
            <button
              type="button"
              onClick={() => void handlePreviewMapsSource()}
              disabled={busy === "preview_maps"}
              className="md:col-span-2 rounded-xl bg-blue-600 hover:bg-blue-500 px-3 py-2 text-xs font-bold text-white flex items-center justify-center gap-1.5"
            >
              {busy === "preview_maps" ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
              Preview Records
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/60 border border-white/10 rounded-xl px-3 py-2 text-xs">
            <div className="flex items-center gap-3 text-slate-300">
              <span>
                Fallback Country (if phone lacks country & row lacks country):
              </span>
              <select
                value={mapsFallbackCountry}
                onChange={(e) => setMapsFallbackCountry(e.target.value)}
                className="rounded-lg bg-slate-900 border border-white/10 px-2 py-1 text-xs text-slate-200"
              >
                <option value="">Strict (Require Row Country or +Code)</option>
                {WA_COUNTRY_CHOICES.map((c) => (
                  <option key={c.iso} value={c.iso}>{c.name} ({c.dialCode})</option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-2">
              {selectedSourceIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleImportMapsSource("SELECTED")}
                  disabled={Boolean(busy)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white"
                >
                  Import Selected ({selectedSourceIds.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleImportMapsSource("ALL")}
                disabled={Boolean(busy)}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white flex items-center gap-1.5"
              >
                {busy === "import_maps_ALL" ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                Import All Available Numbers {mapsPreview ? `(${mapsPreview.total_available})` : ""}
              </button>
            </div>
          </div>

          {mapsPreview && (
            <div className="rounded-xl border border-white/10 bg-slate-950/70 overflow-hidden">
              <div className="px-3 py-2 border-b border-white/10 flex flex-wrap items-center justify-between text-[11px] text-slate-300">
                <span>
                  Found <strong className="text-white">{mapsPreview.total_available}</strong> phone-bearing record(s) (showing up to 80) • Already imported before: <strong className="text-amber-300">{mapsPreview.already_imported_count}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const importable = mapsPreview.records.filter((r) => !r.already_imported).map((r) => r.source_record_id);
                    setSelectedSourceIds((prev) => (prev.length === importable.length ? [] : importable));
                  }}
                  className="text-blue-300 hover:underline font-semibold"
                >
                  Toggle Select Page Unimported
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-900/90 text-slate-400 sticky top-0">
                    <tr>
                      <th className="p-2 w-8"></th>
                      <th className="p-2">Business Name</th>
                      <th className="p-2">Phone</th>
                      <th className="p-2">Country / Location</th>
                      <th className="p-2">Category</th>
                      <th className="p-2">Import State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {mapsPreview.records.map((r) => (
                      <tr key={r.source_record_id} className="hover:bg-white/5">
                        <td className="p-2">
                          <input
                            type="checkbox"
                            checked={selectedSourceIds.includes(r.source_record_id)}
                            disabled={r.already_imported}
                            onChange={(e) => {
                              if (e.target.checked) setSelectedSourceIds((p) => [...p, r.source_record_id]);
                              else setSelectedSourceIds((p) => p.filter((x) => x !== r.source_record_id));
                            }}
                          />
                        </td>
                        <td className="p-2 font-medium text-slate-200">{r.business_name || "(Unnamed)"}</td>
                        <td className="p-2 font-mono text-emerald-300">{r.phone}</td>
                        <td className="p-2 text-slate-400">{[r.location, r.country].filter(Boolean).join(", ") || "-"}</td>
                        <td className="p-2 text-slate-400">{r.business_category || "-"}</td>
                        <td className="p-2">
                          {r.already_imported ? (
                            <span className="text-amber-300">Already Imported (Skipped)</span>
                          ) : (
                            <span className="text-emerald-300">Ready</span>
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
      )}

      {/* TAB B: XLSX / XLS / CSV UPLOAD + COLUMN MAPPER */}
      {activeTab === "file" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex-1 min-w-[260px] rounded-xl border border-dashed border-purple-500/40 bg-slate-950/70 px-4 py-3 text-xs text-slate-300 cursor-pointer hover:border-purple-400 flex items-center gap-2">
              <Upload className="h-4 w-4 text-purple-400 shrink-0" />
              <span className="truncate">{uploadFile ? `${uploadFile.name} (${(uploadFile.size / 1024).toFixed(1)} KB)` : "Choose LinkedIn / Enrichment XLSX, XLS, or CSV file..."}</span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setUploadFile(f);
                  setFilePreview(null);
                }}
              />
            </label>
            <select
              value={fileCountry}
              onChange={(e) => setFileCountry(e.target.value)}
              className="rounded-xl bg-slate-950 border border-white/10 px-3 py-2.5 text-xs text-slate-200"
            >
              <option value="">Strict (Use File Country or +Code)</option>
              {WA_COUNTRY_CHOICES.map((c) => (
                <option key={c.iso} value={c.iso}>Default Fallback: {c.name} ({c.dialCode})</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void handlePreviewUploadedFile()}
              disabled={!uploadFile || busy === "preview_file"}
              className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-xs font-bold text-white disabled:opacity-50 flex items-center gap-1.5"
            >
              {busy === "preview_file" ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
              Detect Columns & Preview
            </button>
          </div>

          {filePreview && (
            <div className="rounded-xl border border-white/10 bg-slate-950/70 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap gap-3">
                  <span>Rows: <strong className="text-white">{filePreview.total_uploaded_rows}</strong></span>
                  <span>With Phone: <strong className="text-blue-300">{filePreview.rows_with_phone}</strong></span>
                  <span>Valid E.164: <strong className="text-emerald-300">{filePreview.valid_phone_count}</strong></span>
                  <span>Invalid/Ambiguous: <strong className="text-orange-300">{filePreview.invalid_or_ambiguous_count}</strong></span>
                  <span>Duplicates: <strong className="text-amber-300">{filePreview.duplicate_phone_count}</strong></span>
                </div>
                <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                  filePreview.analysis?.confidence === "high"
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : "bg-amber-500/20 text-amber-300 border-amber-500/40"
                }`}>
                  Column Detection: {String(filePreview.analysis?.confidence || "uncertain").toUpperCase()}
                </span>
              </div>

              {/* Explicit Column Mapper */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
                {[
                  ["phone", "Phone Column *"],
                  ["businessName", "Business Name"],
                  ["country", "Country"],
                  ["location", "Location / City"],
                  ["website", "Website"],
                  ["businessCategory", "Category"],
                  ["email", "Email"],
                  ["googleMapsUrl", "Google Maps URL"],
                  ["linkedinProfileUrl", "LinkedIn URL"],
                  ["keyword", "Keyword"],
                ].map(([fieldKey, label]) => (
                  <div key={fieldKey} className="space-y-1">
                    <label className="text-slate-400 block">{label}</label>
                    <select
                      value={colMapping[fieldKey] || ""}
                      onChange={(e) => {
                        const updated = { ...colMapping, [fieldKey]: e.target.value };
                        setColMapping(updated);
                      }}
                      className="w-full rounded-lg bg-slate-900 border border-white/10 px-2 py-1 text-slate-200"
                    >
                      <option value="">(None)</option>
                      {(filePreview.analysis?.headers || []).map((h: string) => (
                        <option key={h} value={h}>{h}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void handlePreviewUploadedFile(colMapping)}
                  className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200"
                >
                  Apply Column Mapping Preview
                </button>
                <button
                  type="button"
                  onClick={() => void handleCommitUploadedFile()}
                  disabled={busy === "import_file" || !colMapping.phone}
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white disabled:opacity-50"
                >
                  {busy === "import_file" ? "Importing..." : `Confirm & Import ${filePreview.rows_with_phone} Record(s)`}
                </button>
              </div>

              {filePreview.sample_rows?.length > 0 && (
                <div className="max-h-44 overflow-y-auto border border-white/10 rounded-lg">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-900 text-slate-400">
                      <tr>
                        <th className="p-1.5">Row</th>
                        <th className="p-1.5">Business</th>
                        <th className="p-1.5">Original Phone</th>
                        <th className="p-1.5">Normalized E.164</th>
                        <th className="p-1.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {filePreview.sample_rows.map((r: any) => (
                        <tr key={r.sourceRowNumber}>
                          <td className="p-1.5 text-slate-400">#{r.sourceRowNumber}</td>
                          <td className="p-1.5 text-slate-200">{r.businessName || "-"}</td>
                          <td className="p-1.5 font-mono text-slate-300">{r.originalPhone}</td>
                          <td className="p-1.5 font-mono text-emerald-300">{r.normalized?.normalizedE164 || "-"}</td>
                          <td className="p-1.5 text-slate-400">{r.normalized?.valid ? "Valid E.164 -> PENDING" : r.normalized?.error}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
