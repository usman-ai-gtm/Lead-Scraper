"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { MessageCircle, CheckCircle2, AlertTriangle, ExternalLink, ShieldCheck, ArrowRight } from "lucide-react";

export default function PublicWhatsAppContactPage() {
  const [config, setConfig] = useState<any>(null);
  const [name, setName] = useState("");
  const [whatsappNumber, setWhatsappNumber] = useState("");
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [serviceInterest, setServiceInterest] = useState("B2B Lead Discovery & Multi-Source Contact Verification");
  const [message, setMessage] = useState("");
  const [companyFax, setCompanyFax] = useState("");
  const [consentGiven, setConsentGiven] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [replyResult, setReplyResult] = useState<any>(null);

  useEffect(() => {
    fetch("/api/public/whatsapp-inquiry", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        setConfig(d);
        if (Array.isArray(d.services) && d.services.length > 0) {
          setServiceInterest(d.services[0]);
        }
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/public/whatsapp-inquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          whatsapp_number: whatsappNumber,
          email,
          website,
          service_interest: serviceInterest,
          message,
          company_fax: companyFax,
          consent_given: consentGiven,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to record inquiry.");
      setReplyResult(data);
    } catch (err: any) {
      setErrorMsg(err?.message || "Inquiry submission failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const prefillChatUrl = config?.whatsapp_digits
    ? `https://wa.me/${config.whatsapp_digits}?text=${encodeURIComponent(
        `Hi ${config.brand_name || "USMAN AI GTM"}, I'd like information regarding ${serviceInterest}.`
      )}`
    : null;

  return (
    <div className="min-h-screen bg-[#060911] text-slate-100 px-4 py-10">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <Link href="/" className="text-sm font-bold text-white flex items-center gap-2">
            <span className="h-8 w-8 rounded-xl bg-emerald-600/20 border border-emerald-500/40 flex items-center justify-center">
              <MessageCircle className="h-4 w-4 text-emerald-400" />
            </span>
            <span>{config?.brand_name || "USMAN AI GTM"} — Official Inbound Desk</span>
          </Link>
          <Link href="/audit" className="text-xs font-semibold text-blue-400 hover:underline">
            Free Live Website Audit →
          </Link>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Official Services & Click-to-Chat */}
          <div className="lg:col-span-5 rounded-3xl border border-white/10 bg-[#0d121f] p-6 space-y-5">
            <div>
              <h1 className="text-2xl font-extrabold text-white">
                {config?.brand_name || "USMAN AI GTM"}
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                {config?.tagline || "Verified B2B Lead Intelligence, Enrichment & Outreach Automation"}
              </p>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Official GTM Capabilities</div>
              {(config?.services || []).map((svc: string, idx: number) => (
                <div key={idx} className="rounded-xl bg-[#070b14] border border-white/10 px-3 py-2 text-xs text-slate-200 flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span>{svc}</span>
                </div>
              ))}
            </div>

            <div className="rounded-2xl bg-[#070b14] border border-emerald-500/25 p-4 space-y-3">
              <div className="text-xs font-bold text-white">Official WhatsApp Click-to-Chat</div>
              {config?.whatsapp_configured && prefillChatUrl ? (
                <>
                  <p className="text-[11px] text-slate-400">
                    Connect directly via official WhatsApp ({config.whatsapp_number}) — initiated only by you, never unsolicited.
                  </p>
                  <a
                    href={prefillChatUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="w-full px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white inline-flex items-center justify-center gap-2"
                  >
                    <MessageCircle className="h-4 w-4" />
                    <span>Open Official WhatsApp Chat</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </>
              ) : (
                <p className="text-[11px] text-amber-300">
                  Direct WhatsApp number has not been configured yet in Inbound Settings. Submit the consented inquiry form on the right to start a conversation.
                </p>
              )}
            </div>
          </div>

          {/* Right: Consent-Based Interactive Inquiry Form */}
          <div className="lg:col-span-7 rounded-3xl border border-white/10 bg-[#0d121f] p-6 space-y-4">
            <h2 className="text-lg font-bold text-white">Start an Official Consented Business Inquiry</h2>
            <p className="text-xs text-slate-400">
              Share your target requirements below. Every inquiry is logged cleanly in CRM so our team responds accurately — zero spam, zero automated cold WhatsApp blasts.
            </p>

            {errorMsg && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <input
                type="text"
                name="company_fax"
                value={companyFax}
                onChange={(e) => setCompanyFax(e.target.value)}
                className="hidden"
              />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Your Name *</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Your WhatsApp / Phone Number</label>
                  <input
                    value={whatsappNumber}
                    onChange={(e) => setWhatsappNumber(e.target.value)}
                    placeholder="+1..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Work Email</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Company Website (Optional)</label>
                  <input
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    placeholder="https://company.com"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Service of Interest</label>
                <select
                  value={serviceInterest}
                  onChange={(e) => setServiceInterest(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
                >
                  {(config?.services || [
                    "B2B Lead Discovery & Multi-Source Contact Verification",
                    "AI Website Intelligence & Conversion Audits",
                    "Personalized Cold Email Infrastructure & Gmail Health",
                    "Visual Workflow & CRM Pipeline Automation",
                  ]).map((s: string) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Message / Requirements *</label>
                <textarea
                  required
                  rows={3}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Tell us what industry, regions, or GTM workflow you want help with..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
                />
              </div>

              <label className="flex items-start gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentGiven}
                  onChange={(e) => setConsentGiven(e.target.checked)}
                  className="mt-0.5"
                />
                <span>I consent to receiving a response via WhatsApp or email regarding this submitted inquiry.</span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white inline-flex items-center gap-2 disabled:opacity-50"
              >
                <span>{submitting ? "Submitting..." : "Submit Consented Inquiry"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </form>

            {replyResult && (
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-2 text-xs">
                <div className="flex items-center gap-2 text-emerald-300 font-bold">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Inquiry Recorded ({replyResult.qualification?.intent})</span>
                </div>
                <p className="text-slate-200">{replyResult.qualification?.assistant_preview}</p>
                {replyResult.click_to_chat_url && (
                  <a
                    href={replyResult.click_to_chat_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold"
                  >
                    Continue Immediately in WhatsApp <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
