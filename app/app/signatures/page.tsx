"use client";

import React, { useEffect, useState } from "react";
import { FileSignature, Plus, Trash2, CheckCircle2, Star } from "lucide-react";

export default function EmailSignatureStudioPage() {
  const [signatures, setSignatures] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [fullName, setFullName] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [company, setCompany] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [whatsappUrl, setWhatsappUrl] = useState("");
  const [calendlyUrl, setCalendlyUrl] = useState("");
  const [ctaLine, setCtaLine] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [success, setSuccess] = useState("");

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const loadSignatures = async () => {
    const res = await fetch("/api/signatures", {
      headers: { Authorization: `Bearer ${getToken()}` },
      cache: "no-store",
    });
    if (res.ok) {
      const data = await res.json();
      setSignatures(data.signatures || []);
    }
  };

  useEffect(() => {
    void loadSignatures();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccess("");
    const res = await fetch("/api/signatures", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getToken()}`,
      },
      body: JSON.stringify({
        name,
        full_name: fullName,
        job_title: jobTitle,
        company,
        contact_email: contactEmail,
        website_url: websiteUrl,
        linkedin_url: linkedinUrl,
        whatsapp_url: whatsappUrl,
        calendly_url: calendlyUrl,
        cta_line: ctaLine,
        is_default: isDefault,
      }),
    });
    if (res.ok) {
      setSuccess("Signature saved!");
      setName("");
      await loadSignatures();
    }
  };

  const handleDelete = async (id: number) => {
    await fetch(`/api/signatures/${id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    await loadSignatures();
  };

  return (
    <div className="p-6 md:p-8 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <FileSignature className="h-6 w-6 text-amber-500" />
          Email Signature Studio
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Create, sanitize, and manage multiple HTML &amp; plain-text signatures for your Cold Email campaigns.
        </p>
      </div>

      {success && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          <span>{success}</span>
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-4"
      >
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Plus className="h-4 w-4 text-amber-500" />
          Create New Signature
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input type="text" placeholder="Signature Name *" value={name} onChange={(e) => setName(e.target.value)} required className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm" />
          <input type="text" placeholder="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm" />
          <input type="text" placeholder="Job Title" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm" />
          <input type="text" placeholder="Company / Brand" value={company} onChange={(e) => setCompany(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm" />
          <input type="email" placeholder="Contact Email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm" />
          <input type="text" placeholder="Website URL" value={websiteUrl} onChange={(e) => setWebsiteUrl(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm" />
          <input type="text" placeholder="LinkedIn URL" value={linkedinUrl} onChange={(e) => setLinkedinUrl(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm" />
          <input type="text" placeholder="WhatsApp Link" value={whatsappUrl} onChange={(e) => setWhatsappUrl(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm" />
          <input type="text" placeholder="Calendly / Booking Link" value={calendlyUrl} onChange={(e) => setCalendlyUrl(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm" />
        </div>
        <input type="text" placeholder="Custom Closing / CTA Line" value={ctaLine} onChange={(e) => setCtaLine(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm" />
        <div className="flex items-center justify-between">
          <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
            <span>Set as default signature</span>
          </label>
          <button type="submit" className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold text-sm">
            Save Signature
          </button>
        </div>
      </form>

      <div className="space-y-4">
        {signatures.map((sig) => (
          <div key={sig.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold">
                <span>{sig.name}</span>
                {sig.is_default && (
                  <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400">
                    <Star className="h-3 w-3" /> Default
                  </span>
                )}
              </div>
              <button onClick={() => void handleDelete(sig.id)} className="text-rose-400 hover:text-rose-300">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-white text-slate-900 text-sm" dangerouslySetInnerHTML={{ __html: sig.html_body || "" }} />
          </div>
        ))}
      </div>
    </div>
  );
}
