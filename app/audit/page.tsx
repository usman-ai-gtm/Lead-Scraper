"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Globe, ShieldCheck, CheckCircle2, AlertTriangle, ArrowRight, RefreshCw } from "lucide-react";

export default function PublicWebsiteAuditPage() {
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [companyFax, setCompanyFax] = useState(""); // honeypot
  const [consentGiven, setConsentGiven] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/public/website-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          website_url: websiteUrl,
          contact_name: contactName,
          contact_email: contactEmail,
          contact_phone: contactPhone,
          company_name: companyName,
          company_fax: companyFax,
          consent_given: consentGiven,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Unable to complete live website audit.");
      setResult(data);
    } catch (err: any) {
      setErrorMsg(err?.message || "Website audit request failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#060911] text-slate-100 px-4 py-10">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <Link href="/" className="text-sm font-bold text-white tracking-tight flex items-center gap-2">
            <span className="h-8 w-8 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center">
              <Globe className="h-4 w-4 text-blue-400" />
            </span>
            <span>USMAN AI GTM — Free Live Website Audit</span>
          </Link>
          <Link
            href="/whatsapp-contact"
            className="text-xs font-semibold text-emerald-400 hover:underline"
          >
            Official WhatsApp Contact →
          </Link>
        </div>

        <div className="rounded-3xl border border-white/10 bg-[#0d121f] p-6 md:p-8 space-y-5">
          <div className="space-y-2">
            <h1 className="text-2xl md:text-3xl font-extrabold text-white">
              Inspect Your Business Website&apos;s Real Conversion & Technical Health
            </h1>
            <p className="text-sm text-slate-400">
              We fetch your live homepage in real time to measure HTTP speed, mobile viewport readiness, SEO tags, contact clarity, CTA presence, and broken links — no fabricated grades or gimmicks.
            </p>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-200 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Hidden honeypot */}
            <input
              type="text"
              name="company_fax"
              value={companyFax}
              onChange={(e) => setCompanyFax(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
              className="hidden"
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Business Website URL *</label>
                <input
                  required
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  placeholder="https://yourbusiness.com"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#070b14] border border-white/10 text-sm text-white outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Your Name *</label>
                <input
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Full Name"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#070b14] border border-white/10 text-sm text-white outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Work Email *</label>
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#070b14] border border-white/10 text-sm text-white outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Phone / WhatsApp (Optional if email given)</label>
                <input
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="+1..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#070b14] border border-white/10 text-sm text-white outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Company Name (Optional)</label>
              <input
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Your company name"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#070b14] border border-white/10 text-sm text-white outline-none focus:border-blue-500"
              />
            </div>

            <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={consentGiven}
                onChange={(e) => setConsentGiven(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I request USMAN AI GTM to perform a live public inspection of my website URL and consent to receiving a follow-up summary of the findings.
              </span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-sm font-bold text-white inline-flex items-center gap-2 disabled:opacity-50"
            >
              {submitting ? <RefreshCw className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              <span>{submitting ? "Running Real Website Check..." : "Run My Free Website Audit"}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>

        {result?.audit && (
          <div className="rounded-3xl border border-emerald-500/30 bg-[#0d121f] p-6 md:p-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-emerald-300 font-bold">
                <CheckCircle2 className="h-5 w-5" />
                <span>Live Audit Complete: {result.audit.website_url}</span>
              </div>
              <span className="px-3 py-1 rounded-full bg-blue-500/20 text-blue-200 text-xs font-bold">
                HTTP {result.audit.http_status ?? "Unreachable"} • {result.audit.measured_latency_ms}ms
              </span>
            </div>

            <p className="text-sm text-slate-300">{result.audit.audit_summary}</p>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl bg-[#070b14] border border-white/10 p-3">
                <div className="text-slate-400">Mobile Viewport</div>
                <strong className={result.audit.has_mobile_viewport ? "text-emerald-300" : "text-amber-300"}>
                  {result.audit.has_mobile_viewport ? "Detected" : "Missing"}
                </strong>
              </div>
              <div className="rounded-xl bg-[#070b14] border border-white/10 p-3">
                <div className="text-slate-400">Conversion CTA</div>
                <strong className={result.audit.has_cta ? "text-emerald-300" : "text-amber-300"}>
                  {result.audit.has_cta ? "Detected" : "Not Detected"}
                </strong>
              </div>
              <div className="rounded-xl bg-[#070b14] border border-white/10 p-3">
                <div className="text-slate-400">Contact Visibility</div>
                <strong className={result.audit.has_contact_link || result.audit.has_email_or_phone ? "text-emerald-300" : "text-amber-300"}>
                  {result.audit.has_contact_link || result.audit.has_email_or_phone ? "Clear" : "Limited"}
                </strong>
              </div>
              <div className="rounded-xl bg-[#070b14] border border-white/10 p-3">
                <div className="text-slate-400">Commercial Readiness Score</div>
                <strong className="text-blue-300">{result.lead_score}/100 ({result.priority})</strong>
              </div>
            </div>

            <div className="space-y-2.5 pt-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">Observed Findings & Improvements</h2>
              {(result.audit.observed_issues || []).map((iss: any, i: number) => (
                <div key={i} className="rounded-xl bg-[#070b14] border border-white/10 p-4 text-xs space-y-1">
                  <div className="font-bold text-amber-300">{iss.observed_issue}</div>
                  <div className="text-slate-300">Why it matters: {iss.why_it_matters}</div>
                  <div className="text-emerald-300">Recommended fix: {iss.suggested_improvement}</div>
                  <div className="text-[11px] font-mono text-slate-500">Evidence URL: {iss.evidence_url}</div>
                </div>
              ))}
              {(result.audit.observed_issues || []).length === 0 && (
                <div className="text-xs text-emerald-300">No major technical or homepage conversion blockers detected.</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
