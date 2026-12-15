"use client";

import React, { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  Globe, Lock, Play, Pause, Square, Download, FileSpreadsheet, FileText,
  RefreshCw, Search, ExternalLink, Eye, Trash2, AlertCircle, CheckCircle2, Mail, Phone, X
} from "lucide-react";

const PLATFORMS = [
  { key: "ALL", label: "All Supported Sources" },
  { key: "GOOGLE_SEARCH", label: "Google Search" },
  { key: "YOUTUBE", label: "YouTube" },
  { key: "TIKTOK", label: "TikTok" },
  { key: "INSTAGRAM", label: "Instagram" },
  { key: "FACEBOOK", label: "Facebook" },
  { key: "REDDIT", label: "Reddit" },
  { key: "DIRECTORIES", label: "Public Directories" },
];

export default function AllOtherResourcesPage() {
  const { user, loading: authLoading } = useAuth();
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const [stats, setStats] = useState<any>({});
  const [jobs, setJobs] = useState<any[]>([]);
  const [results, setResults] = useState<any[]>([]);
  const [pagination, setPagination] = useState({ page: 1, total_matching: 0, total_pages: 1 });
  const [previewItem, setPreviewItem] = useState<any | null>(null);

  // Form
  const [keyword, setKeyword] = useState("");
  const [businessCategory, setBusinessCategory] = useState("");
  const [industry, setIndustry] = useState("");
  const [country, setCountry] = useState("United States");
  const [city, setCity] = useState("");
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(["ALL"]);
  const [resultsLimit, setResultsLimit] = useState(20);
  const [customQuery, setCustomQuery] = useState("");

  // Filters
  const [search, setSearch] = useState("");
  const [sourcePlatformFilter, setSourcePlatformFilter] = useState("ALL");
  const [hasEmailOnly, setHasEmailOnly] = useState(false);
  const [hasPhoneOnly, setHasPhoneOnly] = useState(false);
  const [page, setPage] = useState(1);

  const abortRef = useRef({ stopped: false });

  const authHeaders = () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  };

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: "40",
        search,
        source_platform: sourcePlatformFilter,
        has_email: String(hasEmailOnly),
        has_phone: String(hasPhoneOnly),
      });
      const res = await fetch(`/api/admin/other-resources?${qs.toString()}`, { headers: authHeaders(), cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || "Failed to load All Other Resources.");
        return;
      }
      setForbidden(false);
      setStats(data.stats || {});
      setJobs(Array.isArray(data.jobs) ? data.jobs : []);
      setResults(Array.isArray(data.results) ? data.results : []);
      if (data.pagination) setPagination(data.pagination);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (!authLoading && user?.id) {
      void loadData(false);
    }
  }, [authLoading, user?.id, page, sourcePlatformFilter, hasEmailOnly, hasPhoneOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  const driveSteps = async (jobId: string) => {
    setRunning(true);
    abortRef.current.stopped = false;
    try {
      let rounds = 0;
      while (!abortRef.current.stopped && rounds < 30) {
        rounds++;
        const res = await fetch("/api/admin/other-resources", {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ action: "process_step", job_id: jobId }),
        });
        const d = await res.json().catch(() => ({}));
        await loadData(true);
        if (!res.ok || !d.has_more_steps) {
          if (d?.job?.status === "COMPLETED") {
            setSuccessMsg(`Research completed: ${d.job.results_saved || 0} unique result(s) saved.`);
          } else if (d?.job?.last_error) {
            setErrorMsg(d.job.last_error);
          }
          break;
        }
        await new Promise((r) => setTimeout(r, 350));
      }
    } finally {
      setRunning(false);
    }
  };

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");
    setRunning(true);
    try {
      const res = await fetch("/api/admin/other-resources", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "create_and_start",
          keyword,
          business_category: businessCategory,
          industry,
          country,
          city,
          platforms: selectedPlatforms,
          results_limit: resultsLimit,
          custom_query: customQuery,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(d.detail || "Search failed");
        setRunning(false);
        return;
      }
      await loadData(true);
      if (d.has_more_steps && d.job?.id) {
        void driveSteps(d.job.id);
      } else {
        setRunning(false);
        if (d.step_message) setSuccessMsg(d.step_message);
      }
    } catch (e: any) {
      setErrorMsg(e?.message || "Failed to start research");
      setRunning(false);
    }
  };

  const handleJobControl = async (jobId: string, action: "pause" | "resume" | "stop") => {
    if (action !== "resume") abortRef.current.stopped = true;
    const res = await fetch("/api/admin/other-resources", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ action, job_id: jobId }),
    });
    if (res.ok) {
      await loadData(true);
      if (action === "resume") void driveSteps(jobId);
    }
  };

  const handleExport = async (fmt: "csv" | "xlsx" | "pdf") => {
    const res = await fetch("/api/admin/other-resources/export", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        format: fmt,
        source_platform: sourcePlatformFilter,
        has_email: hasEmailOnly,
        has_phone: hasPhoneOnly,
      }),
    });
    if (!res.ok) {
      setErrorMsg("Export failed.");
      return;
    }
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `other_resources_${new Date().toISOString().slice(0, 10)}.${fmt}`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (loading) {
    return (
      <div className="p-8 text-slate-300 flex items-center gap-2">
        <RefreshCw className="h-5 w-5 animate-spin text-blue-400" /> Loading All Other Resources Studio...
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="p-8 max-w-xl mx-auto text-center space-y-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 mt-10">
        <Lock className="h-10 w-10 text-rose-400 mx-auto" />
        <h1 className="text-xl font-bold text-white">Master Owner Access Required</h1>
        <p className="text-xs text-slate-300">All Other Resources Research Studio is strictly restricted to authorized Master Owner access.</p>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 max-w-[1550px] mx-auto space-y-6 text-slate-100">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-indigo-300 font-semibold mb-1">
            <Lock className="h-3.5 w-3.5" /> Master Owner Only • Multi-Platform Public Web Discovery
          </div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
            <Globe className="h-7 w-7 text-blue-400" /> All Other Resources Research Studio
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Discover public business profiles across Google Search, YouTube, TikTok, Instagram, Facebook, Reddit, and public directories using authorized search indexing. Missing phone or email fields are marked Missing rather than guessed.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          <button type="button" onClick={() => void handleExport("csv")} className="px-3 py-2 rounded-xl border border-white/10 bg-slate-900 hover:bg-white/5 font-semibold inline-flex items-center gap-1.5">
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
          <button type="button" onClick={() => void handleExport("xlsx")} className="px-3 py-2 rounded-xl border border-white/10 bg-slate-900 hover:bg-white/5 font-semibold inline-flex items-center gap-1.5">
            <FileSpreadsheet className="h-3.5 w-3.5" /> XLSX
          </button>
          <button type="button" onClick={() => void handleExport("pdf")} className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold inline-flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5" /> PDF
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          ["Discovered Profiles", stats.total_results ?? 0, "text-white"],
          ["Public Emails Found", stats.with_email ?? 0, "text-emerald-300"],
          ["Public Phones Found", stats.with_phone ?? 0, "text-blue-300"],
          ["Social Profiles", stats.with_social ?? 0, "text-purple-300"],
          ["Platforms Covered", stats.platforms_count ?? 0, "text-amber-300"],
        ].map(([lbl, val, cls]) => (
          <div key={String(lbl)} className="rounded-xl border border-white/10 bg-slate-900/70 p-3.5">
            <div className="text-[11px] text-slate-400">{lbl}</div>
            <div className={`text-xl font-bold mt-0.5 ${cls}`}>{val}</div>
          </div>
        ))}
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" /> <span>{errorMsg}</span>
        </div>
      )}
      {successMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> <span>{successMsg}</span>
        </div>
      )}

      {/* Search Form & Job History */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form onSubmit={handleStart} className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
          <h2 className="text-sm font-bold text-white">New Multi-Source Public Research Job</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Keyword *</label>
              <input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="e.g. SaaS studio, dental agency" className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-white" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Business Category</label>
              <input value={businessCategory} onChange={(e) => setBusinessCategory(e.target.value)} placeholder="e.g. B2B Software" className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-white" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Industry</label>
              <input value={industry} onChange={(e) => setIndustry(e.target.value)} placeholder="e.g. Healthcare Tech" className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-white" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Country</label>
                <input value={country} onChange={(e) => setCountry(e.target.value)} placeholder="United States / Pakistan" className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-white" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">City</label>
                <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Lahore / London" className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-white" />
              </div>
            </div>
          </div>

          <div className="space-y-1.5 text-xs">
            <label className="block text-[11px] text-slate-400">Select Public Sources</label>
            <div className="flex flex-wrap gap-1.5">
              {PLATFORMS.map((p) => {
                const active = selectedPlatforms.includes(p.key);
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => {
                      if (p.key === "ALL") {
                        setSelectedPlatforms(["ALL"]);
                      } else {
                        setSelectedPlatforms((prev) => {
                          const withoutAll = prev.filter((x) => x !== "ALL");
                          const next = withoutAll.includes(p.key) ? withoutAll.filter((x) => x !== p.key) : [...withoutAll, p.key];
                          return next.length === 0 ? ["ALL"] : next;
                        });
                      }
                    }}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${active ? "bg-blue-600/25 border-blue-500 text-blue-200" : "bg-black/40 border-white/10 text-slate-400 hover:text-white"}`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-slate-400 mb-1">Custom Search Query (Optional)</label>
              <input value={customQuery} onChange={(e) => setCustomQuery(e.target.value)} placeholder="Optional exact search operator query..." className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-white" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Target Results (5–50)</label>
              <input type="number" min={5} max={50} value={resultsLimit} onChange={(e) => setResultsLimit(Number(e.target.value) || 20)} className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-white font-mono" />
            </div>
          </div>

          <button type="submit" disabled={running} className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50">
            <Play className="h-3.5 w-3.5" /> {running ? "Searching Supported Public Sources..." : "Start Multi-Source Research"}
          </button>
        </form>

        {/* Job History */}
        <div className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
          <h2 className="text-sm font-bold text-white">Search History ({jobs.length})</h2>
          <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
            {jobs.map((j) => (
              <div key={j.id} className="rounded-xl bg-black/40 border border-white/10 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white truncate">{j.name}</span>
                  <span className="px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 text-[10px] font-bold">{j.status}</span>
                </div>
                <div className="text-[11px] text-slate-400">
                  Saved: <strong className="text-white">{j.results_saved || 0}</strong> • Duplicates: {j.duplicates_merged || 0} • Queries: {j.queries_completed}/{j.queries_total}
                </div>
                <div className="flex gap-1.5 pt-1">
                  {j.status === "RUNNING" && (
                    <button type="button" onClick={() => void handleJobControl(j.id, "pause")} className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[10px]">
                      <Pause className="h-2.5 w-2.5 inline mr-1" />Pause
                    </button>
                  )}
                  {j.status === "PAUSED" && (
                    <button type="button" onClick={() => void handleJobControl(j.id, "resume")} className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200 text-[10px]">
                      <Play className="h-2.5 w-2.5 inline mr-1" />Resume
                    </button>
                  )}
                  {(j.status === "RUNNING" || j.status === "PAUSED") && (
                    <button type="button" onClick={() => void handleJobControl(j.id, "stop")} className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px]">
                      <Square className="h-2.5 w-2.5 inline mr-1" />Stop
                    </button>
                  )}
                </div>
              </div>
            ))}
            {jobs.length === 0 && <div className="text-slate-500 text-xs py-6 text-center">No research jobs yet.</div>}
          </div>
        </div>
      </div>

      {/* Filters & Results */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 top-2.5" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void loadData(false)} placeholder="Search name, email, phone..." className="pl-8 pr-3 py-1.5 rounded-xl bg-black/40 border border-white/10 text-white" />
            </div>
            <select value={sourcePlatformFilter} onChange={(e) => { setSourcePlatformFilter(e.target.value); setPage(1); }} className="rounded-xl bg-black/40 border border-white/10 px-2.5 py-1.5 text-white">
              <option value="ALL">All Platforms</option>
              {["Google Search", "YouTube", "TikTok", "Instagram", "Facebook", "Reddit", "Public Directories"].map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
            <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
              <input type="checkbox" checked={hasEmailOnly} onChange={(e) => { setHasEmailOnly(e.target.checked); setPage(1); }} /> Has Email
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
              <input type="checkbox" checked={hasPhoneOnly} onChange={(e) => { setHasPhoneOnly(e.target.checked); setPage(1); }} /> Has Phone
            </label>
            <button type="button" onClick={() => void loadData(false)} className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 font-semibold">Apply</button>
          </div>
          <span className="text-xs text-slate-400">{pagination.total_matching} matching results</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 text-slate-400 uppercase text-[11px]">
              <tr>
                <th className="py-2.5 px-3">Business / Organization</th>
                <th className="py-2.5 px-3">Platform</th>
                <th className="py-2.5 px-3">Public Contact</th>
                <th className="py-2.5 px-3">Website / Social</th>
                <th className="py-2.5 px-3">Location</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {results.length === 0 ? (
                <tr><td colSpan={6} className="py-10 text-center text-slate-500">No results collected yet.</td></tr>
              ) : (
                results.map((r) => (
                  <tr key={r.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-white">{r.business_name}</div>
                      <div className="text-[11px] text-slate-400 line-clamp-1">{r.description || r.keyword}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[10px] font-bold">
                        {r.source_platform}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 space-y-0.5">
                      <div className="flex items-center gap-1">
                        <Mail className="h-3 w-3 text-slate-400" />
                        <span className={r.public_email ? "text-emerald-300 font-mono" : "text-slate-500"}>{r.public_email || "Missing"}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Phone className="h-3 w-3 text-slate-400" />
                        <span className={r.public_phone ? "text-blue-300 font-mono" : "text-slate-500"}>{r.normalized_phone || r.public_phone || "Missing"}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-[11px] space-y-0.5">
                      {r.website && <a href={r.website} target="_blank" rel="noreferrer" className="text-blue-400 hover:underline block truncate max-w-[180px]">{r.website}</a>}
                      {r.social_profile_url && <a href={r.social_profile_url} target="_blank" rel="noreferrer" className="text-purple-400 hover:underline block truncate max-w-[180px]">Social Profile</a>}
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">{r.location_text || "-"}</td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="flex justify-end gap-1.5">
                        <button type="button" onClick={() => setPreviewItem(r)} className="p-1 text-slate-400 hover:text-white" title="Inspect Details"><Eye className="h-3.5 w-3.5" /></button>
                        <a href={r.source_url} target="_blank" rel="noreferrer" className="p-1 text-slate-400 hover:text-blue-400" title="Open Source URL"><ExternalLink className="h-3.5 w-3.5" /></a>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch("/api/admin/other-resources", {
                              method: "POST",
                              headers: authHeaders(),
                              body: JSON.stringify({ action: "delete_result", result_id: r.id }),
                            });
                            await loadData(true);
                          }}
                          className="p-1 text-slate-500 hover:text-rose-400"
                          title="Delete"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {previewItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-slate-900 p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-white text-sm">{previewItem.business_name}</h3>
              <button type="button" onClick={() => setPreviewItem(null)}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            <div className="space-y-1.5 text-slate-300">
              <div><strong>Platform:</strong> {previewItem.source_platform}</div>
              <div><strong>Public Email:</strong> {previewItem.public_email || "Missing"}</div>
              <div><strong>Public Phone:</strong> {previewItem.normalized_phone || previewItem.public_phone || "Missing"}</div>
              <div><strong>Website:</strong> {previewItem.website || "Not found"}</div>
              <div><strong>Social URL:</strong> {previewItem.social_profile_url || "None"}</div>
              <div><strong>Location:</strong> {previewItem.location_text || "-"}</div>
              <div><strong>Source URL:</strong> <a href={previewItem.source_url} target="_blank" rel="noreferrer" className="text-blue-400 underline break-all">{previewItem.source_url}</a></div>
              <div><strong>Description:</strong> {previewItem.description || "-"}</div>
              <div><strong>Discovered At:</strong> {previewItem.discovered_at ? new Date(previewItem.discovered_at).toLocaleString() : "-"}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
