"use client";

import React, { useState } from "react";
import {
  X, Plus, Upload, Search, Download, RefreshCw, ExternalLink, Building2, Mail, Globe,
  MapPin, Users, Save, CheckCircle2, FileSpreadsheet
} from "lucide-react";
import { WA_COUNTRY_CHOICES } from "@/lib/whatsapp-verify-phone";

export function AddContactModal({
  open,
  onClose,
  authHeaders,
  onSaved,
  onError,
}: {
  open: boolean;
  onClose: () => void;
  authHeaders: (json?: boolean) => Record<string, string>;
  onSaved: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [businessName, setBusinessName] = useState("");
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useState("PK");
  const [city, setCity] = useState("");
  const [address, setAddress] = useState("");
  const [category, setCategory] = useState("");
  const [website, setWebsite] = useState("");
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    onError("");
    try {
      const res = await fetch("/api/admin/whatsapp-contacts", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          action: "add_manual",
          business_name: businessName,
          phone,
          country: country || null,
          city,
          address,
          category,
          website,
          email,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onError(data.detail || "Failed to save contact");
        return;
      }
      setBusinessName("");
      setPhone("");
      setCity("");
      setAddress("");
      setCategory("");
      setWebsite("");
      setEmail("");
      onClose();
      await onSaved(`Saved contact ${data.contact?.gtm_display_name || businessName} (${data.contact?.normalized_phone || phone}).`);
    } catch (err: any) {
      onError(err?.message || "Failed to save manual contact");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <form onSubmit={handleSubmit} className="w-full max-w-lg rounded-2xl border border-white/15 bg-slate-900 p-5 space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Plus className="h-4 w-4 text-emerald-400" /> Add Contact Manually
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="sm:col-span-2">
            <label className="text-slate-400 block mb-1">Business Name *</label>
            <input required value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="e.g. ABC Dental Clinic" className="w-full rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-slate-100" />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Phone Number *</label>
            <input required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+923001234567 or 03001234567" className="w-full rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-slate-100 font-mono" />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Country (for local numbers)</label>
            <select value={country} onChange={(e) => setCountry(e.target.value)} className="w-full rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-slate-100">
              <option value="">Require International +Code</option>
              {WA_COUNTRY_CHOICES.map((c) => (
                <option key={c.iso} value={c.iso}>{c.name} ({c.dialCode})</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Category</label>
            <input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Dentist, SaaS, Agency..." className="w-full rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-slate-100" />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">City</label>
            <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Lahore, New York..." className="w-full rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-slate-100" />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Website</label>
            <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://example.com" className="w-full rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-slate-100" />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Business Email</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="contact@example.com" className="w-full rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-slate-100" />
          </div>
          <div className="sm:col-span-2">
            <label className="text-slate-400 block mb-1">Address</label>
            <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street address..." className="w-full rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-slate-100" />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-white/10 text-slate-300">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1.5">
            {saving ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save Contact & Assign GTM ID
          </button>
        </div>
      </form>
    </div>
  );
}

export function ImportContactsModal({
  open,
  onClose,
  authHeaders,
  onImported,
  onError,
}: {
  open: boolean;
  onClose: () => void;
  authHeaders: (json?: boolean) => Record<string, string>;
  onImported: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [defaultCountry, setDefaultCountry] = useState("");
  const [preview, setPreview] = useState<any>(null);
  const [selectedRows, setSelectedRows] = useState<number[]>([]);
  const [colMap, setColMap] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  if (!open) return null;

  const runPreview = async (override?: Record<string, string>) => {
    if (!file) return;
    setBusy("preview");
    onError("");
    try {
      const fd = new FormData();
      fd.append("action", "preview");
      fd.append("file", file);
      if (defaultCountry) fd.append("default_country", defaultCountry);
      if (override) fd.append("column_mapping", JSON.stringify(override));
      const res = await fetch("/api/admin/whatsapp-contacts/import", {
        method: "POST",
        headers: authHeaders(false),
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { onError(data.detail || "Preview failed"); return; }
      setPreview(data.preview);
      const allNums = Array.isArray(data.preview?.all_row_numbers)
        ? data.preview.all_row_numbers.map((n: any) => Number(n))
        : (data.preview?.sample_rows || []).map((r: any) => Number(r.sourceRowNumber));
      setSelectedRows(allNums);
      setColMap(data.preview?.analysis?.mapping || {});
    } catch (e: any) {
      onError(e?.message || "Failed to parse uploaded file");
    } finally {
      setBusy(null);
    }
  };

  const confirmImport = async () => {
    if (!file) return;
    if (selectedRows.length === 0) {
      onError("Please select at least one contact row before importing.");
      return;
    }
    setBusy("import");
    onError("");
    try {
      const totalRowCount = Array.isArray(preview?.all_row_numbers)
        ? preview.all_row_numbers.length
        : (preview?.sample_rows?.length || 0);
      const importAllValid = totalRowCount > 0 && selectedRows.length >= totalRowCount;
      const fd = new FormData();
      fd.append("action", "import");
      fd.append("file", file);
      if (defaultCountry) fd.append("default_country", defaultCountry);
      fd.append("column_mapping", JSON.stringify(colMap));
      fd.append("import_scope", importAllValid ? "all_valid" : "selected_only");
      if (!importAllValid) {
        fd.append("selected_row_numbers", JSON.stringify(selectedRows));
      }
      const res = await fetch("/api/admin/whatsapp-contacts/import", {
        method: "POST",
        headers: authHeaders(false),
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { onError(data.detail || "Import failed"); return; }
      const msg = `Imported ${file.name}: ${data.newContactsCreated} new GTM contact(s), ${data.mergedIntoExisting} merged duplicates, ${data.invalidNumbersCount} invalid/ambiguous.`;
      setFile(null);
      setPreview(null);
      onClose();
      await onImported(msg);
    } catch (e: any) {
      onError(e?.message || "Import error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl rounded-2xl border border-white/15 bg-slate-900 p-5 space-y-4 max-h-[90vh] overflow-y-auto text-xs">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-purple-400" /> Import CSV / Excel Contacts
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
        </div>

        <div className="flex flex-wrap gap-2.5 items-center">
          <label className="flex-1 min-w-[240px] rounded-xl border border-dashed border-purple-500/40 bg-slate-950 px-3 py-2.5 cursor-pointer flex items-center gap-2 text-slate-300">
            <Upload className="h-4 w-4 text-purple-400" />
            <span className="truncate">{file ? file.name : "Choose .csv or .xlsx contact file..."}</span>
            <input type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={(e) => { setFile(e.target.files?.[0] || null); setPreview(null); }} />
          </label>
          <select value={defaultCountry} onChange={(e) => setDefaultCountry(e.target.value)} className="rounded-xl bg-slate-950 border border-white/10 px-3 py-2.5 text-slate-200">
            <option value="">Strict (Use File Country or +Code)</option>
            {WA_COUNTRY_CHOICES.map((c) => <option key={c.iso} value={c.iso}>Fallback: {c.name} ({c.dialCode})</option>)}
          </select>
          <button type="button" onClick={() => void runPreview()} disabled={!file || busy === "preview"} className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 font-bold text-white flex items-center gap-1.5 disabled:opacity-50">
            {busy === "preview" ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
            Preview Import
          </button>
        </div>

        {preview && (
          <div className="space-y-3 rounded-xl border border-white/10 bg-slate-950/70 p-3.5">
            <div className="flex flex-wrap gap-4 text-xs">
              <span>Uploaded Rows: <strong className="text-white">{preview.total_uploaded_rows}</strong></span>
              <span>With Phone: <strong className="text-blue-300">{preview.rows_with_phone}</strong></span>
              <span>Valid E.164: <strong className="text-emerald-300">{preview.valid_phone_count}</strong></span>
              <span>Invalid/Ambiguous: <strong className="text-orange-300">{preview.invalid_or_ambiguous_count}</strong></span>
              <span>Duplicates in File: <strong className="text-amber-300">{preview.duplicate_phone_count}</strong></span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {[
                ["phone", "Phone Column *"],
                ["businessName", "Business Name"],
                ["country", "Country"],
                ["location", "City / Address"],
                ["website", "Website"],
                ["email", "Email"],
                ["businessCategory", "Category"],
                ["googleMapsUrl", "Maps URL"],
                ["linkedinProfileUrl", "LinkedIn URL"],
              ].map(([k, lbl]) => (
                <div key={k}>
                  <label className="text-[11px] text-slate-400 block mb-0.5">{lbl}</label>
                  <select value={colMap[k] || ""} onChange={(e) => setColMap((p) => ({ ...p, [k]: e.target.value }))} className="w-full rounded-lg bg-slate-900 border border-white/10 px-2 py-1 text-slate-200">
                    <option value="">(None)</option>
                    {(preview.analysis?.headers || []).map((h: string) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-300">
              <span>
                Select rows to import ({selectedRows.length}
                {Array.isArray(preview.all_row_numbers) ? ` of ${preview.all_row_numbers.length}` : ""} selected)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedRows(
                      Array.isArray(preview.all_row_numbers)
                        ? preview.all_row_numbers.map((n: any) => Number(n))
                        : (preview.sample_rows || []).map((r: any) => Number(r.sourceRowNumber))
                    )
                  }
                  className="text-blue-300 hover:underline"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedRows([])}
                  className="text-slate-400 hover:underline"
                >
                  Deselect All
                </button>
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto border border-white/10 rounded-lg">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-900 text-slate-400">
                  <tr>
                    <th className="p-1.5 w-8">Pick</th>
                    <th className="p-1.5">Row</th>
                    <th className="p-1.5">Business</th>
                    <th className="p-1.5">Raw Phone</th>
                    <th className="p-1.5">Normalized E.164</th>
                    <th className="p-1.5">Validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {(preview.sample_rows || []).map((r: any) => {
                    const rowNum = Number(r.sourceRowNumber);
                    const checked = selectedRows.includes(rowNum);
                    return (
                      <tr key={rowNum} className="hover:bg-white/[0.03]">
                        <td className="p-1.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setSelectedRows((prev) =>
                                e.target.checked ? Array.from(new Set([...prev, rowNum])) : prev.filter((x) => x !== rowNum)
                              )
                            }
                          />
                        </td>
                        <td className="p-1.5 text-slate-400">#{rowNum}</td>
                        <td className="p-1.5 text-slate-200">{r.businessName || "-"}</td>
                        <td className="p-1.5 font-mono text-slate-300">{r.originalPhone}</td>
                        <td className="p-1.5 font-mono text-emerald-300">{r.normalized?.normalizedE164 || "-"}</td>
                        <td className="p-1.5 text-slate-400">{r.normalized?.valid ? "Valid E.164" : r.normalized?.error}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex justify-between">
              <button type="button" onClick={() => void runPreview(colMap)} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-200 hover:bg-white/5">Re-Preview Column Mapping</button>
              <button type="button" onClick={() => void confirmImport()} disabled={busy === "import" || !colMap.phone || selectedRows.length === 0} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold disabled:opacity-50">
                {busy === "import" ? "Importing..." : `Confirm & Import ${selectedRows.length} Selected Row(s)`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function ContactDetailsDrawer({
  contactDetail,
  onClose,
  authHeaders,
  onUpdated,
  onError,
}: {
  contactDetail: { contact: any; business_relations: any[] } | null;
  onClose: () => void;
  authHeaders: (json?: boolean) => Record<string, string>;
  onUpdated: (updatedContact: any) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const c = contactDetail?.contact;
  const [bizName, setBizName] = useState(c?.business_name || "");
  const [email, setEmail] = useState(c?.email || "");
  const [website, setWebsite] = useState(c?.website || "");
  const [address, setAddress] = useState(c?.address || "");
  const [category, setCategory] = useState(c?.category || "");
  const [notes, setNotes] = useState(c?.notes || "");
  const [saving, setSaving] = useState(false);

  React.useEffect(() => {
    if (c) {
      setBizName(c.business_name || "");
      setEmail(c.email || "");
      setWebsite(c.website || "");
      setAddress(c.address || "");
      setCategory(c.category || "");
      setNotes(c.notes || "");
    }
  }, [c?.id]);

  if (!contactDetail || !c) return null;

  const saveEdit = async () => {
    setSaving(true);
    onError("");
    try {
      const res = await fetch("/api/admin/whatsapp-contacts", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          action: "update_contact",
          contact_id: c.id,
          business_name: bizName,
          email,
          website,
          address,
          category,
          notes,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { onError(data.detail || "Update failed"); return; }
      await onUpdated(data.contact);
    } catch (e: any) {
      onError(e?.message || "Update error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm">
      <div className="w-full max-w-2xl bg-slate-900 border-l border-white/15 h-full overflow-y-auto p-6 space-y-5 text-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-bold mb-1">
              {c.gtm_id}
            </span>
            <h3 className="text-lg font-bold text-white">{c.business_name || c.gtm_display_name}</h3>
            <p className="font-mono text-emerald-300 text-sm mt-0.5">{c.normalized_phone || c.raw_phone}</p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Clickable Action Links */}
        <div className="flex flex-wrap gap-2">
          {c.normalized_phone && (
            <a href={`https://wa.me/${String(c.normalized_phone).replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-xl bg-emerald-600/25 border border-emerald-500/40 text-emerald-200 font-semibold flex items-center gap-1.5">
              Open WhatsApp Chat <ExternalLink className="h-3 w-3" />
            </a>
          )}
          {c.website && (
            <a href={/^https?:\/\//i.test(c.website) ? c.website : `https://${c.website}`} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-slate-200 flex items-center gap-1.5">
              <Globe className="h-3 w-3 text-blue-400" /> Website <ExternalLink className="h-3 w-3" />
            </a>
          )}
          {c.email && (
            <a href={`mailto:${c.email}`} className="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-slate-200 flex items-center gap-1.5">
              <Mail className="h-3 w-3 text-amber-400" /> {c.email}
            </a>
          )}
          {c.google_maps_url && (
            <a href={c.google_maps_url} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-slate-200 flex items-center gap-1.5">
              <MapPin className="h-3 w-3 text-rose-400" /> Google Maps <ExternalLink className="h-3 w-3" />
            </a>
          )}
          {c.linkedin_url && (
            <a href={c.linkedin_url} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-slate-200 flex items-center gap-1.5">
              <Users className="h-3 w-3 text-sky-400" /> LinkedIn <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>

        {/* Editable Details (Preserves GTM ID Permanently) */}
        <div className="rounded-xl border border-white/10 bg-slate-950/60 p-4 space-y-3">
          <div className="font-bold text-slate-200 flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5 text-emerald-400" /> Contact Record Details (GTM ID locked: {c.gtm_id})
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="text-slate-400 block mb-1">Business Name</label>
              <input value={bizName} onChange={(e) => setBizName(e.target.value)} className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-slate-100" />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">Category</label>
              <input value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-slate-100" />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">Email</label>
              <input value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-slate-100" />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">Website</label>
              <input value={website} onChange={(e) => setWebsite(e.target.value)} className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-slate-100" />
            </div>
            <div className="sm:col-span-2">
              <label className="text-slate-400 block mb-1">Address</label>
              <input value={address} onChange={(e) => setAddress(e.target.value)} className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-slate-100" />
            </div>
            <div className="sm:col-span-2">
              <label className="text-slate-400 block mb-1">Owner Notes</label>
              <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-slate-100" />
            </div>
          </div>
          <button type="button" onClick={() => void saveEdit()} disabled={saving} className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold">
            {saving ? "Saving..." : "Save Contact Updates"}
          </button>
        </div>

        {/* All Related Businesses Sharing This Phone Number */}
        <div className="rounded-xl border border-white/10 bg-slate-950/60 p-4 space-y-2.5">
          <h4 className="font-bold text-amber-300">
            Associated Business Records & Source References ({contactDetail.business_relations.length})
          </h4>
          <div className="divide-y divide-white/10">
            {contactDetail.business_relations.map((rel) => (
              <div key={rel.id} className="py-2.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">{rel.business_name || "(Unnamed Business)"}</span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-300">
                    {rel.source_category} • {rel.source_table}:{rel.source_record_id}
                  </span>
                </div>
                <div className="text-slate-400">
                  {[rel.category, rel.city, rel.country, rel.address].filter(Boolean).join(" • ") || "-"}
                </div>
                <div className="flex flex-wrap gap-3 text-[11px]">
                  {rel.website && <a href={/^https?:\/\//i.test(rel.website) ? rel.website : `https://${rel.website}`} target="_blank" rel="noopener noreferrer" className="text-blue-300 underline">{rel.website}</a>}
                  {rel.email && <span className="text-emerald-300">{rel.email}</span>}
                  {rel.google_maps_url && <a href={rel.google_maps_url} target="_blank" rel="noopener noreferrer" className="text-rose-300 underline">Google Maps Listing</a>}
                  {rel.linkedin_url && <a href={rel.linkedin_url} target="_blank" rel="noopener noreferrer" className="text-sky-300 underline">LinkedIn URL</a>}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
