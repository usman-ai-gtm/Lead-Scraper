"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import * as XLSX from "xlsx";
import { useAuth } from "@/lib/auth-context";
import { ENRICHMENT_FILTERS, EnrichmentFilterKey } from "@/lib/enrichment-filters";
import {
  Mail, Send, CheckCircle2, AlertCircle, RefreshCw,
  Eye, Sparkles, Shield, User, Building2, Check, X,
  Clock, AlertTriangle, ArrowRight, Ban, Filter, FileText,
  Plus, Trash2, BookmarkPlus, Upload, ChevronDown, ChevronUp
} from "lucide-react";
import { ChatGptVoiceFallback } from "@/components/voice/ChatGptVoiceFallback";
import { OUTREACH_LANGUAGES, COLD_EMAIL_CHATGPT_INSTRUCTION } from "@/lib/business-profile-constants";

interface LeadItem {
  id: number;
  business_name: string;
  contact_name?: string;
  email: string;
  phone?: string;
  city?: string;
  country?: string;
  industry?: string;
  website?: string;
  snippet?: string;
  linkedin_url?: string;
  google_maps_url?: string;
  crm_stage?: string;
  personalized_subject?: string;
  personalized_body?: string;
  personalization_status?: string;
  source_origin?: "WORKSPACE" | "IMPORTED";
}

function hasValidLeadEmail(lead: Partial<LeadItem>): boolean {
  const e = String(lead.email || "").trim().toLowerCase();
  if (!e || e === "not found" || e === "missing" || e === "n/a") return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
}

function hasLeadPhone(lead: Partial<LeadItem>): boolean {
  const p = String(lead.phone || "").replace(/[^0-9]/g, "");
  return p.length >= 6;
}

function hasLeadWebsite(lead: Partial<LeadItem>): boolean {
  const w = String(lead.website || "").trim().toLowerCase();
  return Boolean(w && w !== "not found" && w !== "missing" && w !== "n/a" && (w.includes(".") || w.startsWith("http")));
}

function isEmailEligible(lead: LeadItem): boolean {
  return hasValidLeadEmail(lead) && lead.crm_stage !== "DO NOT CONTACT";
}

function matchesContactFilter(lead: LeadItem, f: EnrichmentFilterKey): boolean {
  const he = hasValidLeadEmail(lead);
  const hp = hasLeadPhone(lead);
  const hw = hasLeadWebsite(lead);
  switch (f) {
    case "only_email":
      return he;
    case "only_phone":
      return hp;
    case "only_website":
      return hw;
    case "phone_email":
      return hp && he;
    case "phone_website":
      return hp && hw;
    case "email_website":
      return he && hw;
    case "phone_email_website":
      return hp && he && hw;
    case "no_contact":
      return !hp && !he && !hw;
    default:
      return true;
  }
}

interface OutreachRecord {
  id: number;
  lead_id?: number | null;
  recipient_email: string;
  recipient_name: string;
  sender_email?: string;
  subject: string;
  body?: string;
  outreach_status: string;
  gmail_message_id?: string;
  followup_notes?: string;
  sent_at: string;
}

function ColdEmailContent() {
  const { user, isLocked } = useAuth();

  // State
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [importedLeads, setImportedLeads] = useState<LeadItem[]>([]);
  const [importedFilename, setImportedFilename] = useState<string>("");
  const [sourceTab, setSourceTab] = useState<"ALL" | "WORKSPACE" | "IMPORTED">("ALL");
  const [contactFilter, setContactFilter] = useState<EnrichmentFilterKey>("all");
  const [useImportedCopyWhenAvailable, setUseImportedCopyWhenAvailable] = useState<boolean>(true);
  const [showTemplateTools, setShowTemplateTools] = useState<boolean>(false);
  const [selectedLeadIds, setSelectedLeadIds] = useState<number[]>([]);
  const [loadingLeads, setLoadingLeads] = useState(true);

  // Sender & Daily Quota state
  const [senderAccount, setSenderAccount] = useState<any | null>(null);
  const [allAccounts, setAllAccounts] = useState<any[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>("");
  const [isGmailConnected, setIsGmailConnected] = useState(false);
  const [checkingSender, setCheckingSender] = useState(true);
  const [dailyQuota, setDailyQuota] = useState<number>(10);
  const [sentTodayUtc, setSentTodayUtc] = useState<number>(0);
  const [quotaTimezoneNote, setQuotaTimezoneNote] = useState<string>("UTC (00:00 UTC daily)");
  const [delaySeconds, setDelaySeconds] = useState<number>(2);
  const [allowDuplicateSend, setAllowDuplicateSend] = useState<boolean>(false);
  const [includeOptOutFooter, setIncludeOptOutFooter] = useState<boolean>(true);
  const [suppressions, setSuppressions] = useState<any[]>([]);
  const [newSuppressEmail, setNewSuppressEmail] = useState<string>("");

  // Email form & templates
  const [subject, setSubject] = useState("Exploring collaboration with {{business_name}}");
  const [bodyText, setBodyText] = useState(
    "Hi {{contact_name}},\n\nI came across {{business_name}} and was impressed by your work in {{city}}. At USMAN AI GTM, we help companies in the {{industry}} space discover verified B2B growth opportunities.\n\nWould you be open to a brief 10-minute introductory conversation next week?\n\nBest regards,\n{{sender_name}}\nUSMAN AI GTM"
  );
  const [templates, setTemplates] = useState<any[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");
  const [loadingTemplates, setLoadingTemplates] = useState<boolean>(true);
  const [saveModalOpen, setSaveModalOpen] = useState<boolean>(false);
  const [newTemplateName, setNewTemplateName] = useState<string>("");
  const [savingTemplate, setSavingTemplate] = useState<boolean>(false);

  // Generation with Business Profile & Personalized Assistant
  const [aiGenerating, setAiGenerating] = useState(false);
  const [assistantInstruction, setAssistantInstruction] = useState("");
  const [outputLanguage, setOutputLanguage] = useState("Auto");
  const [emailTone, setEmailTone] = useState<"Professional" | "Friendly" | "Concise">("Professional");

  // Modals & previews
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);

  // Sending process
  const [isSending, setIsSending] = useState(false);
  const [sendProgress, setSendProgress] = useState({ current: 0, total: 0, sent: 0, failed: 0 });
  const [retryingId, setRetryingId] = useState<number | null>(null);

  // Sending history
  const [history, setHistory] = useState<OutreachRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyFilter, setHistoryFilter] = useState("ALL");

  // Notifications & Sheet Import Summary
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [toastType, setToastType] = useState<"success" | "error" | "info">("info");
  const [importStats, setImportStats] = useState<{
    totalRows: number;
    validUnique: number;
    duplicatesRemoved: number;
    missingEmail: number;
    invalidEmail: number;
    detectedColumns: string[];
  } | null>(null);
  const [rawImportHeaders, setRawImportHeaders] = useState<string[]>([]);
  const [rawImportRows, setRawImportRows] = useState<Array<Record<string, any>>>([]);
  const [colMap, setColMap] = useState<{
    business: string;
    email: string;
    website: string;
    phone: string;
    contact: string;
    industry: string;
    city: string;
  }>({ business: "", email: "", website: "", phone: "", contact: "", industry: "", city: "" });
  const [showColMapper, setShowColMapper] = useState(false);

  // Signatures & Per-Lead Personalization
  const [signatures, setSignatures] = useState<any[]>([]);
  const [selectedSignatureId, setSelectedSignatureId] = useState<string>("");
  const [customSignatureText, setCustomSignatureText] = useState<string>("");
  const [personalizingBatch, setPersonalizingBatch] = useState<boolean>(false);

  const getAuthHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (typeof window !== "undefined") {
      const token = localStorage.getItem("usman_gtm_token");
      if (token && token !== "null" && token !== "undefined") headers["Authorization"] = `Bearer ${token}`;
    }
    return headers;
  };

  // 1. Fetch connected Gmail sender status & authoritative daily plan limits
  const fetchSenderStatus = async () => {
    setCheckingSender(true);
    try {
      const res = await fetch("/api/integrations/gmail/status", {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      const data = await res.json();
      if (typeof data?.daily_quota === "number") setDailyQuota(data.daily_quota);
      if (typeof data?.emails_sent_today === "number") setSentTodayUtc(data.emails_sent_today);
      if (data?.quota_reset_timezone) setQuotaTimezoneNote(data.quota_reset_timezone);

      if (data && data.status_code === "CONNECTED" && (data.account || (data.accounts && data.accounts.length > 0))) {
        const accts = data.accounts || (data.account ? [data.account] : []);
        const connectedList = accts.filter((a: any) => !a.health_status || a.health_status === "CONNECTED");
        setIsGmailConnected(connectedList.length > 0);
        setSenderAccount(connectedList[0] || data.account || accts[0]);
        setAllAccounts(connectedList.length > 0 ? connectedList : accts);
        setSelectedAccountId((prev) => {
          if (prev && connectedList.some((a: any) => String(a.id) === prev)) return prev;
          return connectedList[0]?.id ? String(connectedList[0].id) : "";
        });
      } else {
        setIsGmailConnected(false);
        setSenderAccount(null);
        setAllAccounts([]);
        setSelectedAccountId("");
      }
    } catch {
      setIsGmailConnected(false);
    } finally {
      setCheckingSender(false);
    }
  };

  // 2. Fetch saved leads for this workspace (keep contact metadata intact; sending enforces valid email)
  const fetchLeads = async () => {
    setLoadingLeads(true);
    try {
      const res = await fetch("/api/leads?page_size=200", {
        headers: getAuthHeaders(),
      });
      const data = await res.json();
      const list: LeadItem[] = (data.leads || (Array.isArray(data) ? data : [])).map((l: any) => ({
        ...l,
        email: String(l.email || "").trim(),
        phone: String(l.phone || l.normalized_phone || "").trim(),
        website: String(l.website || "").trim(),
        personalized_subject: String(l.personalized_email_subject || l.personalized_subject || "").trim(),
        personalized_body: String(l.personalized_email_body || l.personalized_body || "").trim(),
        source_origin: "WORKSPACE" as const,
      }));
      setLeads(list);
    } catch (err) {
      console.warn("Could not load leads", err);
    } finally {
      setLoadingLeads(false);
    }
  };

  const parseRowsWithMapping = (
    rawRows: Array<Record<string, any>>,
    mapping: { business: string; email: string; website: string; phone: string; contact: string; industry: string; city: string },
    filename: string,
    allHeaders: string[]
  ) => {
    const parsed: LeadItem[] = [];
    const seenEmails = new Set<string>();
    let duplicatesRemoved = 0;
    let missingEmail = 0;
    let invalidEmail = 0;
    let rowSeq = 1;

    for (const r of rawRows) {
      const getVal = (col: string) => (col && r[col] !== undefined ? String(r[col] ?? "").trim() : "");
      const norm: Record<string, string> = {};
      for (const [k, v] of Object.entries(r)) {
        norm[k.toLowerCase().replace(/[^a-z0-9]/g, "")] = String(v ?? "").trim();
      }

      const businessName =
        getVal(mapping.business) ||
        norm.businessname ||
        norm.companyname ||
        norm.organizationname ||
        norm.currentcompany ||
        norm.company ||
        norm.fullname ||
        norm.name ||
        "";
      const contactName =
        getVal(mapping.contact) ||
        norm.contactname ||
        norm.fullname ||
        [norm.firstname, norm.lastname].filter(Boolean).join(" ") ||
        "";
      const emailRaw =
        getVal(mapping.email) ||
        norm.email ||
        norm.workemail ||
        norm.primaryemail ||
        norm.businessemail ||
        norm.email1value ||
        norm.contactemail ||
        norm.emailaddress ||
        "";
      const email = emailRaw.trim();
      const phone = getVal(mapping.phone) || norm.normalizedphone || norm.phonenumber || norm.phone1value || norm.phone || "";
      const website = getVal(mapping.website) || norm.website || norm.companywebsite || norm.publicbusinesswebsite || norm.websiteurl || norm.domain || "";
      if (!businessName && !email && !phone && !website) continue;

      if (!email || /^(not found|missing|n\/a|-)$/i.test(email)) {
        missingEmail++;
      } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(email)) {
        invalidEmail++;
      } else {
        const lowerEmail = email.toLowerCase();
        if (seenEmails.has(lowerEmail)) {
          duplicatesRemoved++;
          continue;
        }
        seenEmails.add(lowerEmail);
      }

      const personalizedSubject = norm.personalizedsubject || norm.subject || norm.emailsubject || "";
      const personalizedBody = norm.personalizedemailbody || norm.personalizedbody || norm.emailbody || norm.message || "";

      parsed.push({
        id: -(100000 + rowSeq++),
        business_name: businessName || contactName || email || website || "Imported Business",
        contact_name: contactName || undefined,
        email,
        phone,
        website,
        city: getVal(mapping.city) || norm.city || norm.location || "",
        country: norm.country || "",
        industry: getVal(mapping.industry) || norm.originalkeyword || norm.keyword || norm.businesscategory || norm.industry || norm.headline || "",
        snippet: norm.about || norm.headline || norm.description || norm.reviewsummary || "",
        linkedin_url: norm.linkedinprofileurl || norm.linkedinurl || norm.profileurl || "",
        google_maps_url: norm.googlemapsurl || norm.mapsurl || "",
        personalized_subject: personalizedSubject,
        personalized_body: personalizedBody,
        source_origin: "IMPORTED",
      });
    }

    setImportedLeads(parsed);
    setImportedFilename(filename);
    setSourceTab("IMPORTED");
    const eligibleIds = parsed.filter((l) => isEmailEligible(l)).map((l) => l.id);
    setSelectedLeadIds(eligibleIds);
    const hasDrafts = parsed.some((l) => Boolean(l.personalized_subject && l.personalized_body));
    if (hasDrafts) setUseImportedCopyWhenAvailable(true);
    setImportStats({
      totalRows: rawRows.length,
      validUnique: eligibleIds.length,
      duplicatesRemoved,
      missingEmail,
      invalidEmail,
      detectedColumns: allHeaders.slice(0, 12),
    });
    setToastType("success");
    setToastMsg(
      `Imported ${parsed.length} rows from "${filename}": ${eligibleIds.length} valid unique emails, ${duplicatesRemoved} duplicate(s) removed, ${missingEmail} missing email, ${invalidEmail} invalid email.`
    );
  };

  const handleUploadSheet = async (file: File | null) => {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const combinedRaw: Array<Record<string, any>> = [];
      let firstHeaders: string[] = [];

      for (const sheetName of wb.SheetNames) {
        if (sheetName.toLowerCase().includes("summary") || sheetName.toLowerCase().includes("error")) continue;
        const ws = wb.Sheets[sheetName];
        if (!ws) continue;
        const rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(ws, { defval: "" });
        if (rawRows.length > 0 && firstHeaders.length === 0) {
          firstHeaders = Object.keys(rawRows[0]);
        }
        combinedRaw.push(...rawRows);
      }

      if (combinedRaw.length === 0) {
        setToastType("error");
        setToastMsg("No valid rows found in the uploaded XLSX/CSV file.");
        return;
      }

      const pickCol = (patterns: RegExp[]) => {
        for (const p of patterns) {
          const hit = firstHeaders.find((h) => p.test(h.trim()));
          if (hit) return hit;
        }
        return "";
      };

      const detected = {
        business: pickCol([/^business[\s_-]*name$/i, /^company([\s_-]*name)?$/i, /^organization[\s_-]*name$/i, /^current[\s_-]*company$/i, /^full[\s_-]*name$/i, /^name$/i]),
        email: pickCol([/^email$/i, /^work[\s_-]*email$/i, /^business[\s_-]*email$/i, /^primary[\s_-]*email$/i, /^email\s*1\s*-\s*value$/i, /email/i]),
        website: pickCol([/^website$/i, /^company[\s_-]*website$/i, /^public[\s_-]*business[\s_-]*website$/i, /^domain$/i, /website/i]),
        phone: pickCol([/^normalized[\s_-]*phone$/i, /^phone[\s_-]*number$/i, /^phone\s*1\s*-\s*value$/i, /^phone$/i, /phone/i]),
        contact: pickCol([/^contact[\s_-]*person$/i, /^contact[\s_-]*name$/i, /^full[\s_-]*name$/i, /^first[\s_-]*name$/i]),
        industry: pickCol([/^business[\s_-]*category$/i, /^industry$/i, /^original[\s_-]*keyword$/i, /^keyword$/i, /^headline$/i]),
        city: pickCol([/^city$/i, /^location$/i]),
      };

      setRawImportHeaders(firstHeaders);
      setRawImportRows(combinedRaw);
      setColMap(detected);
      parseRowsWithMapping(combinedRaw, detected, file.name, firstHeaders);
    } catch (e: any) {
      setToastType("error");
      setToastMsg(e?.message || "Failed to parse uploaded XLSX/CSV file.");
    }
  };

  // 3. Fetch sending history from Neon PostgreSQL
  const fetchHistory = async () => {
    setLoadingHistory(true);
    try {
      const res = await fetch(`/api/outreach/records?status=${historyFilter}`, {
        headers: getAuthHeaders(),
      });
      const data = await res.json();
      setHistory(data.records || []);
    } catch {
      setHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  };

  // 4. Fetch email template library
  const fetchTemplates = async () => {
    setLoadingTemplates(true);
    try {
      const res = await fetch("/api/outreach/templates", {
        headers: getAuthHeaders(),
      });
      const data = await res.json();
      if (data && Array.isArray(data.templates)) {
        setTemplates(data.templates);
        if (!selectedTemplateId && data.templates.length > 0) {
          const first = data.templates[0];
          setSelectedTemplateId(String(first.id));
          setSubject(first.subject);
          setBodyText(first.body);
        }
      }
    } catch (err) {
      console.warn("Could not load email templates", err);
    } finally {
      setLoadingTemplates(false);
    }
  };

  const fetchSuppressions = async () => {
    try {
      const res = await fetch("/api/outreach/suppressions", { headers: getAuthHeaders() });
      const data = await res.json().catch(() => ({}));
      if (Array.isArray(data?.suppressions)) setSuppressions(data.suppressions);
    } catch {}
  };

  const fetchSignatures = async () => {
    try {
      const res = await fetch("/api/signatures", { headers: getAuthHeaders() });
      const data = await res.json().catch(() => ({}));
      const list = Array.isArray(data?.signatures) ? data.signatures : [];
      setSignatures(list);
      const def = list.find((s: any) => s.is_default) || list[0];
      if (def) {
        setSelectedSignatureId(String(def.id));
        const textSig = [
          def.full_name,
          [def.job_title, def.company_name].filter(Boolean).join(" | "),
          def.phone ? `Tel: ${def.phone}` : "",
          def.website || "",
        ]
          .filter(Boolean)
          .join("\n");
        setCustomSignatureText(def.plain_text || textSig || "");
      }
    } catch {}
  };

  useEffect(() => {
    fetchSenderStatus();
    fetchLeads();
    fetchHistory();
    fetchTemplates();
    fetchSuppressions();
    fetchSignatures();
    // Auto-load persistent cross-search selections
    fetch("/api/selections", { headers: getAuthHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.selected_lead_ids) && d.selected_lead_ids.length > 0) {
          setSelectedLeadIds(d.selected_lead_ids);
        }
      })
      .catch(() => {});
  }, [historyFilter]);

  const handleAddSuppression = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSuppressEmail.trim().includes("@")) return;
    try {
      const res = await fetch("/api/outreach/suppressions", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ email: newSuppressEmail.trim(), reason: "OPT_OUT_REQUESTED" }),
      });
      if (res.ok) {
        setNewSuppressEmail("");
        await fetchSuppressions();
        setToastType("info");
        setToastMsg("Recipient added to workspace opt-out / suppression list.");
      }
    } catch {}
  };

  const handleSelectTemplate = (idStr: string) => {
    setSelectedTemplateId(idStr);
    const t = templates.find((item) => String(item.id) === idStr);
    if (t) {
      setSubject(t.subject);
      setBodyText(t.body);
    }
  };

  const handleSaveCustomTemplate = async () => {
    if (!newTemplateName.trim()) {
      alert("Please enter a name for your custom template.");
      return;
    }
    setSavingTemplate(true);
    try {
      const res = await fetch("/api/outreach/templates", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          name: newTemplateName.trim(),
          subject,
          body: bodyText,
          category: "CUSTOM",
        }),
      });
      const data = await res.json();
      if (res.ok && data.template) {
        setToastType("success");
        setToastMsg(`Template "${newTemplateName}" saved successfully.`);
        setSaveModalOpen(false);
        setNewTemplateName("");
        await fetchTemplates();
        setSelectedTemplateId(String(data.template.id));
      } else {
        alert(data.error || "Failed to save template.");
      }
    } catch (err: any) {
      alert("Error saving template: " + err.message);
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async () => {
    const cur = templates.find((t) => String(t.id) === selectedTemplateId);
    if (!cur || cur.is_default) {
      alert("Default system templates cannot be deleted.");
      return;
    }
    if (!confirm(`Are you sure you want to delete "${cur.name}"?`)) return;

    try {
      const res = await fetch(`/api/outreach/templates?id=${cur.id}`, {
        method: "DELETE",
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        setToastType("info");
        setToastMsg(`Template "${cur.name}" deleted.`);
        await fetchTemplates();
      }
    } catch (err: any) {
      alert("Error deleting template: " + err.message);
    }
  };

  // Insert personalization variable
  const insertVariable = (tag: string) => {
    setBodyText((prev) => prev + " " + tag);
  };

  const combinedPool: LeadItem[] =
    sourceTab === "WORKSPACE"
      ? leads
      : sourceTab === "IMPORTED"
      ? importedLeads
      : [...importedLeads, ...leads];
  const filteredPool = combinedPool.filter((l) => matchesContactFilter(l, contactFilter));
  const eligibleFiltered = filteredPool.filter((l) => isEmailEligible(l));

  // Toggle selection (strictly enforce email-sending eligibility)
  const toggleSelectLead = (lead: LeadItem) => {
    if (!isEmailEligible(lead)) return;
    setSelectedLeadIds((prev) =>
      prev.includes(lead.id) ? prev.filter((item) => item !== lead.id) : [...prev, lead.id]
    );
  };

  const selectAllValid = () => {
    const selectable = eligibleFiltered.map((l) => l.id);
    if (selectable.length > 0 && selectable.every((id) => selectedLeadIds.includes(id))) {
      setSelectedLeadIds((prev) => prev.filter((id) => !selectable.includes(id)));
    } else {
      setSelectedLeadIds((prev) => Array.from(new Set([...prev, ...selectable])));
    }
  };

  // Render personalized template for a specific lead (never fabricates personal name from business title)
  const renderTemplate = (text: string, lead: LeadItem) => {
    const businessName = lead.business_name || "your company";
    const contactName = (lead.contact_name || "").trim();
    const firstName = contactName ? contactName.split(/\s+/)[0] : "there";
    const senderName = senderAccount?.sender_name || user?.full_name || "Our Team";
    const serviceName = "B2B Growth & Lead Solutions";

    let rendered = text
      .replace(/\{\{first_name\}\}/gi, firstName)
      .replace(/\{\{business_name\}\}/gi, businessName)
      .replace(/\{\{company_name\}\}/gi, businessName)
      .replace(/\{\{contact_name\}\}/gi, contactName || "there")
      .replace(/\{\{city\}\}/gi, lead.city || "your area")
      .replace(/\{\{country\}\}/gi, lead.country || "")
      .replace(/\{\{industry\}\}/gi, lead.industry || "your sector")
      .replace(/\{\{website\}\}/gi, lead.website || "")
      .replace(/\{\{service_name\}\}/gi, serviceName)
      .replace(/\{\{sender_name\}\}/gi, senderName);

    rendered = rendered
      .replace(/\{\{[^}]+\}\}/g, "")
      .replace(/\[(?:Business Name|Contact Name|Name|Your Name|Company Name|Sender Name|Title|Service Name)\]/gi, "");

    return rendered.trim();
  };

  const resolveSubjectAndBodyForLead = (lead: LeadItem): { subject: string; body: string } => {
    const base =
      useImportedCopyWhenAvailable && lead.personalized_subject && lead.personalized_body
        ? {
            subject: lead.personalized_subject.trim(),
            body: lead.personalized_body.trim(),
          }
        : {
            subject: renderTemplate(subject, lead),
            body: renderTemplate(bodyText, lead),
          };
    const sigBlock = customSignatureText.trim();
    if (sigBlock && !base.body.includes(sigBlock)) {
      return { subject: base.subject, body: `${base.body}\n\n${sigBlock}` };
    }
    return base;
  };

  const handlePersonalizeSelectedLeads = async () => {
    if (isLocked) {
      alert("Account locked. Please complete subscription activation first.");
      return;
    }
    const targets = combinedPool.filter((l) => selectedLeadIds.includes(l.id) && isEmailEligible(l)).slice(0, 25);
    if (targets.length === 0) {
      setToastType("info");
      setToastMsg("Select at least one valid email-eligible lead first.");
      return;
    }
    setPersonalizingBatch(true);
    setToastMsg(null);
    try {
      const wsIds = targets.filter((t) => t.id > 0).map((t) => t.id);
      const inline = targets.map((t) => ({
        id: t.id > 0 ? t.id : undefined,
        business_name: t.business_name,
        email: t.email,
        website: t.website,
        city: t.city,
        country: t.country,
        industry: t.industry,
        snippet: t.snippet,
        contact_name: t.contact_name,
      }));
      const res = await fetch("/api/leads/personalize", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          ...(wsIds.length > 0 && wsIds.length === targets.length ? { lead_ids: wsIds } : { leads: inline }),
          output_language: outputLanguage,
          tone: emailTone,
          instruction: assistantInstruction.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToastType("error");
        setToastMsg(data?.error || data?.detail || "Per-lead AI personalization failed.");
        return;
      }
      const results: any[] = Array.isArray(data?.results) ? data.results : [];
      const applyDrafts = (arr: LeadItem[]) =>
        arr.map((item) => {
          const hit = results.find(
            (r) =>
              (r.lead_id && item.id > 0 && Number(r.lead_id) === item.id) ||
              (r.email && item.email && String(r.email).toLowerCase() === item.email.toLowerCase())
          );
          if (!hit) return item;
          return {
            ...item,
            personalized_subject: hit.personalized_subject || item.personalized_subject,
            personalized_body: hit.personalized_body || item.personalized_body,
            personalization_status: hit.personalization_status || "Generated",
          };
        });
      setLeads((prev) => applyDrafts(prev));
      setImportedLeads((prev) => applyDrafts(prev));
      setUseImportedCopyWhenAvailable(true);
      setToastType("success");
      setToastMsg(
        `Generated individualized AI drafts for ${results.length} selected lead(s) grounded in each company's real data.`
      );
    } catch (e: any) {
      setToastType("error");
      setToastMsg(e?.message || "Failed to personalize selected leads.");
    } finally {
      setPersonalizingBatch(false);
    }
  };

  // Generate personalized email draft using Business Profile + pasted instruction & auto-save template to customer workspace
  const handlePersonalizedDraft = async () => {
    if (isLocked) {
      alert("Your account is currently locked. Please complete payment and contact the Owner for activation. Your premium access will begin after approval.");
      return;
    }
    const firstSelected = combinedPool.find((l) => selectedLeadIds.includes(l.id)) || combinedPool[0] || null;
    const effectiveInstruction = assistantInstruction.trim();

    if (!firstSelected && !effectiveInstruction) {
      setToastType("info");
      setToastMsg("Please paste instructions from ChatGPT (or describe the email you want), or select a lead first.");
      return;
    }

    const activeTpl = templates.find((t) => String(t.id) === selectedTemplateId);

    setAiGenerating(true);
    setToastMsg(null);
    try {
      const res = await fetch("/api/outreach/generate-email", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          lead: firstSelected || undefined,
          template_mode: !firstSelected || Boolean(effectiveInstruction),
          instruction: effectiveInstruction || undefined,
          template_name: activeTpl?.name,
          output_language: outputLanguage,
          tone: emailTone,
          sender: {
            sender_name: senderAccount?.sender_name || user?.full_name || "Outreach Team",
            company_name: user?.company || "Our Company",
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      const draftObj = data?.draft || data?.email_draft;
      const generatedSubject = String(draftObj?.subject || "").trim();
      const generatedCoreBody = String(draftObj?.body || "").trim();

      if (!res.ok || !draftObj || !generatedSubject || !generatedCoreBody) {
        setToastType("error");
        setToastMsg(data?.error || "Failed to generate personalized email template. Nothing was saved.");
        return;
      }

      if (draftObj.recognized_instruction && !effectiveInstruction) {
        setAssistantInstruction(String(draftObj.recognized_instruction));
      }

      const composedBody = `${draftObj.greeting || "Hi {{contact_name}},"}

${generatedCoreBody}

${draftObj.call_to_action || ""}

${draftObj.signature || "Best regards,\n{{sender_name}}"}`
        .replace(/\n{3,}/g, "\n\n")
        .trim();

      setSubject(generatedSubject);
      setBodyText(composedBody);

      // Automatically save generated template cleanly to the customer's workspace library (without overwriting other templates)
      const topicSeed = (effectiveInstruction || generatedSubject || "AI Campaign")
        .replace(/[\r\n]+/g, " ")
        .trim()
        .slice(0, 34);
      const timeLabel = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      const uniqueTemplateName = `AI Template: ${topicSeed} (${timeLabel})`;

      const saveRes = await fetch("/api/outreach/templates", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          name: uniqueTemplateName,
          subject: generatedSubject,
          body: composedBody,
          category: "CUSTOM",
        }),
      });
      const saveData = await saveRes.json().catch(() => ({}));

      if (saveRes.ok && saveData?.template?.id) {
        await fetchTemplates();
        setSelectedTemplateId(String(saveData.template.id));
        setToastType("success");
        setToastMsg(
          `${
            data.used_business_profile
              ? "Personalized template generated using your saved Business Profile"
              : "Personalized template generated"
          } and saved as "${uniqueTemplateName}" to Workspace #${user?.workspace_id || 1}.`
        );
      } else {
        setToastType("info");
        setToastMsg(
          `Template generated in editor, but automatic library save failed (${saveData?.error || "DB save error"}). Please click "Save Template" to retry.`
        );
      }
    } catch (err: any) {
      setToastType("error");
      setToastMsg("Error generating email: " + (err?.message || "Unknown error"));
    } finally {
      setAiGenerating(false);
    }
  };

  // Send test email to user
  const handleSendTest = async () => {
    if (isLocked) {
      alert("Your account is currently locked. Please complete payment and contact the Owner for activation. Your premium access will begin after approval.");
      return;
    }
    if (!isGmailConnected) {
      alert("Please connect your Gmail account first in Email Accounts.");
      return;
    }
    const targetEmail = senderAccount?.sender_email || user?.email;
    if (!targetEmail) return;

    try {
      const sampleLead = leads[0] || {
        id: 0,
        business_name: "Sample Company Ltd",
        city: "New York",
        industry: "Commercial",
        email: targetEmail,
      };

      const res = await fetch("/api/integrations/gmail/send", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          recipient_email: targetEmail,
          recipient_name: "Test Recipient",
          subject: "[TEST] " + renderTemplate(subject, sampleLead),
          body: renderTemplate(bodyText, sampleLead),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setToastType("success");
        setToastMsg(`Test email sent to ${targetEmail} (Message ID: ${data.message_id || "OK"})`);
      } else {
        setToastType("error");
        setToastMsg(data.error || data.detail || "Failed to send test email.");
      }
    } catch (err: any) {
      setToastType("error");
      setToastMsg("Error: " + err.message);
    }
  };

  // Start sending to selected recipients
  const handleStartSending = async () => {
    if (isLocked) {
      alert("Your account is currently locked. Please complete payment and contact the Owner for activation. Your premium access will begin after approval.");
      return;
    }
    if (selectedLeadIds.length === 0) {
      alert("Please select at least one recipient lead.");
      return;
    }
    if (!isGmailConnected) {
      alert("No active Gmail account connected. Please connect your Gmail account first.");
      return;
    }

    setConfirmModalOpen(false);
    setIsSending(true);
    setSendProgress({ current: 0, total: selectedLeadIds.length, sent: 0, failed: 0 });

    let successCount = 0;
    let failCount = 0;
    let stopReason = "";

    const targetLeads = combinedPool.filter(
      (l) => selectedLeadIds.includes(l.id) && isEmailEligible(l)
    );
    const safeDelayMs = Math.max(1, Math.min(30, delaySeconds)) * 1000;

    for (let i = 0; i < targetLeads.length; i++) {
      const lead = targetLeads[i];
      setSendProgress({ current: i + 1, total: targetLeads.length, sent: successCount, failed: failCount });

      if (!isEmailEligible(lead)) {
        failCount++;
        continue;
      }

      const optOutNote = includeOptOutFooter
        ? "\n\n---\nIf you prefer not to receive further emails, reply 'Unsubscribe' and we will opt you out immediately."
        : "";
      const resolved = resolveSubjectAndBodyForLead(lead);
      const personalizedSubject = resolved.subject;
      const personalizedBody = resolved.body + optOutNote;

      try {
        const res = await fetch("/api/integrations/gmail/send", {
          method: "POST",
          credentials: "include",
          headers: getAuthHeaders(),
          body: JSON.stringify({
            lead_id: lead.id > 0 ? lead.id : undefined,
            recipient_email: lead.email,
            recipient_name: lead.business_name,
            subject: personalizedSubject,
            body: personalizedBody,
            allow_duplicate: allowDuplicateSend,
            account_id: selectedAccountId ? Number(selectedAccountId) : undefined,
          }),
        });

        const resData = await res.json().catch(() => ({}));
        if (res.ok) {
          successCount++;
        } else {
          failCount++;
          if (res.status === 429) {
            stopReason = resData.error || "Daily sending limit reached.";
            setSendProgress({ current: i + 1, total: targetLeads.length, sent: successCount, failed: failCount });
            break;
          }
        }
      } catch {
        failCount++;
      }

      setSendProgress({ current: i + 1, total: targetLeads.length, sent: successCount, failed: failCount });

      if (i < targetLeads.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, safeDelayMs));
      }
    }

    setIsSending(false);
    setToastType(stopReason ? "error" : successCount > 0 ? "success" : "error");
    setToastMsg(
      stopReason
        ? `${stopReason} Completed ${successCount} successful sends before stopping.`
        : `Outreach batch finished: ${successCount} sent successfully${failCount > 0 ? `, ${failCount} failed` : ""}.`
    );
    setSelectedLeadIds([]);
    await fetchSenderStatus();
    await fetchHistory();
  };

  const handleRetrySend = async (record: OutreachRecord) => {
    setRetryingId(record.id);
    try {
      const res = await fetch("/api/integrations/gmail/send", {
        method: "POST",
        credentials: "include",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          lead_id: record.lead_id || undefined,
          recipient_email: record.recipient_email,
          recipient_name: record.recipient_name || record.recipient_email,
          subject: record.subject,
          body: record.body || bodyText,
          allow_duplicate: true,
          account_id: selectedAccountId ? Number(selectedAccountId) : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setToastType("success");
        setToastMsg(`Retried successfully to ${record.recipient_email}!`);
      } else {
        setToastType("error");
        setToastMsg(data.error || "Retry send failed.");
      }
      await fetchSenderStatus();
      await fetchHistory();
    } catch (err: any) {
      setToastType("error");
      setToastMsg(err?.message || "Retry send error.");
    } finally {
      setRetryingId(null);
    }
  };

  const sampleFallbackLead: LeadItem = {
    id: 0,
    business_name: "Sample Prospect Co.",
    email: senderAccount?.sender_email || "contact@sampleprospect.com",
    city: "London",
    country: "United Kingdom",
    industry: "Commercial Services",
  };
  const previewLead =
    combinedPool.find((l) => selectedLeadIds.includes(l.id)) ||
    filteredPool[0] ||
    combinedPool[0] ||
    sampleFallbackLead;

  return (
    <div className="space-y-8 max-w-6xl mx-auto pb-16">
      {/* Toast Alert */}
      {toastMsg && (
        <div
          className={`p-4 rounded-xl border flex items-center justify-between gap-3 text-xs ${
            toastType === "success"
              ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-300"
              : toastType === "error"
              ? "bg-rose-500/10 border-rose-500/20 text-rose-300"
              : "bg-blue-500/10 border-blue-500/20 text-blue-300"
          }`}
        >
          <div className="flex items-center gap-2">
            {toastType === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{toastMsg}</span>
          </div>
          <button onClick={() => setToastMsg(null)} className="p-1 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs font-bold uppercase tracking-wider text-blue-400 bg-blue-500/10 px-2.5 py-0.5 rounded border border-blue-500/20">
              Cold Email Outreach
            </span>
            <span className="text-xs text-slate-500 font-mono">
              Workspace #{user?.workspace_id || 1} • Direct Gmail Dispatch
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            Send Targeted Business Outreach
          </h1>
          <p className="text-xs text-slate-400">
            Select qualified B2B leads, personalize your message, and send directly via authenticated Google Gmail API submission.
          </p>
        </div>

        {/* Sender Account Status Pill & Multiple Account Selector */}
        <div className="flex items-center gap-2">
          {checkingSender ? (
            <span className="text-xs text-slate-500">Checking mailboxes...</span>
          ) : isGmailConnected && allAccounts.length > 1 ? (
            <div className="flex items-center gap-2">
              <select
                value={selectedAccountId}
                onChange={(e) => {
                  setSelectedAccountId(e.target.value);
                  const chosen = allAccounts.find((a: any) => String(a.id) === e.target.value);
                  if (chosen) setSenderAccount(chosen);
                }}
                className="rounded-xl border border-emerald-500/30 bg-[#0e1628] px-3 py-1.5 text-xs font-semibold text-emerald-400 focus:outline-none"
              >
                {allAccounts.map((acc: any) => (
                  <option key={acc.id} value={acc.id}>
                    Sender: {acc.sender_email} ({sentTodayUtc}/{dailyQuota} plan UTC cap)
                  </option>
                ))}
              </select>
            </div>
          ) : isGmailConnected && senderAccount ? (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs">
              <Mail className="h-3.5 w-3.5" />
              <span className="font-semibold">{senderAccount.sender_email}</span>
              <span className="text-[10px] text-emerald-300 font-mono">
                ({sentTodayUtc}/{dailyQuota} UTC today)
              </span>
            </div>
          ) : (
            <Link
              href="/app/accounts"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs hover:bg-amber-500/20 transition-all"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>Connect Gmail Account</span>
            </Link>
          )}
        </div>
      </div>

      {/* TWO-COLUMN WORKFLOW: RECIPIENT SELECTION + COMPOSE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* LEFT COLUMN: RECIPIENT LEADS + DIRECT XLSX/CSV IMPORT + 8 CONTACT FILTERS (5 COLS) */}
        <div className="lg:col-span-5 rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-3.5">
          <div className="flex items-center justify-between pb-2.5 border-b border-white/[0.06]">
            <div>
              <h3 className="text-sm font-bold text-white">Recipients &amp; Sheet Import</h3>
              <p className="text-[11px] text-slate-400">
                {selectedLeadIds.length} send-ready • {filteredPool.length} shown ({eligibleFiltered.length} email-eligible)
              </p>
            </div>
            <button
              onClick={selectAllValid}
              className="text-xs font-semibold text-blue-400 hover:text-blue-300 transition-colors cursor-pointer"
            >
              {eligibleFiltered.length > 0 && eligibleFiltered.every((l) => selectedLeadIds.includes(l.id))
                ? "Deselect Shown"
                : "Select Eligible"}
            </button>
          </div>

          {/* Direct Upload XLSX / CSV */}
          <div className="rounded-xl border border-dashed border-white/15 bg-white/[0.02] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-200 flex items-center gap-1.5">
                <Upload className="h-3.5 w-3.5 text-emerald-400" />
                Upload Enrichment / Distributor / CSV Leads
              </span>
              {importedFilename && (
                <button
                  type="button"
                  onClick={() => {
                    setImportedLeads([]);
                    setImportedFilename("");
                    setSourceTab("WORKSPACE");
                  }}
                  className="text-[10px] text-rose-400 hover:underline cursor-pointer"
                >
                  Clear Import
                </button>
              )}
            </div>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleUploadSheet(e.target.files?.[0] || null)}
              className="w-full text-[11px] file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-[11px] file:font-bold file:bg-emerald-600 file:text-white hover:file:bg-emerald-500 cursor-pointer text-slate-400"
            />
            {importedFilename && (
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-emerald-300 font-mono">
                  <span className="truncate">Loaded: {importedFilename}</span>
                  <button
                    type="button"
                    onClick={() => setShowColMapper((v) => !v)}
                    className="text-blue-300 underline font-sans cursor-pointer"
                  >
                    {showColMapper ? "Hide Column Mapping" : "Map Columns"}
                  </button>
                </div>
                {importStats && (
                  <div className="grid grid-cols-4 gap-1 text-[10px] text-center">
                    <div className="rounded bg-black/30 px-1.5 py-1"><strong className="text-white block">{importStats.validUnique}</strong>Valid</div>
                    <div className="rounded bg-black/30 px-1.5 py-1"><strong className="text-amber-300 block">{importStats.duplicatesRemoved}</strong>Dupes</div>
                    <div className="rounded bg-black/30 px-1.5 py-1"><strong className="text-slate-400 block">{importStats.missingEmail}</strong>No Email</div>
                    <div className="rounded bg-black/30 px-1.5 py-1"><strong className="text-rose-300 block">{importStats.invalidEmail}</strong>Invalid</div>
                  </div>
                )}
                {showColMapper && rawImportHeaders.length > 0 && (
                  <div className="rounded-lg border border-white/10 bg-black/40 p-2.5 grid grid-cols-2 gap-2 text-[10px]">
                    {(["business", "email", "website", "phone", "contact", "city"] as const).map((fieldKey) => (
                      <div key={fieldKey}>
                        <label className="block text-slate-400 capitalize mb-0.5">{fieldKey} column</label>
                        <select
                          value={colMap[fieldKey]}
                          onChange={(e) => {
                            const updated = { ...colMap, [fieldKey]: e.target.value };
                            setColMap(updated);
                            parseRowsWithMapping(rawImportRows, updated, importedFilename, rawImportHeaders);
                          }}
                          className="w-full rounded border border-white/10 bg-[#0c1017] px-1.5 py-1 text-white"
                        >
                          <option value="">(Auto / None)</option>
                          {rawImportHeaders.map((h) => (
                            <option key={h} value={h}>{h}</option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Source Switch + 8 Contact Facet Filters */}
          <div className="flex items-center gap-1.5 text-[11px]">
            {(
              [
                { k: "ALL", label: `All (${leads.length + importedLeads.length})` },
                { k: "IMPORTED", label: `Imported (${importedLeads.length})` },
                { k: "WORKSPACE", label: `Workspace (${leads.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.k}
                type="button"
                onClick={() => setSourceTab(tab.k)}
                className={`px-2.5 py-1 rounded-lg border font-semibold cursor-pointer ${
                  sourceTab === tab.k
                    ? "border-blue-500/50 bg-blue-600/20 text-blue-200"
                    : "border-white/10 bg-white/[0.02] text-slate-400 hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <Filter className="h-3 w-3 text-blue-400" /> Contact Availability Filter (Display Only — Sending Requires Email)
            </label>
            <div className="flex flex-wrap gap-1">
              {ENRICHMENT_FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setContactFilter(f.key)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border cursor-pointer transition-colors ${
                    contactFilter === f.key
                      ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                      : "border-white/10 bg-white/[0.02] text-slate-400 hover:text-white"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {loadingLeads ? (
            <div className="py-12 text-center text-xs text-slate-500">Loading saved leads...</div>
          ) : filteredPool.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400 space-y-2">
              <Mail className="h-7 w-7 mx-auto text-slate-600" />
              <p className="font-semibold text-slate-300">No leads match this source / contact filter.</p>
              <Link href="/app/leads" className="text-blue-400 hover:underline">
                Find and save business leads or upload XLSX/CSV above &rarr;
              </Link>
            </div>
          ) : (
            <div className="max-h-[400px] overflow-y-auto space-y-2 pr-1">
              {filteredPool.map((lead) => {
                const isSelected = selectedLeadIds.includes(lead.id);
                const isDnc = lead.crm_stage === "DO NOT CONTACT";
                const eligible = isEmailEligible(lead);
                return (
                  <div
                    key={lead.id}
                    onClick={() => toggleSelectLead(lead)}
                    className={`p-3 rounded-xl border text-xs transition-all ${
                      !eligible
                        ? "opacity-60 bg-slate-950/60 border-white/[0.05] cursor-not-allowed"
                        : isSelected
                        ? "bg-blue-600/10 border-blue-500/40 text-white cursor-pointer"
                        : "bg-white/[0.02] border-white/[0.06] text-slate-300 hover:bg-white/[0.04] cursor-pointer"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={!eligible}
                          onChange={() => {}}
                          className="rounded border-white/20 text-blue-600 focus:ring-0"
                        />
                        <span className="font-bold text-white truncate max-w-[170px]">
                          {lead.business_name}
                        </span>
                      </div>
                      {isDnc ? (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-400 border border-rose-500/30 flex items-center gap-1 shrink-0">
                          <Ban className="h-2.5 w-2.5" />
                          <span>DO NOT CONTACT</span>
                        </span>
                      ) : !hasValidLeadEmail(lead) ? (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
                          No Email (Locked)
                        </span>
                      ) : lead.personalized_subject && lead.personalized_body ? (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                          Custom Draft Ready
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-500 font-mono shrink-0">
                          {lead.city || lead.country || ""}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 pl-6 text-[11px] text-slate-400 font-mono truncate">
                      {lead.email || (lead.phone ? `Phone: ${lead.phone}` : lead.website || "No email listed")}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: COMPOSE & PREVIEW (7 COLS) */}
        <div className="lg:col-span-7 rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-white/[0.06] flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">Compose &amp; Dispatch Outreach</h3>
              <p className="text-[11px] text-slate-400">
                Use per-row personalized drafts from your imported sheet OR compose one workspace message below.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setShowTemplateTools((v) => !v)}
                className="px-2.5 py-1.5 text-xs font-semibold text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 rounded-xl transition-all flex items-center gap-1 cursor-pointer"
              >
                {showTemplateTools ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                <span>AI &amp; Templates</span>
              </button>
              <button
                type="button"
                onClick={() => void handlePersonalizeSelectedLeads()}
                disabled={personalizingBatch || selectedLeadIds.length === 0}
                className="px-3 py-1.5 text-xs font-semibold text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 rounded-xl transition-all flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                title="Generate individual company-researched subject & body for each selected lead (up to 25 per batch)"
              >
                <Sparkles className={`h-3.5 w-3.5 ${personalizingBatch ? "animate-spin" : ""}`} />
                <span>{personalizingBatch ? "Personalizing..." : "Personalize Selected"}</span>
              </button>
              <button
                onClick={() => handlePersonalizedDraft()}
                disabled={aiGenerating || (combinedPool.length === 0 && !assistantInstruction.trim())}
                className="px-3 py-1.5 text-xs font-semibold text-purple-300 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/20 rounded-xl transition-all flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className={`h-3.5 w-3.5 ${aiGenerating ? "animate-spin" : ""}`} />
                <span>{aiGenerating ? "Drafting..." : "Template Draft"}</span>
              </button>
            </div>
          </div>

          {combinedPool.some((l) => Boolean(l.personalized_subject && l.personalized_body)) && (
            <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs cursor-pointer">
              <div>
                <div className="font-bold text-emerald-200">Preserve Per-Business Subject &amp; Body From Uploaded Sheet</div>
                <div className="text-[11px] text-slate-300">
                  Sends each business its own unique personalized email instead of overwriting with the generic template below.
                </div>
              </div>
              <input
                type="checkbox"
                checked={useImportedCopyWhenAvailable}
                onChange={(e) => setUseImportedCopyWhenAvailable(e.target.checked)}
                className="rounded border-white/20"
              />
            </label>
          )}

          {showTemplateTools && (
            <div className="space-y-3 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-indigo-200">
                  AI Drafting &amp; Saved Templates
                </span>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setSaveModalOpen(true)}
                    className="px-2 py-1 text-[11px] font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-lg flex items-center gap-1 cursor-pointer"
                  >
                    <BookmarkPlus className="h-3 w-3" /> Save Template
                  </button>
                  <select
                    value={outputLanguage}
                    onChange={(e) => setOutputLanguage(e.target.value)}
                    aria-label="Output email language"
                    className="rounded-lg border border-white/10 bg-[#0c1017] px-2 py-1 text-[11px] text-slate-200 focus:outline-none"
                  >
                    <option value="Auto">Lang: Auto</option>
                    {OUTREACH_LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                  <select
                    value={emailTone}
                    onChange={(e) => setEmailTone(e.target.value as any)}
                    aria-label="Email tone"
                    className="rounded-lg border border-white/10 bg-[#0c1017] px-2 py-1 text-[11px] text-slate-200 focus:outline-none"
                  >
                    <option value="Professional">Professional</option>
                    <option value="Friendly">Friendly</option>
                    <option value="Concise">Concise</option>
                  </select>
                </div>
              </div>

              <textarea
                rows={2}
                dir="auto"
                value={assistantInstruction}
                onChange={(e) => setAssistantInstruction(e.target.value)}
                placeholder="Optional instruction for AI Draft (uses saved Business Profile)..."
                className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />

              {/* Template Selector Bar */}
              <div className="flex items-center gap-2 p-2 rounded-lg bg-[#0c1017] border border-white/[0.06]">
                <FileText className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                <select
                  value={selectedTemplateId}
                  onChange={(e) => handleSelectTemplate(e.target.value)}
                  disabled={loadingTemplates}
                  className="flex-1 bg-transparent text-xs font-medium text-slate-200 focus:outline-none cursor-pointer"
                >
                  <option value="" disabled className="bg-[#0c1017] text-slate-500">
                    Select a saved template...
                  </option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id} className="bg-[#0c1017] text-slate-200">
                      {t.name}{t.is_default ? "" : " (Custom)"}
                    </option>
                  ))}
                </select>
                {templates.find((t) => String(t.id) === selectedTemplateId && !t.is_default) && (
                  <button
                    type="button"
                    onClick={handleDeleteTemplate}
                    className="p-1 text-slate-400 hover:text-rose-400"
                    title="Delete custom template"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                <span className="text-slate-400">Tags:</span>
                {["{{first_name}}", "{{business_name}}", "{{city}}", "{{industry}}", "{{website}}", "{{sender_name}}"].map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => insertVariable(tag)}
                    className="px-2 py-0.5 rounded bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-slate-300 font-mono text-[10px]"
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Subject Field */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Email Subject Line
            </label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Scaling customer acquisition for {{business_name}}"
              className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>

          {/* Body Field */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Email Body (Plain Text / Natural Formatting)
            </label>
            <textarea
              rows={7}
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none font-sans leading-relaxed"
            />
          </div>

          {/* Editable Signature Selector */}
          <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <label className="font-semibold text-slate-300 text-[11px]">Email Signature Append</label>
              <select
                value={selectedSignatureId}
                onChange={(e) => {
                  setSelectedSignatureId(e.target.value);
                  const found = signatures.find((s) => String(s.id) === e.target.value);
                  if (found) {
                    const txt = [
                      found.full_name,
                      [found.job_title, found.company_name].filter(Boolean).join(" | "),
                      found.phone ? `Tel: ${found.phone}` : "",
                      found.website || "",
                    ]
                      .filter(Boolean)
                      .join("\n");
                    setCustomSignatureText(found.plain_text || txt || "");
                  } else {
                    setCustomSignatureText("");
                  }
                }}
                className="rounded-lg border border-white/10 bg-[#0c1017] px-2.5 py-1 text-[11px] text-white"
              >
                <option value="">No signature appended</option>
                {signatures.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.is_default ? "(Default)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              rows={2}
              value={customSignatureText}
              onChange={(e) => setCustomSignatureText(e.target.value)}
              placeholder="Optional editable sign-off signature appended to outbound emails..."
              className="w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-[11px] text-slate-200"
            />
          </div>

          {/* Delay Pacing & Sending Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-white/[0.02] border border-white/[0.06] text-xs">
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                Delay Between Emails ({delaySeconds}s safe pacing)
              </label>
              <select
                value={delaySeconds}
                disabled={isSending}
                onChange={(e) => setDelaySeconds(Number(e.target.value))}
                className="w-full rounded-lg border border-white/10 bg-[#0c1017] px-2.5 py-1.5 text-xs text-white focus:outline-none"
              >
                <option value={1}>1 second (Fast batch)</option>
                <option value={2}>2 seconds (Recommended safe)</option>
                <option value={5}>5 seconds (Conservative)</option>
                <option value={10}>10 seconds (High deliverability)</option>
                <option value={20}>20 seconds (Human pacing)</option>
              </select>
            </div>
            <div className="flex flex-col justify-between">
              <div className="text-[11px] text-slate-300">
                Daily Plan Quota Remaining:{" "}
                <strong className={dailyQuota - sentTodayUtc <= 0 ? "text-rose-400" : "text-emerald-400"}>
                  {Math.max(0, dailyQuota - sentTodayUtc)} / {dailyQuota}
                </strong>{" "}
                <span className="text-slate-500">({quotaTimezoneNote})</span>
              </div>
              <label className="flex items-center gap-2 text-[11px] text-slate-400 mt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowDuplicateSend}
                  onChange={(e) => setAllowDuplicateSend(e.target.checked)}
                  className="rounded border-white/20"
                />
                <span>Allow re-sending to contacts messaged within 30 days</span>
              </label>
              <label className="flex items-center gap-2 text-[11px] text-emerald-300/90 mt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeOptOutFooter}
                  onChange={(e) => setIncludeOptOutFooter(e.target.checked)}
                  className="rounded border-white/20"
                />
                <span>Include unsubscribe / opt-out notice in email footer</span>
              </label>
            </div>
          </div>

          {isSending && (
            <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/20 space-y-2 text-xs">
              <div className="flex justify-between font-mono text-[11px] text-blue-200">
                <span>
                  Sending progress: {sendProgress.current}/{sendProgress.total} (Sent: {sendProgress.sent}, Failed: {sendProgress.failed}, Pending: {Math.max(0, sendProgress.total - sendProgress.current)})
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-blue-500 transition-all"
                  style={{ width: `${sendProgress.total > 0 ? Math.round((sendProgress.current / sendProgress.total) * 100) : 0}%` }}
                />
              </div>
            </div>
          )}

          {/* Action Row */}
          <div className="pt-2 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewModalOpen(true)}
                disabled={!subject.trim() && !bodyText.trim()}
                className="px-3.5 py-2 text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 rounded-xl transition-all flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>Preview Sample</span>
              </button>

              <button
                type="button"
                onClick={handleSendTest}
                disabled={!isGmailConnected}
                className="px-3.5 py-2 text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 rounded-xl transition-all flex items-center gap-1.5 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5 text-blue-400" />
                <span>Send Test to Myself</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setConfirmModalOpen(true)}
              disabled={selectedLeadIds.length === 0 || !isGmailConnected || isSending}
              className="px-5 py-2.5 text-xs font-bold text-white bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 rounded-xl transition-all shadow-glow-sm flex items-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              <span>
                {isSending
                  ? `Sending (${sendProgress.current}/${sendProgress.total})...`
                  : `Send to ${selectedLeadIds.length} Selected Leads`}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* SENDING HISTORY AUDIT TRAIL (STORED IN NEON POSTGRESQL) */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <span>Sending History & Audit Trail</span>
              <span className="text-xs font-mono font-semibold text-slate-500">
                ({history.length} records)
              </span>
            </h3>
            <p className="text-xs text-slate-400">
              Permanent audit log of outreach emails dispatched from this workspace.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={historyFilter}
              onChange={(e) => setHistoryFilter(e.target.value)}
              className="rounded-xl border border-white/10 bg-[#0c1017] px-3 py-1.5 text-xs text-slate-300 focus:outline-none"
            >
              <option value="ALL">All Records</option>
              <option value="EMAIL SENT">Dispatched (Success)</option>
              <option value="FAILED">Failed</option>
            </select>

            <button
              onClick={fetchHistory}
              disabled={loadingHistory}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg bg-white/[0.04] border border-white/10"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingHistory ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {loadingHistory ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading sending history...</div>
        ) : history.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No outreach emails dispatched yet from this workspace.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.08] text-slate-400 uppercase tracking-wider font-semibold">
                <tr>
                  <th className="py-3 px-3">Recipient</th>
                  <th className="py-3 px-3">Subject</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Sent At</th>
                  <th className="py-3 px-3 text-right">Details / Retry</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {history.map((record) => (
                  <tr key={record.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-3 font-medium text-white">
                      <div>{record.recipient_name || record.recipient_email}</div>
                      <div className="text-[11px] text-slate-400 font-mono">{record.recipient_email}</div>
                      {record.sender_email && (
                        <div className="text-[10px] text-slate-500 font-mono">From: {record.sender_email}</div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-slate-300 max-w-xs truncate">
                      {record.subject}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                          record.outreach_status === "EMAIL SENT"
                            ? "text-emerald-400 bg-emerald-500/10 border-emerald-500/20"
                            : "text-rose-400 bg-rose-500/10 border-rose-500/20"
                        }`}
                      >
                        {record.outreach_status}
                      </span>
                      {record.outreach_status === "FAILED" && record.followup_notes && (
                        <div className="text-[10px] text-rose-300/80 mt-0.5 max-w-[180px] truncate" title={record.followup_notes}>
                          {record.followup_notes}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-slate-400 font-mono text-[11px]">
                      {record.sent_at ? new Date(record.sent_at).toLocaleString() : "Recently"}
                    </td>
                    <td className="py-3 px-3 text-right text-slate-500 font-mono text-[10px]">
                      {record.outreach_status === "FAILED" ? (
                        <button
                          type="button"
                          onClick={() => handleRetrySend(record)}
                          disabled={retryingId === record.id}
                          className="px-2.5 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-[10px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          {retryingId === record.id ? "Retrying..." : "Retry"}
                        </button>
                      ) : (
                        <span className="truncate max-w-[140px] inline-block">
                          {record.gmail_message_id || "Direct Dispatch"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* WORKSPACE OPT-OUT / UNSUBSCRIBE SUPPRESSION LIST */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Ban className="h-4 w-4 text-amber-400" />
              <span>Unsubscribe &amp; Opt-Out Suppression List ({suppressions.length})</span>
            </h3>
            <p className="text-xs text-slate-400">
              Emails on this workspace suppression list are automatically blocked from outbound sends.
            </p>
          </div>
          <form onSubmit={handleAddSuppression} className="flex items-center gap-2">
            <input
              type="email"
              value={newSuppressEmail}
              onChange={(e) => setNewSuppressEmail(e.target.value)}
              placeholder="opt-out@company.com"
              className="rounded-xl border border-white/10 bg-[#121824] px-3 py-1.5 text-xs text-white font-mono"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-xl bg-amber-600/25 hover:bg-amber-600/40 border border-amber-500/40 text-amber-200 text-xs font-bold cursor-pointer"
            >
              Add Opt-Out
            </button>
          </form>
        </div>
        {suppressions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {suppressions.map((s: any) => (
              <span
                key={s.id}
                className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white/[0.03] border border-white/10 text-[11px] font-mono text-slate-300"
              >
                <span>{s.email}</span>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch(`/api/outreach/suppressions?id=${s.id}`, {
                      method: "DELETE",
                      headers: getAuthHeaders(),
                    });
                    await fetchSuppressions();
                  }}
                  className="text-rose-400 hover:text-rose-300 cursor-pointer"
                  title="Remove from suppression list"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* PREVIEW MODAL */}
      {previewModalOpen && previewLead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm px-4">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#0c1017] p-6 shadow-2xl text-slate-100 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
              <div className="flex items-center gap-2">
                <Eye className="h-5 w-5 text-blue-400" />
                <h3 className="text-base font-bold text-white">Personalized Preview</h3>
              </div>
              <button
                onClick={() => setPreviewModalOpen(false)}
                className="text-xs text-slate-400 hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="p-2.5 rounded-lg bg-white/[0.03] border border-white/[0.06] space-y-1">
                <div>
                  <span className="text-slate-500">From: </span>
                  <span className="text-white font-mono">{senderAccount?.sender_email || "Your Gmail"}</span>
                </div>
                <div>
                  <span className="text-slate-500">To: </span>
                  <span className="text-white font-mono">{previewLead.email} ({previewLead.business_name})</span>
                </div>
                <div>
                  <span className="text-slate-500">Subject: </span>
                  <span className="text-white font-semibold">{resolveSubjectAndBodyForLead(previewLead).subject}</span>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.08] text-slate-200 whitespace-pre-wrap font-sans leading-relaxed">
                {resolveSubjectAndBodyForLead(previewLead).body}
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                onClick={() => setPreviewModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-xl"
              >
                Looks Good
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SAVE CUSTOM TEMPLATE MODAL */}
      {saveModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm px-4">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0c1017] p-6 shadow-2xl text-slate-100 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
              <div className="flex items-center gap-2">
                <BookmarkPlus className="h-5 w-5 text-emerald-400" />
                <h3 className="text-base font-bold text-white">Save as Custom Template</h3>
              </div>
              <button
                onClick={() => setSaveModalOpen(false)}
                className="text-xs text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-400">
              Save your current subject line and body text as a reusable workspace template.
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Template Name
              </label>
              <input
                type="text"
                value={newTemplateName}
                onChange={(e) => setNewTemplateName(e.target.value)}
                placeholder="e.g. Agency Website Audit Intro"
                className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                autoFocus
              />
            </div>

            <div className="pt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSaveModalOpen(false)}
                className="px-4 py-2 text-xs text-slate-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveCustomTemplate}
                disabled={savingTemplate || !newTemplateName.trim()}
                className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-xl transition-all shadow-glow-sm flex items-center gap-1.5 disabled:opacity-50"
              >
                <span>{savingTemplate ? "Saving..." : "Save Template"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRMATION BEFORE SENDING MODAL */}
      {confirmModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm px-4">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0c1017] p-6 shadow-2xl text-slate-100 space-y-4">
            <div className="flex items-center gap-2 text-amber-400 pb-2 border-b border-white/[0.08]">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h3 className="text-base font-bold text-white">Confirm Outreach Dispatch</h3>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              You are about to send <strong>{selectedLeadIds.length}</strong> personalized emails via your connected Gmail account (<strong>{senderAccount?.sender_email}</strong>).
            </p>

            <div className="p-3 rounded-xl bg-white/[0.02] border border-white/[0.06] text-xs text-slate-400 space-y-1">
              <div className="flex items-center gap-2 text-emerald-400">
                <Check className="h-3.5 w-3.5" />
                <span>Plan daily quota: {sentTodayUtc}/{dailyQuota} UTC sends used today</span>
              </div>
              <div className="flex items-center gap-2 text-emerald-400">
                <Check className="h-3.5 w-3.5" />
                <span>Pacing delay: {delaySeconds}s between messages</span>
              </div>
              <div className="flex items-center gap-2 text-emerald-400">
                <Check className="h-3.5 w-3.5" />
                <span>DO NOT CONTACT leads automatically suppressed</span>
              </div>
            </div>

            <div className="pt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmModalOpen(false)}
                className="px-4 py-2 text-xs text-slate-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleStartSending}
                className="px-5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-xl transition-all shadow-glow-sm flex items-center gap-1.5"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Confirm & Send Now</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ColdEmailPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#07090e] flex items-center justify-center text-white text-xs">Loading...</div>}>
      <ColdEmailContent />
    </Suspense>
  );
}
