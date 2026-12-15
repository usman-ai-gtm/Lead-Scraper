"use client";

import React, { useEffect, useState } from "react";
import {
  X, Globe, Mail, Phone, ExternalLink, ShieldAlert, Save, Calendar, Bell, CheckCircle2
} from "lucide-react";
import { BUYER_CRM_STAGES } from "@/lib/buyer-discovery-constants";

export function BuyerDetailDrawer({
  detail,
  onClose,
  authHeaders,
  onUpdated,
  onError,
}: {
  detail: { prospect: any; sources: any[]; activity_logs: any[] } | null;
  onClose: () => void;
  authHeaders: (json?: boolean) => Record<string, string>;
  onUpdated: (p: any) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const p = detail?.prospect;
  const [crmStatus, setCrmStatus] = useState("New");
  const [contactPerson, setContactPerson] = useState("");
  const [notes, setNotes] = useState("");
  const [followUpDate, setFollowUpDate] = useState("");
  const [followUpReminder, setFollowUpReminder] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (p) {
      setCrmStatus(p.crm_status || "New");
      setContactPerson(p.contact_person_name || "");
      setNotes(p.notes || "");
      setFollowUpDate(p.follow_up_date ? String(p.follow_up_date).slice(0, 10) : "");
      setFollowUpReminder(p.follow_up_reminder || "");
    }
  }, [p?.id]);

  if (!detail || !p) return null;

  const saveCrm = async () => {
    setSaving(true);
    onError("");
    try {
      const res = await fetch("/api/admin/buyer-discovery", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          action: "update_crm",
          prospect_id: p.id,
          crm_status: crmStatus,
          contact_person_name: contactPerson,
          notes,
          follow_up_date: followUpDate || null,
          follow_up_reminder: followUpReminder,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { onError(data.detail || "CRM update failed"); return; }
      await onUpdated(data.prospect);
    } catch (e: any) {
      onError(e?.message || "Failed to update Buyer CRM");
    } finally {
      setSaving(false);
    }
  };

  const allEmails: any[] = Array.isArray(p.all_emails_json) ? p.all_emails_json : [];
  const allPhones: any[] = Array.isArray(p.all_phones_json) ? p.all_phones_json : [];
  const snippets: string[] = Array.isArray(p.evidence_snippets_json) ? p.evidence_snippets_json : [];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm">
      <div className="w-full max-w-2xl bg-slate-900 border-l border-white/15 h-full overflow-y-auto p-6 space-y-5 text-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span className="px-2.5 py-0.5 rounded-full bg-blue-500/20 border border-blue-500/40 text-blue-300 font-bold text-[11px]">
                {p.qualification_type} • Score {p.qualification_score}/100 ({p.confidence_level})
              </span>
              {p.is_pakistan_phone && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-bold text-[10px]">
                  +92 Pakistan Priority Phone
                </span>
              )}
            </div>
            <h3 className="text-lg font-bold text-white">{p.company_name}</h3>
            <p className="text-slate-400">{[p.city, p.country, p.company_category].filter(Boolean).join(" • ")}</p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Truthfulness Disclaimer */}
        <div className="rounded-xl border border-amber-500/25 bg-amber-950/20 p-3 text-[11px] text-amber-200 flex items-start gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
          <span>
            <strong>Potential Buyer Prospect Only:</strong> This company has not confirmed interest in acquiring USMAN AI GTM unless explicitly verified during your manual outreach and updated in CRM below.
          </span>
        </div>

        {/* Contact & Links */}
        <div className="rounded-xl border border-white/10 bg-slate-950/60 p-4 space-y-2.5">
          <div className="font-bold text-slate-200">Public Contact Channels Discovered</div>
          <div className="flex flex-wrap gap-2">
            {p.website && (
              <a href={/^https?:\/\//i.test(p.website) ? p.website : `https://${p.website}`} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-blue-300 flex items-center gap-1.5">
                <Globe className="h-3 w-3" /> {p.website} <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {p.primary_phone && (
              <a href={`https://wa.me/${String(p.normalized_phone || p.primary_phone).replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-xl bg-emerald-600/20 border border-emerald-500/40 text-emerald-200 font-mono flex items-center gap-1.5">
                <Phone className="h-3 w-3" /> {p.normalized_phone || p.primary_phone} <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {p.primary_email && (
              <a href={`mailto:${p.primary_email}`} className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-200 flex items-center gap-1.5">
                <Mail className="h-3 w-3" /> {p.primary_email}
              </a>
            )}
          </div>
          {allPhones.length > 1 && (
            <div className="text-[11px] text-slate-400">
              All public phones: {allPhones.map((ph) => ph.e164 || ph.raw).join(", ")}
            </div>
          )}
          {allEmails.length > 1 && (
            <div className="text-[11px] text-slate-400">
              All public emails: {allEmails.map((em) => `${em.email} (${em.status})`).join(", ")}
            </div>
          )}
        </div>

        {/* Dedicated Buyer Management CRM */}
        <div className="rounded-xl border border-indigo-500/25 bg-slate-950/70 p-4 space-y-3">
          <div className="font-bold text-indigo-300 flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4" /> Dedicated Buyer Acquisition CRM (Isolated from Customer Leads)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="text-slate-400 block mb-1">Pipeline Stage</label>
              <select value={crmStatus} onChange={(e) => setCrmStatus(e.target.value)} className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-2 text-slate-100">
                {BUYER_CRM_STAGES.map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
            </div>
            <div>
              <label className="text-slate-400 block mb-1">Contact Person Name</label>
              <input value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} placeholder="Founder / M&A Lead name..." className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-2 text-slate-100" />
            </div>
            <div>
              <label className="text-slate-400 flex items-center gap-1 mb-1"><Calendar className="h-3 w-3" /> Follow-up Date</label>
              <input type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-2 text-slate-100" />
            </div>
            <div>
              <label className="text-slate-400 flex items-center gap-1 mb-1"><Bell className="h-3 w-3" /> Follow-up Reminder</label>
              <input value={followUpReminder} onChange={(e) => setFollowUpReminder(e.target.value)} placeholder="Send executive deck & valuation brief..." className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-2 text-slate-100" />
            </div>
            <div className="sm:col-span-2">
              <label className="text-slate-400 block mb-1">Buyer Outreach Notes</label>
              <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Record acquisition call notes, budget range, next steps..." className="w-full rounded-lg bg-slate-900 border border-white/10 p-2.5 text-slate-100" />
            </div>
          </div>
          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-slate-500">
              Last Contacted: {p.last_contacted_at ? new Date(p.last_contacted_at).toLocaleString() : "Not contacted yet"}
            </span>
            <button type="button" onClick={() => void saveCrm()} disabled={saving} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold flex items-center gap-1.5">
              <Save className="h-3.5 w-3.5" /> {saving ? "Saving..." : "Save CRM Update"}
            </button>
          </div>
        </div>

        {/* Evidence & Qualification Rationale */}
        <div className="rounded-xl border border-white/10 bg-slate-950/60 p-4 space-y-2">
          <div className="font-bold text-slate-200">Qualification Evidence & Source Traceability</div>
          <p className="text-slate-300 leading-relaxed">{p.qualification_reason}</p>
          {p.acquisition_signals && (
            <div className="text-[11px] text-emerald-300">Matched Signals: {p.acquisition_signals}</div>
          )}
          {snippets.length > 0 && (
            <div className="space-y-1 pt-1">
              {snippets.map((s, idx) => (
                <div key={idx} className="rounded-lg bg-slate-900 p-2 text-[11px] text-slate-400 italic">&quot;{s}&quot;</div>
              ))}
            </div>
          )}
          <div className="pt-2 space-y-1">
            <div className="font-semibold text-slate-300">Source References ({detail.sources.length})</div>
            {detail.sources.map((src) => (
              <div key={src.id} className="text-[11px] flex items-center justify-between gap-2 bg-slate-900/60 rounded-lg px-2.5 py-1.5">
                <a href={src.source_url} target="_blank" rel="noopener noreferrer" className="text-blue-300 underline truncate">{src.source_url}</a>
                <span className="text-slate-500 shrink-0">{src.search_provider}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
