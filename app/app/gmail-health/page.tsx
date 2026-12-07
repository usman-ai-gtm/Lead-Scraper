"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import {
  ShieldCheck, MailCheck, AlertTriangle, RefreshCw, Globe, CheckCircle2, Info, ExternalLink
} from "lucide-react";

export default function GmailHealthCenterPage() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [healthData, setHealthData] = useState<any>(null);
  const [domainInput, setDomainInput] = useState("");
  const [dnsResult, setDnsResult] = useState<any>(null);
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
        if (res.ok) setHealthData(await res.json());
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
    try {
      const res = await fetch(`/api/integrations/dns-check?domain=${encodeURIComponent(domainInput.trim())}`, {
        headers: authHeaders(),
        cache: "no-store",
      });
      if (res.ok) setDnsResult(await res.json());
    } finally {
      setCheckingDns(false);
    }
  };

  if (loading) {
    return <div className="p-8 text-slate-300 flex items-center gap-2"><RefreshCw className="h-5 w-5 animate-spin text-blue-400" /> Running Mailbox Health Diagnostics...</div>;
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <MailCheck className="h-6 w-6 text-emerald-400" /> Gmail Deliverability & Authentication Health Center
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Genuine OAuth token inspection, safe daily quota pacing, and live MX/SPF/DKIM/DMARC DNS inspection.
          </p>
        </div>
        <Link href="/app/accounts" className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold">
          Manage Gmail OAuth Accounts
        </Link>
      </div>

      {/* Explicit Truthful @gmail.com Limitation Notice */}
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-start gap-3">
        <Info className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
        <div className="text-xs text-amber-100 space-y-1">
          <div className="font-bold">Important Truthfulness Notice on @gmail.com vs Custom Google Workspace Domains</div>
          <p className="text-amber-200/90">
            Users cannot control DNS (SPF, DKIM, DMARC) for consumer <code>@gmail.com</code> addresses (managed exclusively by Google), and no external tool can truthfully inspect private Gmail spam-folder placement %. Use a custom domain via Google Workspace + Google Postmaster Tools for full DKIM/DMARC ownership and domain reputation tracking.
          </p>
        </div>
      </div>

      {/* Live Mailbox Accounts Status */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
        <h2 className="text-sm font-bold text-white">Connected Mailbox Diagnostics</h2>
        {(healthData?.accounts || []).length === 0 ? (
          <div className="text-xs text-slate-400">No Gmail OAuth mailboxes connected in this workspace yet.</div>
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
                  Daily Sent: <strong className="text-white">{acc.sent_today ?? 0}</strong> / {acc.daily_limit ?? 10} • Account Type: <strong>{String(acc.sender_email || "").endsWith("@gmail.com") ? "Free @gmail.com (No custom DNS)" : "Custom Workspace Domain"}</strong>
                </div>
                {acc.token_error && <div className="text-[11px] text-rose-300">{acc.token_error}</div>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live Custom Domain DNS Analyzer */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
        <h2 className="text-sm font-bold text-white flex items-center gap-2">
          <Globe className="h-4 w-4 text-sky-400" /> Live Custom Domain DNS Check (MX / SPF / DKIM / DMARC)
        </h2>
        <form onSubmit={runDnsCheck} className="flex flex-wrap gap-2">
          <input
            value={domainInput}
            onChange={(e) => setDomainInput(e.target.value)}
            placeholder="Enter custom sending domain (e.g. acme.com)"
            className="flex-1 min-w-[240px] rounded-xl border border-white/10 bg-black/40 px-3.5 py-2 text-xs text-white"
          />
          <button type="submit" disabled={checkingDns} className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold">
            {checkingDns ? "Resolving DNS..." : "Inspect Live DNS"}
          </button>
        </form>

        {dnsResult && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 text-xs">
            <div className="rounded-xl border border-white/10 bg-black/40 p-3 space-y-1">
              <div className="font-bold text-white flex items-center gap-1.5">
                {dnsResult.mx?.configured ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <AlertTriangle className="h-4 w-4 text-rose-400" />} MX Records
              </div>
              <pre className="text-[10px] text-slate-300 overflow-auto max-h-24">{JSON.stringify(dnsResult.mx, null, 2)}</pre>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/40 p-3 space-y-1">
              <div className="font-bold text-white flex items-center gap-1.5">
                {dnsResult.spf?.configured ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <AlertTriangle className="h-4 w-4 text-rose-400" />} SPF TXT
              </div>
              <pre className="text-[10px] text-slate-300 overflow-auto max-h-24">{JSON.stringify(dnsResult.spf, null, 2)}</pre>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/40 p-3 space-y-1">
              <div className="font-bold text-white flex items-center gap-1.5">
                {dnsResult.dmarc?.configured ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <AlertTriangle className="h-4 w-4 text-rose-400" />} DMARC Policy
              </div>
              <pre className="text-[10px] text-slate-300 overflow-auto max-h-24">{JSON.stringify(dnsResult.dmarc, null, 2)}</pre>
            </div>
          </div>
        )}

        <div className="pt-2 border-t border-white/10 text-xs text-slate-400 flex flex-wrap items-center justify-between gap-2">
          <span>Verify domain spam reputation externally via Google Postmaster Tools:</span>
          <a href="https://postmaster.google.com/" target="_blank" rel="noreferrer" className="text-blue-400 hover:underline inline-flex items-center gap-1">
            postmaster.google.com <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
    </div>
  );
}
