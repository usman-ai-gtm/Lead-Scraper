"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Mail, Download, Upload, Play, Pause, Square, Trash2,
  RefreshCw, CheckCircle2, AlertCircle, Clock, FileSignature
} from "lucide-react";
import { parseColdEmailCsv, validateColdCsvRows, ParsedColdRecipientRow } from "@/lib/cold-csv";

export default function ColdCampaignsStudioPage() {
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [signatures, setSignatures] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // New Campaign State
  const [campaignName, setCampaignName] = useState("");
  const [timingMode, setTimingMode] = useState<"FIXED" | "RANDOM">("FIXED");
  const [fixedDelay, setFixedDelay] = useState(4);
  const [randomMin, setRandomMin] = useState(6);
  const [randomMax, setRandomMax] = useState(8);
  const [signatureId, setSignatureId] = useState<string>("");
  const [parsedRows, setParsedRows] = useState<ParsedColdRecipientRow[]>([]);
  const [selectedMap, setSelectedMap] = useState<Record<number, boolean>>({});
  const [headerError, setHeaderError] = useState("");

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const loadData = async () => {
    setLoading(true);
    try {
      const [cRes, sRes] = await Promise.all([
        fetch("/api/cold-campaigns", { headers: { Authorization: `Bearer ${getToken()}` }, cache: "no-store" }),
        fetch("/api/signatures", { headers: { Authorization: `Bearer ${getToken()}` }, cache: "no-store" }),
      ]);
      const cData = await cRes.json();
      const sData = await sRes.json();
      setCampaigns(cData.campaigns || []);
      setSignatures(sData.signatures || []);
    } catch (e: any) {
      setError(e?.message || "Failed to load campaigns");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    setHeaderError("");
    setError("");
    const text = await file.text();
    const raw = parseColdEmailCsv(text);
    const res = validateColdCsvRows(raw);
    if (!res.headersValid) {
      setHeaderError(res.headerError || "Invalid CSV headers");
      setParsedRows([]);
      return;
    }
    setParsedRows(res.recipients);
    const sel: Record<number, boolean> = {};
    res.recipients.forEach((r) => {
      sel[r.rowNumber] = r.valid;
    });
    setSelectedMap(sel);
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

    const res = await fetch("/api/cold-campaigns", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getToken()}`,
      },
      body: JSON.stringify({
        name: campaignName,
        timing_mode: timingMode,
        fixed_delay_minutes: fixedDelay,
        random_min_minutes: randomMin,
        random_max_minutes: randomMax,
        signature_id: signatureId ? Number(signatureId) : null,
        recipients: toImport,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.detail || "Failed to create campaign");
    } else {
      setSuccess(`Campaign "${data.campaign.name}" created with ${toImport.length} recipients.`);
      setCampaignName("");
      setParsedRows([]);
      await loadData();
    }
  };

  const handleAction = async (id: number, action: "start" | "pause" | "resume" | "cancel") => {
    setError("");
    const res = await fetch(`/api/cold-campaigns/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getToken()}`,
      },
      body: JSON.stringify({ action }),
    });
    if (!res.ok) {
      const d = await res.json();
      setError(d.detail || "Action failed");
    } else {
      await loadData();
    }
  };

  const handleDelete = async (id: number) => {
    if (!confirm("Delete this campaign permanently?")) return;
    await fetch(`/api/cold-campaigns/${id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    await loadData();
  };

  return (
    <div className="p-6 md:p-8 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Cold Email Campaign Studio
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Independent CSV-driven personalized cold email campaigns with persistent Gmail OAuth queue &amp; timing controls.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/app/signatures"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <FileSignature className="h-4 w-4" />
            Email Signature Studio
          </Link>
          <a
            href="/api/cold-campaigns/template"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-sm font-semibold"
          >
            <Download className="h-4 w-4" />
            Download Cold Email CSV Template
          </a>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-400 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* Create & CSV Import */}
      <form
        onSubmit={handleCreateCampaign}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-4"
      >
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Upload className="h-4 w-4 text-amber-500" />
          Import CSV &amp; Create Campaign
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <input
            type="text"
            placeholder="Campaign Name"
            value={campaignName}
            onChange={(e) => setCampaignName(e.target.value)}
            required
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
          />
          <select
            value={timingMode}
            onChange={(e) => setTimingMode(e.target.value as "FIXED" | "RANDOM")}
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
          >
            <option value="FIXED" className="bg-slate-900 text-white">Fixed Delay (e.g. every 4 min)</option>
            <option value="RANDOM" className="bg-slate-900 text-white">Random Range (e.g. 6-8 min)</option>
          </select>
          {timingMode === "FIXED" ? (
            <input
              type="number"
              min={1}
              max={120}
              value={fixedDelay}
              onChange={(e) => setFixedDelay(Number(e.target.value))}
              placeholder="Minutes between emails"
              className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
            />
          ) : (
            <div className="flex gap-2">
              <input
                type="number"
                min={1}
                max={120}
                value={randomMin}
                onChange={(e) => setRandomMin(Number(e.target.value))}
                placeholder="Min"
                className="w-1/2 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
              />
              <input
                type="number"
                min={1}
                max={180}
                value={randomMax}
                onChange={(e) => setRandomMax(Number(e.target.value))}
                placeholder="Max"
                className="w-1/2 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
              />
            </div>
          )}
          <select
            value={signatureId}
            onChange={(e) => setSignatureId(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
          >
            <option value="" className="bg-slate-900 text-white">No Signature</option>
            {signatures.map((s) => (
              <option key={s.id} value={s.id} className="bg-slate-900 text-white">
                {s.name} {s.is_default ? "(Default)" : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <input
            type="file"
            accept=".csv"
            onChange={(e) => void handleFileUpload(e.target.files?.[0] || null)}
            className="text-sm"
          />
          <button
            type="submit"
            disabled={parsedRows.length === 0}
            className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-slate-950 font-semibold text-sm"
          >
            Confirm Import &amp; Create Campaign
          </button>
        </div>

        {headerError && <p className="text-xs text-rose-400">{headerError}</p>}

        {parsedRows.length > 0 && (
          <div className="overflow-x-auto max-h-72 border border-slate-200 dark:border-slate-800 rounded-xl">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100 dark:bg-slate-800/80 text-slate-500 sticky top-0">
                <tr>
                  <th className="p-2">Select</th>
                  <th className="p-2">Row</th>
                  <th className="p-2">Email</th>
                  <th className="p-2">Subject</th>
                  <th className="p-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {parsedRows.map((r) => (
                  <tr key={r.rowNumber}>
                    <td className="p-2">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedMap[r.rowNumber])}
                        disabled={!r.valid}
                        onChange={(e) =>
                          setSelectedMap((prev) => ({ ...prev, [r.rowNumber]: e.target.checked }))
                        }
                      />
                    </td>
                    <td className="p-2">{r.rowNumber}</td>
                    <td className="p-2">{r.email}</td>
                    <td className="p-2">{r.subject}</td>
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
        )}
      </form>

      {/* Campaigns List */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Mail className="h-4 w-4 text-amber-500" />
            Your Cold Email Campaigns ({campaigns.length})
          </h2>
          <button onClick={() => void loadData()} className="text-xs text-slate-400 hover:text-white flex items-center gap-1">
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>

        {loading ? (
          <p className="text-sm text-slate-500">Loading...</p>
        ) : campaigns.length === 0 ? (
          <p className="text-sm text-slate-500">No cold email campaigns yet. Upload a CSV above to create one.</p>
        ) : (
          <div className="space-y-3">
            {campaigns.map((c) => (
              <div
                key={c.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold">{c.name}</span>
                    <span className="text-xs px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">
                      {c.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-3">
                    <span>Recipients: {c.total_recipients}</span>
                    <span>Submitted: {c.sent_count}</span>
                    <span>Failed: {c.failed_count}</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {c.timing_mode === "RANDOM"
                        ? `Random ${c.random_min_minutes}-${c.random_max_minutes}m`
                        : `Fixed ${c.fixed_delay_minutes}m`}
                    </span>
                    {c.next_send_at && c.status === "RUNNING" && (
                      <span>Next: {new Date(c.next_send_at).toLocaleTimeString()}</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {(c.status === "DRAFT" || c.status === "PAUSED") && (
                    <button
                      onClick={() => void handleAction(c.id, c.status === "PAUSED" ? "resume" : "start")}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {c.status === "PAUSED" ? "Resume" : "Start"}
                    </button>
                  )}
                  {c.status === "RUNNING" && (
                    <button
                      onClick={() => void handleAction(c.id, "pause")}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-semibold"
                    >
                      <Pause className="h-3.5 w-3.5" />
                      Pause
                    </button>
                  )}
                  {c.status !== "CANCELLED" && c.status !== "COMPLETED" && (
                    <button
                      onClick={() => void handleAction(c.id, "cancel")}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                    >
                      <Square className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                  )}
                  <button
                    onClick={() => void handleDelete(c.id)}
                    className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10"
                    title="Delete campaign"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
