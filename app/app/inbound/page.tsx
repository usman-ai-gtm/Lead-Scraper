"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Sparkles, Globe, MessageCircle, Calendar, CheckCircle2, AlertTriangle,
  ExternalLink, Trash2, Lock, ArrowRight, RefreshCw, Settings2, Copy
} from "lucide-react";

type InboundTab = "content" | "magnet" | "whatsapp" | "settings";

export default function InboundGrowthStudioPage() {
  const [tab, setTab] = useState<InboundTab>("content");
  const [loading, setLoading] = useState(true);
  const [forbiddenDetail, setForbiddenDetail] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [posts, setPosts] = useState<any[]>([]);
  const [leadMagnetAudits, setLeadMagnetAudits] = useState<any[]>([]);
  const [whatsappInquiries, setWhatsappInquiries] = useState<any[]>([]);
  const [isOwner, setIsOwner] = useState(false);

  // Content generator form
  const [platform, setPlatform] = useState("LINKEDIN");
  const [topic, setTopic] = useState("Why 80% of B2B service websites lose inbound bookings before the first email");
  const [audience, setAudience] = useState("Healthcare clinic & B2B agency founders");
  const [tone, setTone] = useState("Direct, evidence-backed, practical");
  const [scheduledFor, setScheduledFor] = useState("");
  const [useStats, setUseStats] = useState(true);

  // Public Inbound Showcase & WhatsApp Settings
  const [brandName, setBrandName] = useState("USMAN AI GTM");
  const [tagline, setTagline] = useState("Verified B2B Lead Intelligence, Enrichment & Outreach Automation");
  const [whatsappNumber, setWhatsappNumber] = useState("");
  const [servicesText, setServicesText] = useState(
    "B2B Lead Discovery & Multi-Source Contact Verification\nAI Website Intelligence & Conversion Audits\nPersonalized Cold Email Infrastructure & Gmail Health\nVisual Workflow & CRM Pipeline Automation"
  );
  const [auditMagnetEnabled, setAuditMagnetEnabled] = useState(true);

  const authHeaders = () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
    return {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/inbound/content", { headers: authHeaders(), cache: "no-store" });
      const data = await res.json();
      if (res.status === 401 || res.status === 403) {
        setForbiddenDetail(data.detail || "Inbound Growth Studio is not enabled on your current plan.");
        setLoading(false);
        return;
      }
      setForbiddenDetail(null);
      setPosts(Array.isArray(data.posts) ? data.posts : []);
      setLeadMagnetAudits(Array.isArray(data.leadMagnetAudits) ? data.leadMagnetAudits : []);
      setWhatsappInquiries(Array.isArray(data.whatsappInquiries) ? data.whatsappInquiries : []);
      setIsOwner(Boolean(data.isMasterOwner));

      if (data.inboundSettings) {
        setBrandName(data.inboundSettings.brand_name || "USMAN AI GTM");
        setTagline(data.inboundSettings.tagline || "");
        setWhatsappNumber(data.inboundSettings.whatsapp_number || "");
        setAuditMagnetEnabled(data.inboundSettings.audit_magnet_enabled !== false);
        if (Array.isArray(data.inboundSettings.services_json) && data.inboundSettings.services_json.length > 0) {
          setServicesText(data.inboundSettings.services_json.join("\n"));
        }
      }
    } catch (e: any) {
      setNotice({ type: "err", text: e?.message || "Failed to load Inbound Studio" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleGeneratePost = async () => {
    setBusy("gen");
    setNotice(null);
    try {
      const res = await fetch("/api/inbound/content", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "generate",
          platform,
          topic,
          audience,
          tone,
          scheduled_for: scheduledFor || undefined,
          use_verified_workspace_stats: useStats,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Generation failed");
      setNotice({ type: "ok", text: `Generated ${platform} draft for human review.` });
      await loadData();
    } catch (e: any) {
      setNotice({ type: "err", text: e?.message || "Failed to generate draft" });
    } finally {
      setBusy(null);
    }
  };

  const handlePostAction = async (postId: string, action: "approve" | "schedule" | "delete") => {
    setBusy(`${action}_${postId}`);
    try {
      const res = await fetch("/api/inbound/content", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action,
          post_id: postId,
          scheduled_for: action === "schedule" ? new Date(Date.now() + 86400000).toISOString() : undefined,
        }),
      });
      if (res.ok) {
        setNotice({ type: "ok", text: `Post updated (${action}).` });
        await loadData();
      }
    } finally {
      setBusy(null);
    }
  };

  const handleSaveSettings = async () => {
    setBusy("save_settings");
    setNotice(null);
    try {
      const res = await fetch("/api/inbound/content", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "save_settings",
          brand_name: brandName,
          tagline,
          whatsapp_number: whatsappNumber,
          services: servicesText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
          audit_magnet_enabled: auditMagnetEnabled,
          update_global_public_showcase: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to save settings");
      setNotice({ type: "ok", text: "Saved public Inbound Showcase & WhatsApp Click-to-Chat settings." });
      await loadData();
    } catch (e: any) {
      setNotice({ type: "err", text: e?.message || "Settings save failed" });
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <div className="p-8 text-slate-300 flex items-center gap-3">
        <RefreshCw className="h-5 w-5 animate-spin text-blue-400" />
        <span>Loading Inbound Growth Studio...</span>
      </div>
    );
  }

  if (forbiddenDetail) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-8 text-center space-y-4">
          <Lock className="h-10 w-10 text-amber-400 mx-auto" />
          <h1 className="text-2xl font-bold text-white">Inbound Growth Studio Locked</h1>
          <p className="text-sm text-slate-300 max-w-xl mx-auto">{forbiddenDetail}</p>
          <Link
            href="/app/subscription"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs"
          >
            <span>Upgrade Plan</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-[1500px] mx-auto">
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white">Inbound Growth & Content Studio</h1>
          <p className="text-xs text-slate-400">
            AI Content Drafting (Human Review), Public Free Website Audit Lead Magnet & Official WhatsApp Inbound Portal
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/audit"
            target="_blank"
            className="px-3.5 py-2 rounded-xl bg-blue-600/20 border border-blue-500/30 text-xs font-bold text-blue-200 inline-flex items-center gap-1.5"
          >
            <Globe className="h-3.5 w-3.5" /> Open Public Audit Page <ExternalLink className="h-3 w-3" />
          </Link>
          <Link
            href="/whatsapp-contact"
            target="_blank"
            className="px-3.5 py-2 rounded-xl bg-emerald-600/20 border border-emerald-500/30 text-xs font-bold text-emerald-200 inline-flex items-center gap-1.5"
          >
            <MessageCircle className="h-3.5 w-3.5" /> Open Public WhatsApp Hub <ExternalLink className="h-3 w-3" />
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: "content", label: "1. AI Content Studio", icon: Sparkles },
            { id: "magnet", label: `2. Free Audit Lead Magnet (${leadMagnetAudits.length})`, icon: Globe },
            { id: "whatsapp", label: `3. WhatsApp Inbound Leads (${whatsappInquiries.length})`, icon: MessageCircle },
            { id: "settings", label: "4. Public Portal & WhatsApp Settings", icon: Settings2 },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold border inline-flex items-center gap-2 ${
                tab === t.id
                  ? "bg-blue-600/20 border-blue-500/40 text-white"
                  : "bg-[#0d121f] border-white/10 text-slate-400 hover:text-white"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex items-center gap-2 ${
            notice.type === "ok"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/30 bg-rose-500/10 text-rose-200"
          }`}
        >
          {notice.type === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          <span>{notice.text}</span>
        </div>
      )}

      {tab === "content" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
            <h2 className="text-sm font-bold text-white uppercase tracking-wider">Generate Evidence-Grounded Post</h2>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Channel Format</label>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
                >
                  <option value="LINKEDIN">LinkedIn Post</option>
                  <option value="FACEBOOK">Facebook Post</option>
                  <option value="INSTAGRAM">Instagram Caption</option>
                  <option value="VIDEO_SCRIPT">Short Video Script</option>
                  <option value="CASE_STUDY">Verified Data Case Study</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Optional Schedule Date</label>
                <input
                  type="datetime-local"
                  value={scheduledFor}
                  onChange={(e) => setScheduledFor(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Topic / Core Hook</label>
              <input
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Target Audience</label>
              <input
                value={audience}
                onChange={(e) => setAudience(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Tone</label>
              <input
                value={tone}
                onChange={(e) => setTone(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input type="checkbox" checked={useStats} onChange={(e) => setUseStats(e.target.checked)} />
              <span>Reference real verified workspace audit/research totals only (zero invented ROI)</span>
            </label>

            <button
              type="button"
              disabled={busy === "gen"}
              onClick={() => void handleGeneratePost()}
              className="w-full px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white disabled:opacity-50"
            >
              {busy === "gen" ? "Drafting Content..." : "Generate Content Draft for Approval"}
            </button>
          </div>

          <div className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
            <h2 className="text-sm font-bold text-white uppercase tracking-wider">Content Calendar & Review Queue ({posts.length})</h2>
            <div className="space-y-3 max-h-[600px] overflow-y-auto">
              {posts.map((p) => (
                <div key={p.id} className="rounded-xl bg-[#070b14] border border-white/10 p-4 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[10px] font-bold">
                        {p.platform}
                      </span>
                      <span className="font-bold text-white">{p.title}</span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        p.approval_status === "APPROVED"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : p.approval_status === "SCHEDULED"
                          ? "bg-blue-500/20 text-blue-300"
                          : "bg-amber-500/20 text-amber-300"
                      }`}
                    >
                      {p.approval_status}
                    </span>
                  </div>
                  <pre className="whitespace-pre-wrap text-[11px] text-slate-300 font-sans leading-relaxed">{p.body}</pre>
                  {p.evidence_source && (
                    <div className="text-[10px] text-slate-500">Evidence Source: {p.evidence_source}</div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {p.approval_status !== "APPROVED" && (
                      <button
                        type="button"
                        onClick={() => void handlePostAction(p.id, "approve")}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 text-[11px] font-bold"
                      >
                        Approve Draft
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(p.body);
                        setNotice({ type: "ok", text: "Post copy copied to clipboard." });
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 text-[11px] inline-flex items-center gap-1"
                    >
                      <Copy className="h-3 w-3" /> Copy Copy
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePostAction(p.id, "delete")}
                      className="px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-[11px] ml-auto"
                    >
                      <Trash2 className="h-3 w-3 inline" />
                    </button>
                  </div>
                </div>
              ))}
              {posts.length === 0 && <p className="text-xs text-slate-500">No content drafts yet.</p>}
            </div>
          </div>
        </div>
      )}

      {tab === "magnet" && (
        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-white uppercase tracking-wider">Public Free Website Audit Lead Magnet Submissions</h2>
            <Link href="/audit" target="_blank" className="text-xs text-blue-400 hover:underline">
              Share Link: /audit →
            </Link>
          </div>
          <div className="space-y-2 max-h-[540px] overflow-y-auto">
            {leadMagnetAudits.map((a) => (
              <div key={a.id} className="rounded-xl bg-[#070b14] border border-white/10 p-3.5 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-white">
                    {a.contact_name} — {a.company_name || a.normalized_domain}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                    Lead Score: {a.lead_score}/100
                  </span>
                </div>
                <div className="text-[11px] text-slate-400">
                  Website: <a href={a.website_url} target="_blank" rel="noreferrer" className="text-blue-400 hover:underline">{a.website_url}</a> • Email: {a.contact_email || "—"} • Phone: {a.contact_phone || "—"}
                </div>
                <div className="text-[11px] text-slate-300">{a.audit_json?.audit_summary}</div>
              </div>
            ))}
            {leadMagnetAudits.length === 0 && (
              <p className="text-xs text-slate-500">No public website audit submissions yet. Share `/audit` on social posts or landing CTAs.</p>
            )}
          </div>
        </div>
      )}

      {tab === "whatsapp" && (
        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-white uppercase tracking-wider">Official Consented Inbound Inquiries</h2>
            <Link href="/whatsapp-contact" target="_blank" className="text-xs text-emerald-400 hover:underline">
              Open /whatsapp-contact →
            </Link>
          </div>
          <div className="space-y-2 max-h-[540px] overflow-y-auto">
            {whatsappInquiries.map((w) => (
              <div key={w.id} className="rounded-xl bg-[#070b14] border border-white/10 p-3.5 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white">{w.business_name}</span>
                  <span className="px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 text-[10px]">{w.crm_stage || "NEW"}</span>
                </div>
                <div className="text-[11px] text-slate-400">Phone/WhatsApp: {w.phone || "—"} • Email: {w.email || "—"}</div>
                <div className="text-[11px] text-slate-300">{w.positive_signals}</div>
              </div>
            ))}
            {whatsappInquiries.length === 0 && (
              <p className="text-xs text-slate-500">No WhatsApp inbound inquiries yet. Configure your business WhatsApp number in Tab 4.</p>
            )}
          </div>
        </div>
      )}

      {tab === "settings" && (
        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 max-w-2xl space-y-4">
          <h2 className="text-sm font-bold text-white uppercase tracking-wider">Public Showcase, Audit Magnet & Official WhatsApp Config</h2>
          {!isOwner && (
            <p className="text-xs text-amber-300">
              Note: Public portal defaults (`/audit` and `/whatsapp-contact`) are controlled by the Master Owner account; workspace preview settings are isolated to your workspace.
            </p>
          )}
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Public Showcase Brand Name</label>
            <input
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Public Tagline</label>
            <input
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Official Business WhatsApp Number (with country code, e.g. +923001234567)</label>
            <input
              value={whatsappNumber}
              onChange={(e) => setWhatsappNumber(e.target.value)}
              placeholder="+1... or +92..."
              className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Services Displayed on Official WhatsApp Contact Page (1 per line)</label>
            <textarea
              rows={4}
              value={servicesText}
              onChange={(e) => setServicesText(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={auditMagnetEnabled}
              onChange={(e) => setAuditMagnetEnabled(e.target.checked)}
            />
            <span>Enable public Free Website Audit tool (`/audit`)</span>
          </label>
          <div>
            <button
              type="button"
              disabled={busy === "save_settings"}
              onClick={() => void handleSaveSettings()}
              className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white"
            >
              {busy === "save_settings" ? "Saving..." : "Save Public Inbound Settings"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
