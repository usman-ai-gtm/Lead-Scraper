"use client";

import React, { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  MessageCircle, Lock, RefreshCw, AlertCircle, CheckCircle2, Plus, Upload,
  Download, Search, Building2, Mail, Globe, MapPin, Users, Terminal, ExternalLink, Eye, Trash2, X
} from "lucide-react";
import {
  AddContactModal,
  ImportContactsModal,
  ContactDetailsDrawer,
} from "@/components/whatsapp-contacts/WaContactsModals";

function fmtDate(raw?: string | null) {
  if (!raw) return "Never";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString("en-GB", { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function sourceBadge(src: string) {
  const s = String(src || "").toUpperCase();
  if (s.includes("MAPS") || s === "BUSINESS_ENRICHMENT") return "bg-rose-500/15 text-rose-300 border-rose-500/30";
  if (s === "LINKEDIN") return "bg-sky-500/15 text-sky-300 border-sky-500/30";
  if (s === "MANUAL") return "bg-purple-500/15 text-purple-300 border-purple-500/30";
  if (s === "FILE_IMPORT") return "bg-amber-500/15 text-amber-300 border-amber-500/30";
  return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
}

export default function WhatsAppContactsStudioPage() {
  const { user, loading: authLoading } = useAuth();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncProgressMsg, setSyncProgressMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const [stats, setStats] = useState<any>({});
  const [watermarks, setWatermarks] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total_matching: 0, total_pages: 1 });
  const [facets, setFacets] = useState<{ countries: string[]; categories: string[]; sources: string[] }>({
    countries: [],
    categories: [],
    sources: [],
  });
  const [syncLogs, setSyncLogs] = useState<any[]>([]);

  // Filters
  const [search, setSearch] = useState("");
  const [country, setCountry] = useState("");
  const [category, setCategory] = useState("");
  const [source, setSource] = useState("");
  const [quick, setQuick] = useState("");
  const [page, setPage] = useState(1);

  // Selection & Modals
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [contactDetail, setContactDetail] = useState<{ contact: any; business_relations: any[] } | null>(null);
  const [exporting, setExporting] = useState(false);

  const hasLoadedRef = useRef(false);
  const inFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  const queryRef = useRef<Record<string, string>>({});

  const isTrueMasterOwner =
    user?.role === "SUPER_ADMIN" ||
    (user as any)?.account_type === "MASTER_OWNER" ||
    String((user as any)?.plan || "").toUpperCase() === "OWNER_LIFETIME";

  const getToken = () => (typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "");
  const authHeaders = (json = true): Record<string, string> => ({
    ...(json ? { "Content-Type": "application/json" } : {}),
    Authorization: `Bearer ${getToken()}`,
  });

  const buildQs = (overrides?: Record<string, string>, autoSync = false) => {
    const cur = {
      search,
      country,
      category,
      source,
      quick,
      page: String(page),
      limit: "50",
      ...queryRef.current,
      ...(overrides || {}),
    };
    queryRef.current = cur;
    const sp = new URLSearchParams();
    Object.entries(cur).forEach(([k, v]) => {
      if (v && String(v).trim() !== "") sp.set(k, String(v));
    });
    if (autoSync) sp.set("auto_sync", "1");
    return sp.toString();
  };

  const loadContacts = async (opts?: { overrides?: Record<string, string>; silent?: boolean; autoSync?: boolean }) => {
    const silent = opts?.silent ?? false;
    if (inFlightRef.current && silent) return;
    inFlightRef.current = true;
    if (!silent && !hasLoadedRef.current) setLoading(true);
    else if (!silent) setRefreshing(true);

    try {
      const qs = buildQs(opts?.overrides, Boolean(opts?.autoSync));
      const res = await fetch(`/api/admin/whatsapp-contacts?${qs}`, {
        headers: authHeaders(false),
        cache: "no-store",
      });
      if (!isMountedRef.current) return;
      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.detail || `Failed to load contacts (HTTP ${res.status})`);
        return;
      }
      setErrorMsg("");
      setForbidden(false);
      setStats(data.stats || {});
      setWatermarks(Array.isArray(data.source_watermarks) ? data.source_watermarks : []);
      setContacts(Array.isArray(data.contacts) ? data.contacts : []);
      if (data.pagination) setPagination(data.pagination);
      if (data.facets) setFacets(data.facets);
      setSyncLogs(Array.isArray(data.sync_logs) ? data.sync_logs : []);
      if (data.auto_sync_result?.newContacts > 0) {
        setSuccessMsg(`Auto-synchronized ${data.auto_sync_result.newContacts} new GTM contact(s) from lead sources.`);
      }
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
    return () => { isMountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (authLoading) return;
    const hasAccess = isTrueMasterOwner || Boolean((user as any)?.features?.whatsapp_contacts_management);
    if (!user || !hasAccess) {
      setForbidden(true);
      setLoading(false);
      return;
    }
    setForbidden(false);
    if (!hasLoadedRef.current) {
      hasLoadedRef.current = true;
      void loadContacts({ autoSync: true, silent: false });
    }
  }, [authLoading, user?.id, isTrueMasterOwner]);

  const handleFullSync = async () => {
    setSyncingAll(true);
    setErrorMsg("");
    setSuccessMsg("");
    let totalNew = 0;
    let totalProcessed = 0;
    let loops = 0;
    try {
      while (loops < 30) {
        loops++;
        setSyncProgressMsg(`Synchronizing lead sources chunk #${loops}... (${totalProcessed} records processed)`);
        const res = await fetch("/api/admin/whatsapp-contacts/sync", {
          method: "POST",
          headers: authHeaders(true),
          body: JSON.stringify({ mode: "FULL_CHUNK", chunk_limit: 1200 }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setErrorMsg(data.detail || "Synchronization failed");
          break;
        }
        totalNew += Number(data.newContacts || 0);
        totalProcessed += Number(data.totalProcessed || 0);
        if (!data.hasMore) break;
      }
      setSuccessMsg(`Synchronization complete: ${totalProcessed} record(s) scanned, ${totalNew} new unique GTM contact(s) added.`);
      await loadContacts({ silent: false });
    } catch (e: any) {
      setErrorMsg(e?.message || "Sync interrupted");
    } finally {
      setSyncingAll(false);
      setSyncProgressMsg("");
    }
  };

  const handleExport = async (format: "google_contacts_csv" | "csv" | "xlsx" | "pdf", scope: "all" | "filtered" | "selected") => {
    if (scope === "selected" && selectedIds.length === 0) {
      setErrorMsg("Select one or more contacts first to export Selected Contacts.");
      return;
    }
    setExporting(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/admin/whatsapp-contacts/export", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          format,
          scope,
          contact_ids: scope === "selected" ? selectedIds : [],
          filters: { search, country, category, source, quick },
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
      a.download = fnMatch?.[1] || `google_contacts_${scope}.${format === "xlsx" ? "xlsx" : format === "pdf" ? "pdf" : "csv"}`;
      a.click();
      URL.revokeObjectURL(url);
      setSuccessMsg(`Downloaded ${format.replace(/_/g, " ").toUpperCase()} (${scope}).`);
    } catch (e: any) {
      setErrorMsg(e?.message || "Export failed");
    } finally {
      setExporting(false);
    }
  };

  const openContactDetails = async (contactId: number) => {
    setErrorMsg("");
    try {
      const res = await fetch("/api/admin/whatsapp-contacts", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({ action: "get_details", contact_id: contactId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErrorMsg(data.detail || "Failed to load contact details"); return; }
      setContactDetail(data);
    } catch (e: any) {
      setErrorMsg(e?.message || "Failed to fetch details");
    }
  };

  const applyFilter = (overrides: Record<string, string>) => {
    setPage(1);
    void loadContacts({ overrides: { ...overrides, page: "1" }, silent: false });
  };

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[60vh] text-slate-300 gap-3">
        <RefreshCw className="h-5 w-5 animate-spin text-emerald-400" />
        <span>Loading WhatsApp Contacts Management Studio...</span>
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="max-w-xl mx-auto mt-16 rounded-2xl border border-rose-500/30 bg-rose-950/20 p-8 text-center space-y-3">
        <Lock className="h-10 w-10 text-rose-400 mx-auto" />
        <h1 className="text-xl font-bold text-white">Restricted Master Owner Studio</h1>
        <p className="text-sm text-slate-300">Google Contacts Management Studio is exclusively restricted to the verified Master Owner.</p>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 max-w-[1600px] mx-auto space-y-5 text-slate-100">
      {/* Top Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-emerald-300 font-semibold mb-1">
            <Lock className="h-3.5 w-3.5" /> Master Owner Exclusive • Central GTM Contact Directory
          </div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
            <span className="h-9 w-9 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center">
              <MessageCircle className="h-5 w-5 text-emerald-400" />
            </span>
            Google Contacts Management Studio
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Imports, deduplicates, and organizes Google Contacts CSV/XLSX exports alongside synchronized phone records into stable sequential GTM IDs with multi-business linking. Does not claim WhatsApp registration verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleFullSync()}
            disabled={syncingAll}
            className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white flex items-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingAll ? "animate-spin" : ""}`} />
            {syncingAll
              ? "Syncing Sources..."
              : `Sync Leads Now${stats.pending_unsynced_estimate > 0 ? ` (${stats.pending_unsynced_estimate} new)` : ""}`}
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" /> Add Contact
          </button>
          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-xs font-bold text-white flex items-center gap-1.5"
          >
            <Upload className="h-3.5 w-3.5" /> Upload CSV / XLSX
          </button>
          <button
            type="button"
            onClick={() => setShowLogs((v) => !v)}
            className="px-3 py-2 rounded-xl border border-white/10 bg-slate-900 hover:bg-white/5 text-xs font-semibold flex items-center gap-1.5"
          >
            <Terminal className="h-3.5 w-3.5 text-blue-400" /> Sync Logs
          </button>
          <button
            type="button"
            onClick={() => void loadContacts({ silent: false })}
            disabled={refreshing}
            className="px-3 py-2 rounded-xl border border-white/10 bg-slate-900 hover:bg-white/5 text-xs font-semibold flex items-center gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Sync Progress / Honest Google Contacts Notice */}
      {syncProgressMsg && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-3 text-xs text-blue-200 flex items-center gap-2">
          <RefreshCw className="h-4 w-4 animate-spin shrink-0" />
          <span>{syncProgressMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2"><AlertCircle className="h-4 w-4 shrink-0" /> <span>{errorMsg}</span></div>
          <button type="button" onClick={() => void loadContacts({ silent: false })} className="px-3 py-1 rounded-lg bg-rose-500/20 border border-rose-400/30 font-bold">Retry</button>
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 shrink-0" /> <span>{successMsg}</span></div>
          <button type="button" onClick={() => setSuccessMsg("")}><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {/* Dashboard Statistics (All 9 Required Metrics) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-2.5">
        {[
          ["Total Unique Phone Contacts", stats.total_unique_contacts ?? 0, "text-white"],
          ["Google Maps Contacts", stats.total_google_maps_contacts ?? 0, "text-rose-300"],
          ["LinkedIn Contacts", stats.total_linkedin_contacts ?? 0, "text-sky-300"],
          ["Manually Added", stats.total_manual_contacts ?? 0, "text-purple-300"],
          ["Contacts With Email", stats.contacts_with_email ?? 0, "text-emerald-300"],
          ["Contacts With Website", stats.contacts_with_website ?? 0, "text-blue-300"],
          ["Duplicate Associations", stats.duplicate_associations ?? 0, "text-amber-300"],
          ["Invalid Numbers", stats.invalid_numbers ?? 0, "text-orange-300"],
          ["Last Sync Time", stats.last_sync_at ? fmtDate(stats.last_sync_at) : "Pending Sync", "text-slate-200 text-xs"],
        ].map(([label, val, cls]) => (
          <div key={String(label)} className="rounded-xl border border-white/10 bg-slate-900/70 p-3">
            <div className="text-[11px] text-slate-400 leading-tight">{label}</div>
            <div className={`font-bold mt-1 ${String(cls).includes("text-xs") ? cls : `text-xl ${cls}`}`}>{val}</div>
          </div>
        ))}
      </div>

      {/* Google Contacts Export & Multi-Format Export Bar */}
      <div className="rounded-2xl border border-emerald-500/25 bg-slate-900/70 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 max-w-2xl">
          <div className="text-sm font-bold text-emerald-300 flex items-center gap-2">
            <Download className="h-4 w-4" /> Google Contacts CSV & Spreadsheet Export
          </div>
          <p className="text-[11px] text-slate-400">
            Formats names as <code>GTM 01 Business Name</code> with E.164 country codes ready for Google Contacts import and organized contact directories.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            onClick={() => void handleExport("google_contacts_csv", quick || search || country || category || source ? "filtered" : "all")}
            disabled={exporting}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1.5"
          >
            <Download className="h-3.5 w-3.5" /> Export Google Contacts CSV
          </button>
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => void handleExport("google_contacts_csv", "selected")}
              disabled={exporting}
              className="px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 font-bold"
            >
              Google CSV Selected ({selectedIds.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleExport("csv", "all")}
            disabled={exporting}
            className="px-3 py-2 rounded-xl border border-white/10 bg-slate-950 hover:bg-white/5 font-semibold"
          >
            CSV (All)
          </button>
          <button
            type="button"
            onClick={() => void handleExport("xlsx", quick || search || country || category || source ? "filtered" : "all")}
            disabled={exporting}
            className="px-3 py-2 rounded-xl border border-white/10 bg-slate-950 hover:bg-white/5 font-semibold"
          >
            Excel XLSX ({quick || search || country || category || source ? "Filtered" : "All"})
          </button>
          <button
            type="button"
            onClick={() => void handleExport("pdf", quick || search || country || category || source ? "filtered" : "all")}
            disabled={exporting}
            className="px-3 py-2 rounded-xl border border-white/10 bg-slate-950 hover:bg-white/5 font-semibold"
          >
            PDF Report
          </button>
        </div>
      </div>

      {showLogs && (
        <div className="rounded-2xl border border-white/10 bg-slate-950/85 p-4 space-y-2 text-xs">
          <div className="font-bold text-slate-200">Source Watermarks & Synchronization Logs</div>
          <div className="flex flex-wrap gap-2 pb-2">
            {watermarks.map((w) => (
              <span key={w.source_key} className="px-2.5 py-1 rounded-lg border border-white/10 bg-slate-900 text-[11px]">
                <strong>{w.source_key}</strong>: synced={w.records_synced_total} ({w.last_status}) {w.last_error ? `• ${w.last_error}` : ""}
              </span>
            ))}
          </div>
          <div className="max-h-48 overflow-y-auto divide-y divide-white/5">
            {syncLogs.map((l) => (
              <div key={l.id} className="py-1.5 flex justify-between gap-2 text-[11px]">
                <span className="text-slate-300"><code className="text-blue-300 mr-2">[{l.event_type}]</code>{l.message}</span>
                <span className="text-slate-500 shrink-0">{fmtDate(l.created_at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search & Filters */}
      <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 space-y-3">
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          {[
            ["", "All Contacts"],
            ["google_maps", "Google Maps"],
            ["linkedin", "LinkedIn"],
            ["manual", "Manually Added"],
            ["with_email", "With Email"],
            ["with_website", "With Website"],
            ["missing_info", "Missing Info"],
            ["duplicates", "Shared Multi-Business"],
            ["invalid", "Invalid Numbers"],
          ].map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => { setQuick(k); applyFilter({ quick: k }); }}
              className={`px-3 py-1 rounded-lg border font-semibold ${
                quick === k ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-200" : "bg-slate-950/60 border-white/10 text-slate-300 hover:bg-white/5"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
          <div className="lg:col-span-2 relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); applyFilter({ search: e.target.value }); }}
              placeholder="Search GTM 01, Business Name, Phone, Email..."
              className="w-full rounded-xl bg-slate-950 border border-white/10 pl-8 pr-3 py-2 text-xs"
            />
          </div>
          <select value={country} onChange={(e) => { setCountry(e.target.value); applyFilter({ country: e.target.value }); }} className="rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-xs">
            <option value="">All Countries</option>
            {facets.countries.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={category} onChange={(e) => { setCategory(e.target.value); applyFilter({ category: e.target.value }); }} className="rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-xs">
            <option value="">All Categories</option>
            {facets.categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={source} onChange={(e) => { setSource(e.target.value); applyFilter({ source: e.target.value }); }} className="rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-xs">
            <option value="">All Lead Sources</option>
            {facets.sources.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>

        {/* Table */}
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950 text-slate-400 border-b border-white/10">
              <tr>
                <th className="p-2.5 w-8">
                  <input
                    type="checkbox"
                    checked={contacts.length > 0 && selectedIds.length === contacts.length}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedIds(contacts.map((c) => Number(c.id)));
                      else setSelectedIds([]);
                    }}
                  />
                </th>
                <th className="p-2.5">GTM ID & Business Name</th>
                <th className="p-2.5">Phone (E.164)</th>
                <th className="p-2.5">Country & Category</th>
                <th className="p-2.5">Email & Website</th>
                <th className="p-2.5">Sources & Shared</th>
                <th className="p-2.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 bg-slate-950/40">
              {contacts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-400">
                    No contacts synced yet matching these filters. Click <strong>Sync Leads Now</strong> to synchronize existing Google Maps, Enrichment, LinkedIn, and Lead Generation phone numbers automatically.
                  </td>
                </tr>
              ) : (
                contacts.map((c) => (
                  <tr key={c.id} className="hover:bg-white/5 align-top">
                    <td className="p-2.5">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(Number(c.id))}
                        onChange={(e) => {
                          const id = Number(c.id);
                          if (e.target.checked) setSelectedIds((p) => [...p, id]);
                          else setSelectedIds((p) => p.filter((x) => x !== id));
                        }}
                      />
                    </td>
                    <td className="p-2.5 space-y-0.5 max-w-[260px]">
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-bold text-[11px] shrink-0">
                          {c.gtm_id}
                        </span>
                        <button
                          type="button"
                          onClick={() => void openContactDetails(Number(c.id))}
                          className="font-semibold text-white hover:text-emerald-300 text-left truncate"
                        >
                          {c.business_name || "(Unnamed Business)"}
                        </button>
                      </div>
                      {c.address && <div className="text-[11px] text-slate-400 truncate">{c.address}</div>}
                    </td>
                    <td className="p-2.5 font-mono text-[11px] space-y-0.5">
                      <div className={c.is_valid_phone ? "text-emerald-300 font-bold" : "text-orange-300"}>
                        {c.normalized_phone || c.raw_phone}
                      </div>
                      {!c.is_valid_phone && <div className="text-[10px] text-orange-300/80">{c.phone_validation_error || "Invalid"}</div>}
                      {c.is_valid_phone && c.normalized_phone && (
                        <a
                          href={`https://wa.me/${String(c.normalized_phone).replace(/\D/g, "")}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[10px] text-emerald-400 hover:underline inline-flex items-center gap-1"
                        >
                          wa.me Chat <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                    </td>
                    <td className="p-2.5 text-[11px] space-y-0.5">
                      <div className="text-slate-200">{[c.city, c.country_name || c.country_iso].filter(Boolean).join(", ") || "-"}</div>
                      <div className="text-slate-400">{c.category || "-"}</div>
                    </td>
                    <td className="p-2.5 text-[11px] space-y-0.5 max-w-[220px]">
                      {c.email && <div className="text-slate-200 truncate">{c.email}</div>}
                      {c.website && (
                        <a href={/^https?:\/\//i.test(c.website) ? c.website : `https://${c.website}`} target="_blank" rel="noopener noreferrer" className="text-blue-300 hover:underline block truncate">
                          {c.website}
                        </a>
                      )}
                      {!c.email && !c.website && <span className="text-slate-500">-</span>}
                    </td>
                    <td className="p-2.5 space-y-1">
                      <span className={`inline-block text-[10px] px-2 py-0.5 rounded border font-semibold ${sourceBadge(c.primary_source)}`}>
                        {c.primary_source}
                      </span>
                      {Number(c.business_count || 1) > 1 && (
                        <button
                          type="button"
                          onClick={() => void openContactDetails(Number(c.id))}
                          className="block text-[10px] px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 font-semibold"
                        >
                          {c.business_count} Businesses Linked
                        </button>
                      )}
                    </td>
                    <td className="p-2.5">
                      <button
                        type="button"
                        onClick={() => void openContactDetails(Number(c.id))}
                        className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] inline-flex items-center gap-1"
                      >
                        <Eye className="h-3 w-3" /> Details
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
          <span>Page {pagination.page} of {pagination.total_pages} ({pagination.total_matching} contact(s))</span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => {
                const p = Math.max(1, pagination.page - 1);
                setPage(p);
                void loadContacts({ overrides: { page: String(p) }, silent: false });
              }}
              className="px-3 py-1 rounded-lg border border-white/10 bg-slate-950 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.total_pages}
              onClick={() => {
                const p = Math.min(pagination.total_pages, pagination.page + 1);
                setPage(p);
                void loadContacts({ overrides: { page: String(p) }, silent: false });
              }}
              className="px-3 py-1 rounded-lg border border-white/10 bg-slate-950 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      <AddContactModal
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        authHeaders={authHeaders}
        onSaved={async (m) => { setSuccessMsg(m); await loadContacts({ silent: false }); }}
        onError={(m) => setErrorMsg(m)}
      />

      <ImportContactsModal
        open={showImportModal}
        onClose={() => setShowImportModal(false)}
        authHeaders={authHeaders}
        onImported={async (m) => { setSuccessMsg(m); await loadContacts({ silent: false }); }}
        onError={(m) => setErrorMsg(m)}
      />

      <ContactDetailsDrawer
        contactDetail={contactDetail}
        onClose={() => setContactDetail(null)}
        authHeaders={authHeaders}
        onUpdated={async (updated) => {
          setSuccessMsg(`Updated ${updated?.gtm_display_name || "contact"}.`);
          await openContactDetails(Number(updated.id));
          await loadContacts({ silent: true });
        }}
        onError={(m) => setErrorMsg(m)}
      />
    </div>
  );
}
