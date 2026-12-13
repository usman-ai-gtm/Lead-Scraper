"use client";

import React, { useState } from "react";
import { Download, X, FileSpreadsheet } from "lucide-react";

interface WaExportModalProps {
  open: boolean;
  onClose: () => void;
  batchId: string | null;
  selectedRecordIds: number[];
  authHeaders: (json?: boolean) => Record<string, string>;
  onError: (msg: string) => void;
}

const SCOPES = [
  { key: "available_only", label: "A. WhatsApp Available Only (Strictly Confirmed Only)" },
  { key: "not_available_only", label: "B. WhatsApp Not Available Only" },
  { key: "unknown_only", label: "C. Unknown Only" },
  { key: "invalid_only", label: "D. Invalid Numbers Only" },
  { key: "failed_only", label: "E. Verification Failed Only" },
  { key: "all", label: "F. All Records" },
  { key: "selected", label: "G. Selected Records" },
] as const;

export function WaExportModal({
  open,
  onClose,
  batchId,
  selectedRecordIds,
  authHeaders,
  onError,
}: WaExportModalProps) {
  const [scope, setScope] = useState<string>("all");
  const [format, setFormat] = useState<"xlsx" | "csv">("xlsx");
  const [downloading, setDownloading] = useState(false);

  if (!open) return null;

  const handleDownload = async () => {
    if (!batchId) {
      onError("Select or import a batch first.");
      return;
    }
    if (scope === "selected" && selectedRecordIds.length === 0) {
      onError("Select one or more rows first for Selected Records export.");
      return;
    }
    setDownloading(true);
    onError("");
    try {
      const res = await fetch("/api/admin/whatsapp-verification/export", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          batch_id: batchId,
          scope,
          format,
          record_ids: scope === "selected" ? selectedRecordIds : [],
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        onError(err.detail || "Export failed");
        return;
      }
      const blob = await res.blob();
      const disp = res.headers.get("content-disposition") || "";
      const fnMatch = disp.match(/filename="([^"]+)"/);
      const fileName = fnMatch?.[1] || `wa_${scope}_${batchId}.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      onClose();
    } catch (e: any) {
      onError(e?.message || "Export error");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-slate-900 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-emerald-400" /> Export WhatsApp Verification Results
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2">
          <label className="text-xs font-semibold text-slate-300">Export Scope</label>
          <div className="space-y-1.5">
            {SCOPES.map((s) => (
              <label
                key={s.key}
                className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs cursor-pointer ${
                  scope === s.key
                    ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-200"
                    : "bg-slate-950/60 border-white/10 text-slate-300 hover:bg-white/5"
                }`}
              >
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="wa_export_scope"
                    checked={scope === s.key}
                    onChange={() => setScope(s.key)}
                  />
                  {s.label}
                </span>
                {s.key === "selected" && (
                  <span className="text-[11px] font-mono text-slate-400">({selectedRecordIds.length})</span>
                )}
              </label>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setFormat("xlsx")}
            className={`flex-1 py-2 rounded-xl border text-xs font-bold ${
              format === "xlsx"
                ? "bg-blue-600/25 border-blue-400 text-blue-200"
                : "bg-slate-950 border-white/10 text-slate-300"
            }`}
          >
            Excel (.XLSX)
          </button>
          <button
            type="button"
            onClick={() => setFormat("csv")}
            className={`flex-1 py-2 rounded-xl border text-xs font-bold ${
              format === "csv"
                ? "bg-blue-600/25 border-blue-400 text-blue-200"
                : "bg-slate-950 border-white/10 text-slate-300"
            }`}
          >
            Spreadsheet (.CSV)
          </button>
        </div>

        <p className="text-[11px] text-slate-400">
          Includes all 20 required intelligence columns. Scope A strictly exports confirmed <code>WHATSAPP_AVAILABLE</code> rows only; unverified <code>UNKNOWN</code> rows never enter Scope A.
        </p>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-white/10 text-xs text-slate-300 hover:bg-white/5"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={downloading}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1.5"
          >
            <Download className="h-3.5 w-3.5" />
            {downloading ? "Generating..." : `Download ${format.toUpperCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
}
