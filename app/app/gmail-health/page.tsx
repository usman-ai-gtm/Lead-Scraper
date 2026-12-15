"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import {
  MailCheck, AlertTriangle, RefreshCw, Globe, CheckCircle2, Info, ExternalLink, XCircle, HelpCircle
} from "lucide-react";

function statusPill(status: string) {
  const s = String(status || "").toUpperCase();
  if (s === "PASS") return "bg-emerald-500/20 text-emerald-300 border-emerald-500/30";
  if (s === "WARNING") return "bg-amber-500/20 text-amber-300 border-amber-500/30";
  if (s === "FAILED") return "bg-rose-500/20 text-rose-300 border-rose-500/30";
  if (s === "NOT CONFIGURED") return "bg-slate-800 text-slate-300 border-white/10";
  return "bg-sky-500/15 text-sky-300 border-sky-500/30";
}

function statusIcon(status: string) {
  const s = String(status || "").toUpperCase();
  if (s === "PASS") return <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />;
  if (s === "FAILED") return <XCircle className="h-4 w-4 text-rose-400 shrink-0" />;
  if (s === "WARNING") return <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />;
  return <HelpCircle className="h-4 w-4 text-sky-400 shrink-0" />;
}

export default function GmailHealthCenterPage() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [entitlementBlocked, setEntitlementBlocked] = useState<string | null>(null);
  const [healthData, setHealthData] = useState<any>(null);
  const [domainInput, setDomainInput] = useState("");
  const [dkimSelector, setDkimSelector] = useState("");
  const [dnsResult, setDnsResult] = useState<any>(null);
  const [dnsError, setDnsError] = useState<string | null>(null);
  const [checkingDns, setCheckingDns] = useState(false);

  const authHeaders = () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  };

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const res = await fetch("/api/integrations/gmail/health", { headers: authHeaders(), cache: "no-store" });
        if (res.status === 403) {
          const j = await res.json().catch(() => ({}));
          setEntitlementBlocked(j?.detail || "Gmail Connection & Deliverability Health requires Professional plan or higher.");
          return;
        }
        if (res.ok) {
          setEntitlementBlocked(null);
          setHealthData(await res.json());
        }
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const runDnsCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!domainInput.trim()) return;
    setCheckingDns(true);
    setDnsError(null);
    try {
      const qs = new URLSearchParams({ domain: domainInput.trim() });
      if (dkimSelector.trim()) qs.set("selector", dkimSelector.trim());
      const res = await fetch(`/api/integrations/dns-check?${qs.toString()}`, {
        headers: authHeaders(),
        cache: "no-store",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDnsError(json?.error || json?.detail || "DNS verification failed.");
        setDnsResult(null);
        return;
      }
      setDnsResult(json);
    } finally {
      setCheckingDns(false);
    }
  };

  if (loading) {
    return (
      <div className="p-8 text-slate-300 flex items-center gap-2">
        <RefreshCw className="h-5 w-5 animate-spin text-blue-400" /> Running Mailbox Health Diagnostics...
      </div>
    );
  }

  if (entitlementBlocked) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6 space-y-3">
          <div className="flex items-center gap-2 text-amber-300 font-bold text-base">
            <AlertTriangle className="h-5 w-5" /> Plan Upgrade Required
          </div>
          <p className="text-xs text-slate-200">{entitlementBlocked}</p>
          <Link href="/app/subscription" className="inline-flex px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold">
            View Plans &amp; Upgrade
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <MailCheck className="h-6 w-6 text-emerald-400" /> Gmail Deliverability &amp; Domain Health Center
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Inspect OAuth connection health, true UTC daily quota usage, and live MX / SPF / DKIM / DMARC DNS alignment.
          </p>
        </div>
        <Link href="/app/accounts" className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold">
          Manage Email Connection
        </Link>
      </div>

      {/* Explicit Truthful Deliverability Notice */}
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-start gap-3">
        <Info className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
        <div className="text-xs text-amber-100 space-y-1">
          <div className="font-bold">Truthful Email Authentication &amp; Deliverability Scope</div>
          <p className="text-amber-200/90">
            Passing DNS checks (SPF, DKIM, DMARC, MX) confirms domain authentication alignment, but does not guarantee inbox placement. Free <code>@gmail.com</code> DNS is managed by Google; use a Google Workspace custom domain plus Google Postmaster Tools for full domain ownership.
          </p>
        </div>
      </div>

      {/* Live Mailbox Accounts Status */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
        <h2 className="text-sm font-bold text-white">Connected Mailbox Status</h2>
        {(healthData?.accounts || []).length === 0 ? (
          <div className="text-xs text-slate-400">No Gmail OAuth mailbox connected in this workspace yet.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {healthData.accounts.map((acc: any, idx: number) => (
              <div key={idx} className="rounded-xl border border-white/10 bg-black/40 p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white">{acc.sender_email || "Mailbox"}</span>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${acc.health_status === "CONNECTED" ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"}`}>
                    {acc.health_status || "UNKNOWN"}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400">
                  Sent Today (UTC): <strong className="text-white">{acc.sent_today ?? 0}</strong> / {acc.daily_limit ?? 0} • Type:{" "}
                  <strong>{String(acc.sender_email || "").endsWith("@gmail.com") ? "Personal @gmail.com" : "Custom Workspace Domain"}</strong>
                </div>
                {acc.last_error && <div className="text-[11px] text-rose-300">{acc.last_error}</div>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live Custom Domain DNS Analyzer */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Globe className="h-4 w-4 text-sky-400" /> Live Domain Authentication Diagnostics (DNS / MX / SPF / DKIM / DMARC)
          </h2>
          <p className="text-[11px] text-slate-400 mt-1">
            Enter your domain and optionally your exact DKIM selector (e.g. <code>google</code> or <code>selector1</code>). Without a known selector, DKIM reports Unable to Verify rather than guessing.
          </p>
        </div>
        <form onSubmit={runDnsCheck} className="flex flex-wrap gap-2">
          <input
            value={domainInput}
            onChange={(e) => setDomainInput(e.target.value)}
            placeholder="Sending domain (e.g. yourcompany.com)"
            className="flex-1 min-w-[220px] rounded-xl border border-white/10 bg-black/40 px-3.5 py-2 text-xs text-white"
          />
          <input
            value={dkimSelector}
            onChange={(e) => setDkimSelector(e.target.value)}
            placeholder="DKIM selector (optional, e.g. google)"
            className="w-56 rounded-xl border border-white/10 bg-black/40 px-3.5 py-2 text-xs text-white"
          />
          <button type="submit" disabled={checkingDns} className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold">
            {checkingDns ? "Resolving DNS..." : "Inspect Live DNS"}
          </button>
        </form>

        {dnsError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{dnsError}</div>
        )}

        {dnsResult && (
          <div className="space-y-4 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/40 px-4 py-2.5 text-xs">
              <span className="text-slate-300">
                Overall Domain Report for <strong className="text-white">{dnsResult.domain}</strong>
              </span>
              <span className={`px-2.5 py-0.5 rounded border text-[11px] font-bold ${statusPill(dnsResult.overall)}`}>
                {dnsResult.overall}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {[
                { label: "Domain DNS Resolution", data: dnsResult.dns_resolution, detail: (dnsResult.dns_resolution?.addresses || []).join(", ") },
                { label: "MX Mail Routing", data: dnsResult.mx, detail: (dnsResult.mx?.records || []).join(" | ") },
                { label: "SPF Alignment (TXT)", data: dnsResult.spf, detail: dnsResult.spf?.record },
                { label: `DKIM Key (${dnsResult.dkim?.selector || "selector"})`, data: dnsResult.dkim, detail: dnsResult.dkim?.record },
                { label: "DMARC Policy", data: dnsResult.dmarc, detail: dnsResult.dmarc?.record },
                { label: "Workspace Sending Config", data: dnsResult.sending_configuration, detail: null },
              ].map((card) => (
                <div key={card.label} className="rounded-xl border border-white/10 bg-black/40 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-white flex items-center gap-1.5">
                      {statusIcon(card.data?.status)}
                      <span>{card.label}</span>
                    </div>
                    <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${statusPill(card.data?.status)}`}>
                      {card.data?.status || "UNABLE TO VERIFY"}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">{card.data?.summary}</p>
                  {card.detail && (
                    <div className="rounded bg-black/50 p-2 font-mono text-[10px] text-slate-400 break-all">
                      {card.detail}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {Array.isArray(dnsResult.recommendations) && dnsResult.recommendations.length > 0 && (
              <div className="rounded-xl border border-blue-500/20 bg-blue-500/5 p-3.5 space-y-1.5 text-xs">
                <div className="font-bold text-blue-300">Recommended Fixes</div>
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-300">
                  {dnsResult.recommendations.map((rec: string, i: number) => (
                    <li key={i}>{rec}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="text-[11px] text-slate-400 italic">{dnsResult.disclaimer}</div>
          </div>
        )}

        <div className="pt-2 border-t border-white/10 text-xs text-slate-400 flex flex-wrap items-center justify-between gap-2">
          <span>Monitor domain reputation &amp; spam rate externally in Google Postmaster Tools:</span>
          <a href="https://postmaster.google.com/" target="_blank" rel="noreferrer" className="text-blue-400 hover:underline inline-flex items-center gap-1">
            postmaster.google.com <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
    </div>
  );
}
