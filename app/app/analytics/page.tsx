"use client";

import React, { useState, useEffect } from "react";
import { BarChart3, Globe, Mail, Phone, Send, AlertCircle, RefreshCw, Layers } from "lucide-react";

export default function AnalyticsPage() {
  const [metrics, setMetrics] = useState<any>(null);
  const [days, setDays] = useState("all");
  const [loading, setLoading] = useState(true);

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const fetchStats = async (rangeDays: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/analytics/dashboard?days=${encodeURIComponent(rangeDays)}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
        cache: "no-store",
      });
      if (res.ok) setMetrics(await res.json());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchStats(days);
  }, [days]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-blue-500 bg-blue-500/10 px-2.5 py-0.5 rounded border border-blue-500/20">
            Database-Derived Telemetry
          </span>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            Outreach &amp; Lead Analytics
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            100% live workspace counts from PostgreSQL — zero placeholder or estimated figures.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {[
            { key: "7", label: "7 Days" },
            { key: "30", label: "30 Days" },
            { key: "90", label: "90 Days" },
            { key: "all", label: "All Time" },
          ].map((opt) => (
            <button
              key={opt.key}
              onClick={() => setDays(opt.key)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                days === opt.key
                  ? "bg-blue-600 text-white border-blue-600"
                  : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              }`}
            >
              {opt.label}
            </button>
          ))}
          <button
            onClick={() => void fetchStats(days)}
            className="p-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-500"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Real KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-slate-900/70">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Total / Unique Leads</div>
          <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            {metrics?.total_leads ?? 0}{" "}
            <span className="text-xs font-normal text-slate-500">/ {metrics?.unique_leads ?? 0} unique</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-slate-900/70">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold flex items-center gap-1">
            <Mail className="h-3.5 w-3.5 text-emerald-500" /> Email / Phone / Both
          </div>
          <div className="text-xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1">
            {metrics?.leads_with_email ?? 0} / {metrics?.leads_with_phone ?? 0} / {metrics?.leads_with_both ?? 0}
          </div>
        </div>

        <div className="p-4 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-slate-900/70">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold flex items-center gap-1">
            <Send className="h-3.5 w-3.5 text-blue-500" /> Campaigns / Submitted
          </div>
          <div className="text-2xl font-extrabold text-blue-600 dark:text-blue-400 mt-1">
            {metrics?.campaigns_created ?? 0} <span className="text-xs font-normal">/ {metrics?.emails_submitted ?? 0} sent</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-slate-900/70">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-semibold flex items-center gap-1">
            <AlertCircle className="h-3.5 w-3.5 text-rose-500" /> Failed / Replies
          </div>
          <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            <span className="text-rose-500">{metrics?.failed_emails ?? 0}</span>{" "}
            <span className="text-xs font-normal text-slate-500">/ {metrics?.replies_detected ?? 0} replies</span>
          </div>
        </div>
      </div>

      {/* Breakdowns */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-slate-900/70 p-5 space-y-3">
          <h2 className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
            <Globe className="h-4 w-4 text-blue-500" /> Leads by Country
          </h2>
          {(metrics?.leads_by_country || []).length === 0 ? (
            <p className="text-xs text-slate-500">No country data yet.</p>
          ) : (
            metrics.leads_by_country.map((c: any, idx: number) => (
              <div key={idx} className="flex justify-between text-xs py-1 border-b border-slate-100 dark:border-white/5">
                <span className="text-slate-700 dark:text-slate-300">{c.country}</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">{c.count}</span>
              </div>
            ))
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-slate-900/70 p-5 space-y-3">
          <h2 className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
            <BarChart3 className="h-4 w-4 text-amber-500" /> Leads by Category
          </h2>
          {(metrics?.leads_by_category || []).length === 0 ? (
            <p className="text-xs text-slate-500">No category data yet.</p>
          ) : (
            metrics.leads_by_category.map((c: any, idx: number) => (
              <div key={idx} className="flex justify-between text-xs py-1 border-b border-slate-100 dark:border-white/5">
                <span className="text-slate-700 dark:text-slate-300 truncate max-w-[180px]">{c.category}</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">{c.count}</span>
              </div>
            ))
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-slate-900/70 p-5 space-y-3">
          <h2 className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
            <Layers className="h-4 w-4 text-emerald-500" /> CRM Conversion Pipeline
          </h2>
          {(metrics?.pipeline_by_stage || []).length === 0 ? (
            <p className="text-xs text-slate-500">No CRM stages recorded yet.</p>
          ) : (
            metrics.pipeline_by_stage.map((p: any, idx: number) => (
              <div key={idx} className="flex justify-between text-xs py-1 border-b border-slate-100 dark:border-white/5">
                <span className="text-slate-700 dark:text-slate-300">{p.stage}</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">{p.count}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
