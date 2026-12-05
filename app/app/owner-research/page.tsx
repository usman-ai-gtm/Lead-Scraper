"use client";

import React, { useEffect, useState } from "react";
import {
  Search, Download, Upload, FileSpreadsheet, Globe, MapPin,
  RefreshCw, CheckCircle2, AlertCircle, Lock, ExternalLink
} from "lucide-react";

export default function OwnerLiveResearchStudioPage() {
  const [sessions, setSessions] = useState<any[]>([]);
  const [results, setResults] = useState<any[]>([]);
  const [imports, setImports] = useState<any[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Search form
  const [keyword, setKeyword] = useState("");
  const [countriesText, setCountriesText] = useState("United States");
  const [citiesText, setCitiesText] = useState("New York, Chicago");
  const [quantity, setQuantity] = useState(25);
  const [useMaps, setUseMaps] = useState(true);
  const [useWeb, setUseWeb] = useState(true);

  // Import state
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<any>(null);
  const [importing, setImporting] = useState(false);

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const loadSessions = async (sessionId?: string) => {
    setLoading(true);
    setError("");
    try {
      const qs = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : "";
      const res = await fetch(`/api/owner-research/sessions${qs}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
        cache: "no-store",
      });
      if (res.status === 403 || res.status === 401) {
        setForbidden(true);
        setLoading(false);
        return;
      }
      const data = await res.json();
      setSessions(data.sessions || []);
      setResults(data.results || []);
      setImports(data.imports || []);
      if (sessionId) {
        setActiveSessionId(sessionId);
      } else if (data.sessions?.[0]?.id) {
        setActiveSessionId(data.sessions[0].id);
      }
    } catch (e: any) {
      setError(e?.message || "Failed to load research sessions");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSessions();
  }, []);

  const handleStartResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError("");
    setSuccess("");
    const sources: string[] = [];
    if (useMaps) sources.push("google_maps_places");
    if (useWeb) sources.push("web_search");
    if (sources.length === 0) {
      setError("Select at least one search source.");
      setRunning(false);
      return;
    }

    try {
      const res = await fetch("/api/owner-research/sessions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({
          keyword,
          countries: countriesText.split(",").map((s) => s.trim()).filter(Boolean),
          cities: citiesText.split(",").map((s) => s.trim()).filter(Boolean),
          requested_quantity: quantity,
          sources,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Research failed");
      } else {
        setSuccess(`Completed research: ${data.results?.length || 0} results found.`);
        if (data.errors?.length > 0) {
          setError(`Provider warnings: ${data.errors.join(" | ")}`);
        }
        await loadSessions(data.session?.id);
      }
    } catch (e: any) {
      setError(e?.message || "Research request failed");
    } finally {
      setRunning(false);
    }
  };

  const handleDownload = async (url: string, fallbackName: string) => {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!res.ok) {
      setError("Download failed");
      return;
    }
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = fallbackName;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const handleImport = async (mode: "preview" | "commit") => {
    if (!importFile) return;
    setImporting(true);
    setError("");
    setSuccess("");
    try {
      const fd = new FormData();
      fd.append("file", importFile);
      fd.append("mode", mode);
      if (activeSessionId) fd.append("session_id", activeSessionId);

      const res = await fetch("/api/owner-research/import", {
        method: "POST",
        headers: { Authorization: `Bearer ${getToken()}` },
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Import failed");
      } else if (mode === "preview") {
        setImportPreview(data);
      } else {
        setSuccess(
          `Import applied: ${data.updated_rows} updated, ${data.inserted_rows} inserted, ${data.error_rows} errors.`
        );
        setImportPreview(null);
        setImportFile(null);
        await loadSessions(data.session_id || activeSessionId);
      }
    } catch (e: any) {
      setError(e?.message || "Import error");
    } finally {
      setImporting(false);
    }
  };

  if (loading) {
    return (
      <div className="p-8 flex items-center gap-3 text-slate-400">
        <RefreshCw className="h-5 w-5 animate-spin" />
        <span>Loading Owner Live Research Studio...</span>
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="p-8 max-w-xl mx-auto">
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-rose-200 flex items-start gap-3">
          <Lock className="h-6 w-6 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-lg font-bold">Private Feature — Access Denied</h2>
            <p className="text-sm text-rose-300/80 mt-1">
              Owner Live Research Studio is a private feature restricted by the Master Owner.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 md:p-8 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Owner Live Research Studio
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Live Google Maps Places &amp; multi-provider research with Excel (.xlsx) export, edit, and safe re-import.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() =>
              void handleDownload("/api/owner-research/template", "owner_live_research_template.xlsx")
            }
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Download Blank Template
          </button>
          {activeSessionId && (
            <button
              onClick={() =>
                void handleDownload(
                  `/api/owner-research/export?session_id=${encodeURIComponent(activeSessionId)}`,
                  `research_${activeSessionId}.xlsx`
                )
              }
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-sm font-semibold"
            >
              <Download className="h-4 w-4" />
              Export Research Workbook (.xlsx)
            </button>
          )}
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

      {/* Search Form */}
      <form
        onSubmit={handleStartResearch}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">
              Keyword / Business Category
            </label>
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="e.g. Dental Clinics"
              required
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">
              Countries (comma-separated)
            </label>
            <input
              type="text"
              value={countriesText}
              onChange={(e) => setCountriesText(e.target.value)}
              placeholder="United States, Canada"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">
              Cities (comma-separated)
            </label>
            <input
              type="text"
              value={citiesText}
              onChange={(e) => setCitiesText(e.target.value)}
              placeholder="New York, Chicago, Houston"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">
              Target Quantity
            </label>
            <input
              type="number"
              min={1}
              max={200}
              value={quantity}
              onChange={(e) => setQuantity(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
          <div className="flex items-center gap-4 text-sm">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={useMaps}
                onChange={(e) => setUseMaps(e.target.checked)}
              />
              <MapPin className="h-4 w-4 text-amber-500" />
              <span>Google Maps / Places</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={useWeb}
                onChange={(e) => setUseWeb(e.target.checked)}
              />
              <Globe className="h-4 w-4 text-sky-500" />
              <span>Multi-Provider Web Search</span>
            </label>
          </div>
          <button
            type="submit"
            disabled={running}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-semibold text-sm"
          >
            {running ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            {running ? "Running Live Research..." : "Start Live Research"}
          </button>
        </div>
      </form>

      {/* Export -> Edit -> Import Workflow */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-4">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Upload className="h-4 w-4 text-amber-500" />
          Re-Import Edited Research Workbook (.xlsx / .csv)
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="file"
            accept=".xlsx,.csv"
            onChange={(e) => {
              setImportFile(e.target.files?.[0] || null);
              setImportPreview(null);
            }}
            className="text-sm"
          />
          <button
            type="button"
            disabled={!importFile || importing}
            onClick={() => void handleImport("preview")}
            className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold disabled:opacity-40"
          >
            Preview Changes
          </button>
          {importPreview && (
            <button
              type="button"
              disabled={importing}
              onClick={() => void handleImport("commit")}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold"
            >
              Confirm &amp; Apply ({importPreview.updates_count} updates, {importPreview.inserts_count} new)
            </button>
          )}
        </div>

        {importPreview && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs space-y-2">
            <div className="font-semibold">
              Preview: {importPreview.total_rows} rows | Updates: {importPreview.updates_count} | New:{" "}
              {importPreview.inserts_count} | Errors: {importPreview.errors_count}
            </div>
            {importPreview.row_errors?.length > 0 && (
              <div className="text-rose-400 space-y-1">
                {importPreview.row_errors.map((re: any, idx: number) => (
                  <div key={idx}>
                    Row {re.row}: {re.error}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Results Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">
            Research Results ({results.length})
          </h2>
          {sessions.length > 0 && (
            <select
              value={activeSessionId}
              onChange={(e) => void loadSessions(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-xs"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id} className="bg-slate-900 text-white">
                  {s.keyword} ({s.results_count} results) — {new Date(s.created_at).toLocaleString()}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-3">UID</th>
                <th className="py-2 pr-3">Business Name</th>
                <th className="py-2 pr-3">Phone</th>
                <th className="py-2 pr-3">Email</th>
                <th className="py-2 pr-3">Location</th>
                <th className="py-2 pr-3">Source</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Links</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {results.map((r) => (
                <tr key={r.record_uid}>
                  <td className="py-2 pr-3 font-mono text-[11px]">{r.record_uid}</td>
                  <td className="py-2 pr-3 font-semibold">{r.business_name}</td>
                  <td className="py-2 pr-3">{r.phone || "—"}</td>
                  <td className="py-2 pr-3">{r.email || "—"}</td>
                  <td className="py-2 pr-3">
                    {[r.city, r.country].filter(Boolean).join(", ") || "—"}
                  </td>
                  <td className="py-2 pr-3">{r.source_provider}</td>
                  <td className="py-2 pr-3">
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                      {r.verification_status}
                    </span>
                    {r.is_user_edited && (
                      <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400">
                        Edited
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-3 flex items-center gap-2">
                    {r.website && (
                      <a
                        href={r.website}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sky-400 hover:underline inline-flex items-center gap-0.5"
                      >
                        Web <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {r.maps_url && (
                      <a
                        href={r.maps_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-amber-400 hover:underline inline-flex items-center gap-0.5"
                      >
                        Maps <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </td>
                </tr>
              ))}
              {results.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-slate-500">
                    No research results yet. Start a live research session above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
