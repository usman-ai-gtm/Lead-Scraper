"use client";

import React, { useEffect, useMemo, useState } from "react";
import { FileSignature, Plus, Trash2, CheckCircle2, Star, Copy, Mail } from "lucide-react";
import { buildSignatureOutputs } from "@/lib/signature-sanitizer";

export default function EmailSignatureStudioPage() {
  const [signatures, setSignatures] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [fullName, setFullName] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [company, setCompany] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [whatsappUrl, setWhatsappUrl] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [ctaLine, setCtaLine] = useState("");
  const [layout, setLayout] = useState<"classic" | "accent" | "minimal">("classic");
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

  // Live instant client-side preview synchronized as user types
  const liveOutput = useMemo(
    () =>
      buildSignatureOutputs({
        full_name: fullName,
        job_title: jobTitle,
        company,
        contact_email: contactEmail,
        phone,
        website_url: websiteUrl,
        whatsapp_url: whatsappUrl,
        linkedin_url: linkedinUrl,
        logo_url: logoUrl,
        cta_line: ctaLine,
        layout,
      }),
    [fullName, jobTitle, company, contactEmail, phone, websiteUrl, whatsappUrl, linkedinUrl, logoUrl, ctaLine, layout]
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccess("");
    const res = await fetch("/api/signatures", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({
        name: name || fullName || "My Signature",
        full_name: fullName,
        job_title: jobTitle,
        company,
        contact_email: contactEmail,
        phone,
        website_url: websiteUrl,
        whatsapp_url: whatsappUrl,
        linkedin_url: linkedinUrl,
        logo_url: logoUrl,
        cta_line: ctaLine,
        layout,
        is_default: isDefault,
      }),
    });
    if (res.ok) {
      setSuccess("Signature saved cleanly!");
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

  const hasAnySignatureInput = Boolean(
    fullName || jobTitle || company || contactEmail || phone || websiteUrl || whatsappUrl || linkedinUrl || logoUrl || ctaLine
  );

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white flex items-center gap-2">
          <FileSignature className="h-6 w-6 text-amber-400" />
          Email Signature Studio
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Build optional HTML &amp; plain-text email signatures with instant live email preview. Every field is optional.
        </p>
      </div>

      {success && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" /> <span>{success}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Editor Form */}
        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-white/10 bg-[#0d121f] p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Plus className="h-4 w-4 text-amber-400" />
              Signature Details (All Optional)
            </h2>
            <select
              value={layout}
              onChange={(e) => setLayout(e.target.value as any)}
              className="px-2.5 py-1 rounded-lg border border-white/10 bg-slate-950 text-xs text-white"
            >
              <option value="classic" className="bg-slate-900 text-white">Classic Divider</option>
              <option value="accent" className="bg-slate-900 text-white">Modern Left Accent</option>
              <option value="minimal" className="bg-slate-900 text-white">Minimal Clean</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input type="text" placeholder="Signature Label (e.g. Sales)" value={name} onChange={(e) => setName(e.target.value)} required className="px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-sm text-white" />
            <input type="text" placeholder="Full Name (e.g. Usman)" value={fullName} onChange={(e) => setFullName(e.target.value)} className="px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-sm text-white" />
            <input type="text" placeholder="Job Title (e.g. Assistant Accountant)" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} className="px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-sm text-white" />
            <input type="text" placeholder="Company" value={company} onChange={(e) => setCompany(e.target.value)} className="px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-sm text-white" />
            <input type="email" placeholder="Contact Email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} className="px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-sm text-white" />
            <input type="text" placeholder="Phone Number" value={phone} onChange={(e) => setPhone(e.target.value)} className="px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-sm text-white" />
            <input type="text" placeholder="Website URL" value={websiteUrl} onChange={(e) => setWebsiteUrl(e.target.value)} className="px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-sm text-white" />
            <input type="text" placeholder="WhatsApp Number or Link" value={whatsappUrl} onChange={(e) => setWhatsappUrl(e.target.value)} className="px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-sm text-white" />
            <input type="text" placeholder="LinkedIn URL" value={linkedinUrl} onChange={(e) => setLinkedinUrl(e.target.value)} className="px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-sm text-white" />
            <input type="text" placeholder="Logo Image URL" value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} className="px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-sm text-white" />
          </div>
          <input type="text" placeholder="Optional Closing / CTA Line" value={ctaLine} onChange={(e) => setCtaLine(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-sm text-white" />

          <div className="flex items-center justify-between pt-2">
            <label className="inline-flex items-center gap-2 text-sm text-slate-200 cursor-pointer">
              <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
              <span>Set as Default Signature</span>
            </label>
            <button type="submit" className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm cursor-pointer">
              Save Signature
            </button>
          </div>
        </form>

        {/* Live Realistic Sample Email Preview */}
        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Mail className="h-4 w-4 text-sky-400" />
              Live Email Signature Preview
            </h2>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(liveOutput.html_body);
                  setSuccess("Copied sanitized HTML signature!");
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 text-xs font-semibold cursor-pointer"
              >
                <Copy className="h-3 w-3" /> Copy HTML
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(liveOutput.text_body);
                  setSuccess("Copied plain-text signature!");
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 text-xs font-semibold cursor-pointer"
              >
                <Copy className="h-3 w-3" /> Copy Text
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-slate-950/90 text-slate-200 p-5 space-y-3">
            <div className="text-xs text-slate-400 border-b border-white/10 pb-2 space-y-0.5">
              <div><strong className="text-slate-200">To:</strong> decision.maker@company.com</div>
              <div><strong className="text-slate-200">Subject:</strong> Quick introduction regarding your upcoming goals</div>
            </div>
            <div className="text-sm text-slate-200 space-y-2 leading-relaxed">
              <p>Hi Alex,</p>
              <p>
                I noticed your team is expanding into new commercial markets this quarter and wanted to share a concise idea on accelerating outbound growth.
              </p>
              <p>Would you be open to a quick 10-minute chat next Tuesday?</p>
              <p>Best regards,</p>
            </div>
            {hasAnySignatureInput ? (
              <div className="[&_a]:text-blue-400 [&_*]:text-inherit" dangerouslySetInnerHTML={{ __html: liveOutput.html_body }} />
            ) : (
              <div className="text-xs italic text-slate-500 pt-2 border-t border-white/10">
                Start typing in the form on the left to watch your live signature appear here...
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Saved Signatures List */}
      <div className="space-y-4">
        <h2 className="text-base font-semibold text-white">Saved Workspace Signatures ({signatures.length})</h2>
        {signatures.map((sig) => (
          <div key={sig.id} className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-white">
                <span>{sig.name}</span>
                {sig.is_default && (
                  <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
                    <Star className="h-3 w-3" /> Default
                  </span>
                )}
              </div>
              <button onClick={() => void handleDelete(sig.id)} className="text-rose-400 hover:text-rose-300 cursor-pointer">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/90 border border-white/10 text-slate-200 text-sm [&_a]:text-blue-400 [&_*]:text-inherit" dangerouslySetInnerHTML={{ __html: sig.html_body || "" }} />
          </div>
        ))}
      </div>
    </div>
  );
}
