"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { Lead } from "@/lib/types";
import { ALL_193_COUNTRIES } from "@/lib/countries";
import { getCitiesForCountry } from "@/lib/cities";
import {
  Search, Database, Download, RefreshCw,
  Building2, Globe, Mail, Phone, CheckCircle2,
  ExternalLink, ArrowRight, ShieldCheck, Layers, Sparkles, Lock, MessageCircle,
  History, Activity, Cpu, MapPin, Send, Gauge
} from "lucide-react";

const STANDARD_INDUSTRIES = [
  "Technology & SaaS",
  "Real Estate Agencies",
  "Construction & Engineering",
  "Healthcare & Medical Clinics",
  "Hospitality & Tourism",
  "Professional Services & Consulting",
  "Legal Services & Law Firms",
  "Financial & Wealth Management",
  "Logistics & Freight Supply",
  "E-Commerce & Retail",
  "Marketing & Advertising Agencies",
  "Automotive & Transport",
  "Manufacturing & Industrial",
  "Mobile Accessories & Electronics",
  "Restaurants & Food Services",
  "OTHER"
];

export default function DashboardPage() {
  const router = useRouter();
  const { user, isLocked } = useAuth();

  const [leads, setLeads] = useState<Lead[]>([]);
  const [totalLeads, setTotalLeads] = useState(0);
  const [metrics, setMetrics] = useState<any>({
    total_leads_found: 0,
    saved_leads: 0,
    leads_with_email: 0,
    leads_with_phone: 0,
    leads_with_both_contacts: 0,
    available_email_contacts: 0,
    available_phone_contacts: 0,
    connected_gmail_accounts: 0,
    emails_sent: 0,
    emails_sent_today: 0,
    daily_email_limit: 0,
    failed_emails: 0,
    remaining_quota: 0,
    max_quota: 0,
  });
  const [recentSearches, setRecentSearches] = useState<any[]>([]);
  const [recentExports, setRecentExports] = useState<any[]>([]);
  const [analyticsSummary, setAnalyticsSummary] = useState<{
    searches_count: number;
    new_leads_count: number;
    campaigns_created: number;
    replies_detected: number;
  }>({ searches_count: 0, new_leads_count: 0, campaigns_created: 0, replies_detected: 0 });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Quick Search launcher state
  const [quickCountry, setQuickCountry] = useState("United States");
  const [suggestedCities, setSuggestedCities] = useState<string[]>([]);
  const [selectedCity, setSelectedCity] = useState("ALL_CITIES");
  const [quickIndustry, setQuickIndustry] = useState("Technology & SaaS");
  const [customIndustry, setCustomIndustry] = useState("");
  const [quickKeyword, setQuickKeyword] = useState("");

  // Update suggested cities when country changes
  useEffect(() => {
    const cities = getCitiesForCountry(quickCountry).slice(0, 80);
    setSuggestedCities(cities);
    setSelectedCity("ALL_CITIES");
  }, [quickCountry]);

  const fetchWorkspaceOverview = async () => {
    try {
      setRefreshing(true);
      const [leadsRes, metricsRes, searchesRes, exportsRes, dashRes] = await Promise.all([
        api.get<any>("/leads", { page: 1, page_size: 10 }).catch(() => null),
        api.get<any>("/workspace/metrics").catch(() => null),
        api.get<any>("/searches").catch(() => null),
        api.get<any>("/exports/history").catch(() => null),
        api.get<any>("/analytics/dashboard").catch(() => null),
      ]);

      const items = leadsRes?.leads || (Array.isArray(leadsRes) ? leadsRes : []);
      setLeads(items);
      setTotalLeads(leadsRes?.total !== undefined ? leadsRes.total : items.length);

      if (metricsRes) {
        setMetrics(metricsRes);
      }
      const srList = Array.isArray(searchesRes?.records) ? searchesRes.records : [];
      setRecentSearches(srList.slice(0, 6));
      const exList = Array.isArray(exportsRes?.history) ? exportsRes.history : [];
      setRecentExports(exList.slice(0, 6));

      const stageList = Array.isArray(dashRes?.pipeline_by_stage) ? dashRes.pipeline_by_stage : [];
      const newStageRow = stageList.find((s: any) => String(s.stage || "").toLowerCase() === "new");
      setAnalyticsSummary({
        searches_count: Number(dashRes?.searches_count ?? srList.length ?? 0),
        new_leads_count: Number(newStageRow?.count ?? 0),
        campaigns_created: Number(dashRes?.campaigns_created ?? 0),
        replies_detected: Number(dashRes?.replies_detected ?? 0),
      });
    } catch (err) {
      console.warn("Could not load leads overview", err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (user?.id) {
      fetchWorkspaceOverview();
    }
  }, [user?.id, user?.workspace_id]);

  const handleLaunchSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (quickCountry) params.set("country", quickCountry);
    if (selectedCity && selectedCity !== "ALL_CITIES") {
      params.set("city", selectedCity);
    }
    const finalIndustry = quickIndustry === "OTHER" ? customIndustry.trim() : quickIndustry;
    if (finalIndustry && finalIndustry !== "Any") {
      params.set("industry", finalIndustry);
    }
    if (quickKeyword.trim()) {
      params.set("keyword", quickKeyword.trim());
    }
    router.push(`/app/leads?${params.toString()}`);
  };

  // Real derived contact rate across loaded leads
  const leadsWithEmail = leads.filter((l) => l.email && l.email !== "Not Found" && l.email.includes("@")).length;
  const leadsWithPhone = leads.filter((l) => l.phone && l.phone !== "Not Found").length;
  const contactRate = totalLeads > 0 ? Math.round(((leadsWithEmail + leadsWithPhone) / (totalLeads * 2)) * 100) : 0;

  return (
    <div className="space-y-8 max-w-7xl mx-auto pb-16">
      {/* Locked Client Banner (Preview Mode) */}
      {isLocked && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 backdrop-blur-md">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-500/20 text-amber-400">
                  <Lock className="h-3.5 w-3.5" />
                </span>
                <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                  {((user as any)?.account_type === "FREE_PREVIEW" || user?.status === "PREVIEW_ONLY")
                    ? "FREE PREVIEW ACCOUNT — EXPLORATION MODE"
                    : "ACCOUNT INACTIVE OR EXPIRED"}
                </span>
              </div>
              <p className="text-xs text-slate-300">
                {((user as any)?.account_type === "FREE_PREVIEW" || user?.status === "PREVIEW_ONLY")
                  ? "FREE PREVIEW ACCOUNT — Explore the software before purchasing. Contact the Owner to get your fully activated account."
                  : "Your account is currently locked or expired. Please contact the Owner for activation or renewal."}
              </p>
              <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] text-slate-400">
                <span>• <strong className="text-sky-400">Starter:</strong> $9 / PKR 1,499</span>
                <span>• <strong className="text-amber-400">Professional:</strong> $19 / PKR 3,999</span>
                <span>• <strong className="text-purple-300">Business:</strong> $49 / PKR 8,999</span>
                <span>• <strong className="text-emerald-300">Agency:</strong> $99+ / PKR 19,999+</span>
              </div>
            </div>

            <Link
              href="/app/subscription"
              className="inline-flex shrink-0 items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-lg shadow-emerald-600/20 transition-all cursor-pointer"
            >
              <MessageCircle className="h-4 w-4" />
              <span>Choose Plan &amp; Activate</span>
            </Link>
          </div>
        </div>
      )}

      {/* Header & Quick Action Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs font-bold uppercase tracking-wider text-blue-400 bg-blue-500/10 px-2.5 py-0.5 rounded border border-blue-500/20">
              B2B Lead Extraction Engine
            </span>
            <span className="text-xs text-slate-500 font-mono">
              Workspace #{user?.workspace_id || 1} • Data Isolated
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            Lead Extraction Command Center
          </h1>
          <p className="text-xs text-slate-400">
            Discover verified commercial leads, authentic public emails, and direct phone lines from official sources.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={fetchWorkspaceOverview}
            disabled={refreshing}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 rounded-xl transition-all cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-blue-400" : ""}`} />
            <span>Sync</span>
          </button>
          <Link
            href="/app/leads"
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-xl shadow-glow-sm transition-all"
          >
            <Search className="h-3.5 w-3.5" />
            <span>Start Lead Search</span>
          </Link>
          <Link
            href="/app/exports"
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 rounded-xl transition-all"
          >
            <Download className="h-3.5 w-3.5 text-emerald-400" />
            <span>Export Data</span>
          </Link>
        </div>
      </div>

      {/* Real Workspace Metric Cards (Strictly Derived from Database) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {/* Card 1: Total Leads Found */}
        <div className="p-4 rounded-2xl border border-white/[0.08] bg-[#0c1017] hover:border-blue-500/30 transition-all">
          <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
            Total Leads Found
          </div>
          {loading ? (
            <div className="h-7 w-16 rounded bg-white/10 animate-pulse my-0.5" />
          ) : (
            <div className="text-xl font-extrabold text-white font-mono">
              {metrics.total_leads_found}
            </div>
          )}
          <div className="text-[10px] text-slate-500 mt-0.5">Search history &amp; discovered</div>
        </div>

        {/* Card 2: New Leads */}
        <div className="p-4 rounded-2xl border border-white/[0.08] bg-[#0c1017] hover:border-sky-500/30 transition-all">
          <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
            New Unworked Leads
          </div>
          {loading ? (
            <div className="h-7 w-14 rounded bg-white/10 animate-pulse my-0.5" />
          ) : (
            <div className="text-xl font-extrabold text-sky-400 font-mono">
              {analyticsSummary.new_leads_count}
            </div>
          )}
          <div className="text-[10px] text-slate-500 mt-0.5">Stage: New in workspace</div>
        </div>

        {/* Card 3: Saved Leads */}
        <div className="p-4 rounded-2xl border border-white/[0.08] bg-[#0c1017] hover:border-blue-500/30 transition-all">
          <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
            Saved Leads
          </div>
          {loading ? (
            <div className="h-7 w-14 rounded bg-white/10 animate-pulse my-0.5" />
          ) : (
            <div className="text-xl font-extrabold text-blue-400 font-mono">
              {metrics.saved_leads}
            </div>
          )}
          <div className="text-[10px] text-slate-500 mt-0.5">Stored in database</div>
        </div>

        {/* Card 4: Research Activity */}
        <div className="p-4 rounded-2xl border border-white/[0.08] bg-[#0c1017] hover:border-purple-500/30 transition-all">
          <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
            Research Activity
          </div>
          {loading ? (
            <div className="h-7 w-14 rounded bg-white/10 animate-pulse my-0.5" />
          ) : (
            <div className="text-xl font-extrabold text-purple-400 font-mono">
              {analyticsSummary.searches_count}
            </div>
          )}
          <div className="text-[10px] text-slate-500 mt-0.5">
            Recorded runs ({metrics.leads_with_email ?? 0} emails • {metrics.leads_with_phone ?? 0} phones)
          </div>
        </div>

        {/* Card 5: Available Account Usage */}
        <div className="p-4 rounded-2xl border border-white/[0.08] bg-[#0c1017] hover:border-emerald-500/30 transition-all col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
            <span>Account Usage</span>
            <Gauge className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          {loading ? (
            <div className="h-7 w-24 rounded bg-white/10 animate-pulse my-0.5" />
          ) : (
            <div className="text-xl font-extrabold text-emerald-400 font-mono">
              {metrics.is_unlimited_quota
                ? "Unlimited"
                : `${Number(metrics.remaining_quota ?? 0).toLocaleString()} left`}
            </div>
          )}
          <div className="text-[10px] text-slate-500 mt-0.5">
            {metrics.is_unlimited_quota
              ? `Daily Mail: ${metrics.emails_sent_today ?? 0} / ${metrics.daily_email_limit ?? 0}`
              : `Used ${metrics.leads_used_in_period ?? 0} / ${metrics.max_quota ?? 0} leads • Mail ${metrics.emails_sent_today ?? 0}/${metrics.daily_email_limit ?? 0}`}
          </div>
        </div>
      </div>

      {/* WORKSPACE SHORTCUTS */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: "Find Leads", sub: "Multi-country search", href: "/app/leads", icon: Search, cls: "text-blue-400 bg-blue-500/10 border-blue-500/20" },
          { label: "Google Maps", sub: "Local business lookup", href: "/app/google-maps", icon: MapPin, cls: "text-amber-400 bg-amber-500/10 border-amber-500/20" },
          { label: "Saved Leads", sub: `${metrics.saved_leads ?? 0} records`, href: "/app/saved-leads", icon: Database, cls: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20" },
          { label: "CRM Pipeline", sub: "Real deal tracking", href: "/app/crm", icon: Layers, cls: "text-indigo-400 bg-indigo-500/10 border-indigo-500/20" },
          { label: "Cold Email", sub: `${metrics.connected_gmail_accounts ?? 0} Gmail linked`, href: "/app/outreach", icon: Send, cls: "text-purple-400 bg-purple-500/10 border-purple-500/20" },
          { label: "Automation Center", sub: "Background jobs", href: "/app/automation", icon: Cpu, cls: "text-rose-400 bg-rose-500/10 border-rose-500/20" },
        ].map((sc) => {
          const Icon = sc.icon;
          return (
            <Link
              key={sc.href}
              href={sc.href}
              className="group rounded-2xl border border-white/[0.08] bg-[#0c1017] hover:border-blue-500/35 p-3.5 transition-all flex items-center gap-3"
            >
              <span className={`h-9 w-9 rounded-xl border flex items-center justify-center shrink-0 ${sc.cls}`}>
                <Icon className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="text-xs font-bold text-white group-hover:text-blue-300 truncate">{sc.label}</div>
                <div className="text-[10px] text-slate-400 truncate">{sc.sub}</div>
              </div>
            </Link>
          );
        })}
      </div>

      {/* CUSTOMER QUICK GETTING-STARTED CHECKLIST (Live DB Progress) */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>Workspace Quick-Start Checklist</span>
            </h2>
            <p className="text-xs text-slate-400">
              Follow these four real milestones to go from account activation to verified leads and compliant outreach.
            </p>
          </div>
          <Link
            href="/privacy#dsr"
            className="text-[11px] font-semibold text-blue-400 hover:underline"
          >
            Privacy, Data Deletion &amp; Compliance
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {[
            {
              step: "1. Subscription Plan",
              done: !isLocked,
              detail: !isLocked ? `${(user as any)?.plan_label || "Active Subscription"}` : "Select Starter, Professional, Business, or Agency",
              href: "/app/subscription",
              cta: !isLocked ? "View Plan" : "Activate Plan",
            },
            {
              step: "2. Generate Leads",
              done: Number(metrics.total_leads_found || 0) > 0,
              detail: Number(metrics.total_leads_found || 0) > 0 ? `${metrics.total_leads_found} leads discovered` : "Search across 193 countries & cities",
              href: "/app/leads",
              cta: "Find Leads",
            },
            {
              step: "3. Connect Gmail",
              done: Number(metrics.connected_gmail_accounts || 0) > 0,
              detail: Number(metrics.connected_gmail_accounts || 0) > 0 ? `${metrics.connected_gmail_accounts} mailbox connected` : "Connect 1-to-1 Gmail OAuth in Email Accounts",
              href: "/app/accounts",
              cta: "Gmail Setup",
            },
            {
              step: "4. Export or Send",
              done: Number(metrics.emails_sent || 0) > 0,
              detail: "XLSX / PDF / CSV / JSON exports or 1-to-1 emails",
              href: "/app/exports",
              cta: "Open Exports",
            },
          ].map((item) => (
            <Link
              key={item.step}
              href={item.href}
              className={`p-3.5 rounded-xl border transition-all flex flex-col justify-between gap-2 ${
                item.done
                  ? "bg-emerald-500/10 border-emerald-500/30 hover:border-emerald-400/60"
                  : "bg-white/[0.02] border-white/[0.08] hover:border-blue-500/40"
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white">{item.step}</span>
                  <CheckCircle2 className={`h-4 w-4 shrink-0 ${item.done ? "text-emerald-400" : "text-slate-600"}`} />
                </div>
                <p className="text-[11px] text-slate-400 leading-snug">{item.detail}</p>
              </div>
              <span className="text-[11px] font-bold text-blue-300 flex items-center gap-1">
                <span>{item.cta}</span>
                <ArrowRight className="h-3 w-3" />
              </span>
            </Link>
          ))}
        </div>
      </div>

      {/* QUICK SEARCH LAUNCHER */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-6 shadow-glow-sm space-y-4">
        <div className="flex items-center justify-between pb-4 border-b border-white/[0.06]">
          <div className="flex items-center gap-2">
            <Search className="h-4 w-4 text-blue-400" />
            <h2 className="text-sm font-bold text-white uppercase tracking-wider">Quick Search Launcher</h2>
          </div>
          <span className="text-[11px] text-slate-400">193 Nations • Multi-Source Public Web Scraper</span>
        </div>

        <form onSubmit={handleLaunchSearch} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Country Selector with ALL COUNTRIES */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                <Globe className="h-3 w-3 text-blue-400" /> Country
              </label>
              <select
                value={quickCountry}
                onChange={(e) => setQuickCountry(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none cursor-pointer"
              >
                <option value="ALL COUNTRIES" className="bg-[#0c1017] text-white font-bold">
                  🌐 ALL COUNTRIES (Global Search)
                </option>
                {ALL_193_COUNTRIES.map((c) => (
                  <option key={c} value={c} className="bg-[#0c1017] text-white">
                    {c}
                  </option>
                ))}
              </select>
            </div>

            {/* City Selection (15-20 Suggested Cities, No Manual Typing Required) */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                <Building2 className="h-3 w-3 text-emerald-400" /> Suggested Cities
              </label>
              <select
                value={selectedCity}
                onChange={(e) => setSelectedCity(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none cursor-pointer"
              >
                <option value="ALL_CITIES" className="bg-[#0c1017] text-white font-semibold">
                  Entire Country ({quickCountry === "ALL COUNTRIES" ? "Global Hubs" : "All Cities"})
                </option>
                {suggestedCities.map((city) => (
                  <option key={city} value={city} className="bg-[#0c1017] text-white">
                    {city}
                  </option>
                ))}
              </select>
            </div>

            {/* Industry Selector with OTHER option */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                <Layers className="h-3 w-3 text-purple-400" /> Industry
              </label>
              <select
                value={quickIndustry}
                onChange={(e) => setQuickIndustry(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none cursor-pointer"
              >
                <option value="Any" className="bg-[#0c1017]">Any Industry</option>
                {STANDARD_INDUSTRIES.map((ind) => (
                  <option key={ind} value={ind} className="bg-[#0c1017]">
                    {ind === "OTHER" ? "✏️ OTHER (Custom Industry / Term)" : ind}
                  </option>
                ))}
              </select>
            </div>

            {/* Target Keyword */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                <Sparkles className="h-3 w-3 text-blue-400" /> Target Keyword
              </label>
              <input
                type="text"
                value={quickKeyword}
                onChange={(e) => setQuickKeyword(e.target.value)}
                placeholder="e.g. Mobile Accessories, Software..."
                className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Custom Industry Input when "OTHER" is selected */}
          {quickIndustry === "OTHER" && (
            <div className="p-3 rounded-xl border border-purple-500/30 bg-purple-500/10 animate-in fade-in">
              <label className="block text-[11px] font-semibold text-purple-300 uppercase tracking-wider mb-1">
                Enter Custom Industry / Target Category:
              </label>
              <input
                type="text"
                required
                value={customIndustry}
                onChange={(e) => setCustomIndustry(e.target.value)}
                placeholder="e.g. Solar Energy Contractors, Drone Videographers, Textile Importers..."
                className="w-full rounded-xl border border-purple-500/30 bg-[#0c1017] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-purple-400 focus:outline-none"
              />
            </div>
          )}

          {/* Action Row */}
          <div className="flex justify-end pt-2">
            <button
              type="submit"
              className="px-6 py-2.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-xl transition-all flex items-center gap-2 shadow-glow-sm cursor-pointer"
            >
              <span>Find Qualified Leads</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </form>
      </div>

      {/* RECENT SEARCHES & RECENT WORKSPACE ACTIVITIES */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <History className="h-4 w-4 text-blue-400" />
              <span>Recent Searches</span>
            </h2>
            <Link href="/app/history" className="text-xs font-semibold text-blue-400 hover:underline flex items-center gap-1">
              <span>All History</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          {loading ? (
            <div className="space-y-2 py-2">
              {[1, 2, 3].map((i) => <div key={i} className="h-10 rounded-xl bg-white/[0.04] animate-pulse" />)}
            </div>
          ) : recentSearches.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              No searches recorded in this workspace yet. Launch Find Leads or Google Maps above.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {recentSearches.map((s: any, i: number) => (
                <div key={s.id || i} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate">{s.keyword || "General Search"}</div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {[s.city, s.country].filter(Boolean).join(", ") || "Global"} • {s.search_date || String(s.created_at || "").slice(0, 10)}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-blue-500/15 border border-blue-500/25 text-blue-300 font-mono text-[10px] shrink-0">
                    {Number(s.qualified_quantity ?? 0)} leads
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Activity className="h-4 w-4 text-emerald-400" />
              <span>Recent Activities</span>
            </h2>
            <Link href="/app/exports" className="text-xs font-semibold text-blue-400 hover:underline flex items-center gap-1">
              <span>Exports &amp; Logs</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          {loading ? (
            <div className="space-y-2 py-2">
              {[1, 2, 3].map((i) => <div key={i} className="h-10 rounded-xl bg-white/[0.04] animate-pulse" />)}
            </div>
          ) : recentExports.length === 0 && recentSearches.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              No workspace activities yet. Run a lead search, export, or outreach action to track live logs.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {recentExports.map((ex: any, i: number) => (
                <div key={`ex-${ex.id || i}`} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate">Exported: {ex.export_target || "Workspace Leads"}</div>
                    <div className="text-[10px] text-slate-400">
                      Format: {ex.format || "XLSX"} • {ex.export_date || String(ex.created_at || "").slice(0, 10)}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/25 text-emerald-300 font-mono text-[10px] shrink-0">
                    {Number(ex.record_count ?? 0)} rows
                  </span>
                </div>
              ))}
              {recentExports.length < 3 && recentSearches.slice(0, 3 - recentExports.length).map((s: any, i: number) => (
                <div key={`sr-${s.id || i}`} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate">Search Run: {s.keyword || "B2B Discovery"}</div>
                    <div className="text-[10px] text-slate-400">{s.country || "Global"} • {s.search_date || String(s.created_at || "").slice(0, 10)}</div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-purple-500/15 border border-purple-500/25 text-purple-300 font-mono text-[10px] shrink-0">
                    Search
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* RECENT SAVED LEADS */}
      {(() => {
        const displayLeads = leads;

        return (
          <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                  Recently Saved Workspace Leads
                </h2>
              </div>
              <Link
                href="/app/saved-leads"
                className="text-xs font-semibold text-blue-400 hover:text-blue-300 flex items-center gap-1"
              >
                <span>View All Leads ({totalLeads})</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>

            {loading ? (
              <div className="space-y-2 py-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-10 rounded-xl bg-white/[0.04] animate-pulse" />
                ))}
              </div>
            ) : displayLeads.length === 0 ? (
              <div className="py-12 text-center space-y-3">
                <Database className="h-8 w-8 text-slate-600 mx-auto" />
                <div className="text-sm font-semibold text-white">No Saved Leads Yet</div>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Your workspace currently has 0 saved leads. Use the Lead Search engine to discover authentic businesses and save them to your private workspace.
                </p>
                <Link
                  href="/app/leads"
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-xl shadow-glow-sm transition-all"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>Launch Lead Discovery</span>
                </Link>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/[0.08] text-slate-400 uppercase tracking-wider font-semibold">
                    <tr>
                      <th className="py-3 px-3">Business</th>
                      <th className="py-3 px-3">Location</th>
                      <th className="py-3 px-3">Industry</th>
                      <th className="py-3 px-3">Email</th>
                      <th className="py-3 px-3">Phone</th>
                      <th className="py-3 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {displayLeads.map((l) => (
                      <tr key={l.id} className="hover:bg-white/[0.02]">
                        <td className="py-3 px-3">
                          <div className="font-bold text-white flex items-center gap-2">
                            <span>{l.business_name}</span>
                          </div>
                          {l.website && (
                            <a
                              href={l.website.startsWith("http") ? l.website : `https://${l.website}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[11px] text-blue-400 hover:underline flex items-center gap-1 font-mono"
                            >
                              <span>{l.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}</span>
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-300">
                          {[l.city, l.country].filter(Boolean).join(", ") || "—"}
                        </td>
                        <td className="py-3 px-3 text-slate-300">
                          <span className="px-2 py-0.5 rounded bg-white/[0.04] text-[11px]">
                            {l.industry || l.category || "General"}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          {l.email ? (
                            <span className="text-emerald-400 font-mono text-[11px]">{l.email}</span>
                          ) : (
                            <span className="text-slate-500 text-[11px]">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          {l.phone ? (
                            <span className="text-slate-200 font-mono text-[11px]">{l.phone}</span>
                          ) : (
                            <span className="text-slate-500 text-[11px]">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right">
                          <Link
                            href="/app/saved-leads"
                            className="text-xs text-slate-400 hover:text-white px-2 py-1 rounded bg-white/[0.03] hover:bg-white/[0.08]"
                          >
                            Manage
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
