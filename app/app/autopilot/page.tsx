"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  Bot, Sparkles, Search, Globe, ShieldCheck, CheckCircle2, AlertTriangle,
  Mail, FileText, BarChart3, Download, RefreshCw, Play, ArrowRight,
  Lock, XCircle, Send, UserCheck, ExternalLink, Clock
} from "lucide-react";

type AutopilotTab = "planner" | "audits" | "replies" | "reports";

const ALL_STAGES = [
  { id: "LEAD_DISCOVERY", label: "Lead Discovery" },
  { id: "CONTACT_ENRICHMENT", label: "Contact Enrichment" },
  { id: "WEBSITE_ANALYSIS", label: "Website Audit & Scoring" },
  { id: "REVIEW_INTELLIGENCE", label: "Negative Review Intel" },
  { id: "AI_PERSONALIZATION", label: "AI Email Drafts" },
  { id: "CRM", label: "CRM Sync" },
];

function autopilotStatusBadge(status: string) {
  const s = String(status || "QUEUED").toUpperCase();
  if (s === "COMPLETED") return "bg-emerald-500/20 text-emerald-300 border-emerald-500/30";
  if (s === "PARTIALLY_COMPLETED" || s === "WAITING_FOR_WORKER" || s === "PAUSED") {
    return "bg-amber-500/20 text-amber-300 border-amber-500/30";
  }
  if (s === "FAILED" || s === "CANCELLED") return "bg-rose-500/20 text-rose-300 border-rose-500/30";
  return "bg-blue-500/20 text-blue-300 border-blue-500/30";
}

export default function AiGtmAutopilotPage() {
  const [activeTab, setActiveTab] = useState<AutopilotTab>("planner");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const hasLoadedRef = useRef(false);
  const inFlightRef = useRef(false);
  const [forbiddenDetail, setForbiddenDetail] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Loaded data
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [leads, setLeads] = useState<any[]>([]);
  const [audits, setAudits] = useState<any[]>([]);
  const [drafts, setDrafts] = useState<any[]>([]);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);
  const [cloudLoopBusyId, setCloudLoopBusyId] = useState<string | null>(null);
  const [replies, setReplies] = useState<any[]>([]);
  const [proposals, setProposals] = useState<any[]>([]);
  const [gmailAccounts, setGmailAccounts] = useState<any[]>([]);
  const [suppressionsCount, setSuppressionsCount] = useState(0);
  const [followupCandidates, setFollowupCandidates] = useState<any[]>([]);
  const [isMasterOwner, setIsMasterOwner] = useState(false);

  // Tab 1: Planner state
  const [campaignName, setCampaignName] = useState("USA Dental & Clinic Website GTM");
  const [industry, setIndustry] = useState("Dental Clinics");
  const [businessType, setBusinessType] = useState("Healthcare Practice");
  const [targetCountry, setTargetCountry] = useState("United States");
  const [targetCity, setTargetCity] = useState("Austin, TX");
  const [desiredLeads, setDesiredLeads] = useState(20);
  const [targetProfile, setTargetProfile] = useState("Private clinics needing stronger website conversion & patient bookings");
  const [campaignObjective, setCampaignObjective] = useState("Book 15-minute website & patient acquisition reviews");
  const [exclusions, setExclusions] = useState("hospitals, universities, job boards");
  const [keywordsText, setKeywordsText] = useState("dental clinics in austin tx\ncosmetic dentists in austin tx");
  const [enabledStages, setEnabledStages] = useState<string[]>(ALL_STAGES.map((s) => s.id));
  const [executionMode, setExecutionMode] = useState<"CLOUD" | "LOCAL_CHROME">("CLOUD");
  const [includeLinkedInSource, setIncludeLinkedInSource] = useState(false);
  const [approvalMode, setApprovalMode] = useState(true);
  const [aiPlan, setAiPlan] = useState<any>(null);

  // Tab 2: Audit & Scoring state
  const [auditUrl, setAuditUrl] = useState("");
  const [auditLeadId, setAuditLeadId] = useState<string>("");
  const [latestAudit, setLatestAudit] = useState<any>(null);
  const [scoringWeights, setScoringWeights] = useState({
    weightWebsite: 15,
    weightEmail: 25,
    weightPhone: 15,
    weightCategoryMatch: 15,
    weightAuditOpportunities: 20,
    weightReviewSignals: 10,
  });

  // Tab 3: Reply Intelligence & Proposals state
  const [replySenderEmail, setReplySenderEmail] = useState("");
  const [replyBizName, setReplyBizName] = useState("");
  const [replySubject, setReplySubject] = useState("");
  const [replyBody, setReplyBody] = useState("");
  const [followupSuggestions, setFollowupSuggestions] = useState<any[]>([]);
  const [propLeadId, setPropLeadId] = useState<string>("");
  const [propBizName, setPropBizName] = useState("");
  const [propNotes, setPropNotes] = useState("");

  // Tab 4: Intelligence Report
  const [report, setReport] = useState<any>(null);

  const authHeaders = () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
    return {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  };

  const loadAll = async (silent = false) => {
    if (inFlightRef.current && silent) return;
    inFlightRef.current = true;
    if (!silent && !hasLoadedRef.current) {
      setLoading(true);
    } else if (!silent) {
      setRefreshing(true);
    }
    try {
      const [apRes, repRes] = await Promise.all([
        fetch("/api/autopilot", { headers: authHeaders(), cache: "no-store" }),
        fetch("/api/autopilot/report?format=json", { headers: authHeaders(), cache: "no-store" }),
      ]);
      const data = await apRes.json();
      if (apRes.status === 401 || apRes.status === 403) {
        setForbiddenDetail(data.detail || "AI GTM Autopilot requires an active eligible subscription plan.");
        return;
      }
      setForbiddenDetail(null);
      setCampaigns(Array.isArray(data.campaigns) ? data.campaigns : []);
      setLeads(Array.isArray(data.leads) ? data.leads : []);
      setAudits(Array.isArray(data.audits) ? data.audits : []);
      setDrafts(Array.isArray(data.drafts) ? data.drafts : []);
      setReplies(Array.isArray(data.replies) ? data.replies : []);
      setProposals(Array.isArray(data.proposals) ? data.proposals : []);
      setGmailAccounts(Array.isArray(data.gmailAccounts) ? data.gmailAccounts : []);
      setSuppressionsCount(Number(data.suppressionsCount || 0));
      setFollowupCandidates(Array.isArray(data.followupCandidates) ? data.followupCandidates : []);
      setIsMasterOwner(Boolean(data.isMasterOwner));

      if (repRes.ok) {
        const repJson = await repRes.json();
        setReport(repJson.report || null);
      }
    } catch (e: any) {
      if (!silent || !hasLoadedRef.current) {
        setNotice({ type: "err", text: e?.message || "Failed to load AI GTM Autopilot" });
      }
    } finally {
      hasLoadedRef.current = true;
      inFlightRef.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadAll(false);
  }, []);

  useEffect(() => {
    const hasInFlight = campaigns.some((c) =>
      ["QUEUED", "PROCESSING", "RETRYING"].includes(String(c.status || "").toUpperCase())
    );
    if (!hasInFlight || cloudLoopBusyId) return;
    const t = setInterval(() => {
      if (typeof document !== "undefined" && !document.hidden) {
        void loadAll(true);
      }
    }, 8000);
    return () => clearInterval(t);
  }, [campaigns, cloudLoopBusyId]); // eslint-disable-line react-hooks/exhaustive-deps

  const runAutopilotCloudLoop = async (autopilotId: string) => {
    setCloudLoopBusyId(autopilotId);
    try {
      let rounds = 0;
      while (rounds < 25) {
        rounds++;
        const res = await fetch("/api/autopilot", {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ action: "tick", autopilot_id: autopilotId, max_jobs: 3 }),
        });
        const data = await res.json().catch(() => ({}));
        await loadAll(true);
        const st = String(data?.campaign?.status || "").toUpperCase();
        if (!res.ok || Number(data?.claimed_count || 0) === 0 || ["COMPLETED", "PARTIALLY_COMPLETED", "FAILED", "CANCELLED", "PAUSED"].includes(st)) {
          break;
        }
        await new Promise((r) => setTimeout(r, 450));
      }
    } finally {
      setCloudLoopBusyId(null);
    }
  };

  const handleCampaignControl = async (autopilotId: string, controlAction: "pause" | "resume" | "cancel") => {
    setBusy(`ctrl_${autopilotId}`);
    try {
      const res = await fetch("/api/autopilot", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ action: "control", autopilot_id: autopilotId, control_action: controlAction }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.detail || "Control failed");
      await loadAll();
      if (controlAction === "resume" && data?.campaign?.execution_mode !== "LOCAL_CHROME") {
        void runAutopilotCloudLoop(autopilotId);
      }
    } catch (e: any) {
      setNotice({ type: "err", text: e?.message || "Campaign control failed" });
    } finally {
      setBusy(null);
    }
  };

  const handleGeneratePlan = async () => {
    setBusy("plan");
    setNotice(null);
    try {
      const res = await fetch("/api/autopilot", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "plan",
          name: campaignName,
          industry,
          business_type: businessType,
          target_country: targetCountry,
          target_city: targetCity,
          desired_leads: desiredLeads,
          target_profile: targetProfile,
          campaign_objective: campaignObjective,
          exclusions,
          keywords: keywordsText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Planning failed");
      setAiPlan(data.plan);
      if (data.plan?.keywordGroups?.length > 0) {
        const merged = Array.from(
          new Set([
            ...keywordsText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
            ...data.plan.keywordGroups.flatMap((g: any) => g.keywords || []),
          ])
        );
        setKeywordsText(merged.join("\n"));
      }
      setNotice({
        type: "ok",
        text: `Generated campaign strategy (${data.plan?.generatedBy === "ai" ? "AI-assisted" : "deterministic fallback"}). Review keywords below before launching.`,
      });
    } catch (e: any) {
      setNotice({ type: "err", text: e?.message || "Failed to generate plan" });
    } finally {
      setBusy(null);
    }
  };

  const handleLaunchAutopilot = async () => {
    setBusy("launch");
    setNotice(null);
    try {
      const res = await fetch("/api/autopilot", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "launch",
          name: campaignName,
          industry,
          business_type: businessType,
          target_country: targetCountry,
          target_city: targetCity,
          desired_leads: desiredLeads,
          target_profile: targetProfile,
          campaign_objective: campaignObjective,
          exclusions,
          keywords: keywordsText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
          ai_plan: aiPlan || {},
          scoring_rules: scoringWeights,
          enabled_stages: enabledStages,
          execution_mode: executionMode,
          include_linkedin_source: isMasterOwner && includeLinkedInSource,
          approval_mode: approvalMode,
          auto_send_approved: !approvalMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Launch failed");
      setSelectedCampaignId(data.autopilot_id || null);
      setNotice({
        type: "ok",
        text: `Autopilot pipeline created (${data.status}). Processing queue and saving discovered businesses...`,
      });
      await loadAll();
      if (executionMode === "CLOUD" && data.autopilot_id && !["COMPLETED", "FAILED", "CANCELLED"].includes(String(data.status || "").toUpperCase())) {
        void runAutopilotCloudLoop(data.autopilot_id);
      }
    } catch (e: any) {
      setNotice({ type: "err", text: e?.message || "Autopilot launch failed" });
    } finally {
      setBusy(null);
    }
  };

  const handleRunWebsiteAudit = async () => {
    setBusy("audit");
    setNotice(null);
    try {
      const res = await fetch("/api/autopilot/audit", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          website_url: auditUrl.trim() || undefined,
          lead_id: auditLeadId ? Number(auditLeadId) : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Website audit failed");
      setLatestAudit(data.audit);
      setNotice({
        type: "ok",
        text: `Live audit completed for ${data.audit.website_url} (${data.audit.observed_issues?.length || 0} observed issues found).`,
      });
      await loadAll();
    } catch (e: any) {
      setNotice({ type: "err", text: e?.message || "Audit failed" });
    } finally {
      setBusy(null);
    }
  };

  const handleScoreWorkspaceLeads = async () => {
    setBusy("score");
    setNotice(null);
    try {
      const res = await fetch("/api/autopilot", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "score_leads",
          scoring_rules: scoringWeights,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Scoring failed");
      setNotice({ type: "ok", text: `Evidence-grounded scoring updated for ${data.count} workspace leads.` });
      await loadAll();
    } catch (e: any) {
      setNotice({ type: "err", text: e?.message || "Scoring error" });
    } finally {
      setBusy(null);
    }
  };

  const handleClassifyReply = async () => {
    setBusy("reply");
    setNotice(null);
    try {
      const res = await fetch("/api/autopilot/replies", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "classify",
          sender_email: replySenderEmail,
          business_name: replyBizName,
          subject: replySubject,
          reply_text: replyBody,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Reply classification failed");
      setReplyBody("");
      setNotice({
        type: "ok",
        text: `Reply classified as "${data.analysis?.classification}" (follow-ups stopped: ${data.followups_stopped ? "Yes" : "No"}, CRM updated: ${data.crm_updated ? "Yes" : "No"}).`,
      });
      await loadAll();
    } catch (e: any) {
      setNotice({ type: "err", text: e?.message || "Reply classification error" });
    } finally {
      setBusy(null);
    }
  };

  const handleCheckGmailInboxSync = async () => {
    setBusy("gmail_sync");
    setNotice(null);
    try {
      const res = await fetch("/api/autopilot/replies", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ action: "sync_gmail" }),
      });
      const data = await res.json();
      setNotice({
        type: res.ok ? "ok" : "err",
        text: data.detail || data.message || "Gmail check completed.",
      });
    } catch (e: any) {
      setNotice({ type: "err", text: e?.message || "Gmail sync check failed" });
    } finally {
      setBusy(null);
    }
  };

  const handleApproveReplyDraft = async (replyId: string, body: string) => {
    setBusy(`approve_rep_${replyId}`);
    try {
      const res = await fetch("/api/autopilot/replies", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ action: "approve_reply", reply_id: replyId, reply_body: body }),
      });
      if (res.ok) {
        setNotice({ type: "ok", text: "Reply draft marked APPROVED_READY." });
        await loadAll();
      }
    } finally {
      setBusy(null);
    }
  };

  const handleSuggestFollowups = async () => {
    setBusy("followups");
    setNotice(null);
    try {
      const res = await fetch("/api/autopilot", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ action: "followups_suggest" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to load follow-up suggestions");
      setFollowupSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
      setNotice({
        type: "ok",
        text: `Generated ${data.suggestions?.length || 0} compliant follow-up suggestions (suppressed/opted-out contacts excluded).`,
      });
    } catch (e: any) {
      setNotice({ type: "err", text: e?.message || "Follow-up helper error" });
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateProposal = async () => {
    setBusy("proposal");
    setNotice(null);
    try {
      const res = await fetch("/api/autopilot/proposals", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "generate",
          lead_id: propLeadId ? Number(propLeadId) : undefined,
          business_name: propBizName.trim() || undefined,
          notes: propNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Proposal generation failed");
      setPropBizName("");
      setPropNotes("");
      setNotice({ type: "ok", text: `Proposal & meeting prep brief generated (Pending Approval).` });
      await loadAll();
    } catch (e: any) {
      setNotice({ type: "err", text: e?.message || "Proposal generation error" });
    } finally {
      setBusy(null);
    }
  };

  const handleApproveProposal = async (id: string) => {
    setBusy(`prop_${id}`);
    try {
      const res = await fetch("/api/autopilot/proposals", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ action: "approve", proposal_id: id }),
      });
      if (res.ok) {
        setNotice({ type: "ok", text: "Proposal approved & linked CRM deal advanced to PROPOSAL stage." });
        await loadAll();
      }
    } finally {
      setBusy(null);
    }
  };

  const handleDownloadReportCsv = async () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
    const res = await fetch("/api/autopilot/report?format=csv", {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      setNotice({ type: "err", text: "Failed to download CSV intelligence report." });
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `usman-ai-gtm-intelligence-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const priorityBadge = (level: string) => {
    if (level === "High") return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
    if (level === "Good") return "bg-blue-500/20 text-blue-300 border-blue-500/40";
    if (level === "Medium") return "bg-amber-500/20 text-amber-300 border-amber-500/40";
    return "bg-slate-800 text-slate-400 border-white/10";
  };

  if (loading) {
    return (
      <div className="p-8 text-slate-300 flex items-center gap-3">
        <RefreshCw className="h-5 w-5 animate-spin text-blue-400" />
        <span>Loading AI GTM Autopilot Command Center...</span>
      </div>
    );
  }

  if (forbiddenDetail) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-8 text-center space-y-4">
          <Lock className="h-10 w-10 text-amber-400 mx-auto" />
          <h1 className="text-2xl font-bold text-white">AI GTM Autopilot Locked</h1>
          <p className="text-sm text-slate-300 max-w-xl mx-auto">{forbiddenDetail}</p>
          <Link
            href="/app/subscription"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs"
          >
            <span>View Plans & Entitlements</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-[1550px] mx-auto">
      {/* Header */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-2xl bg-gradient-to-br from-blue-600/30 to-indigo-600/30 border border-blue-500/40 flex items-center justify-center">
            <Bot className="h-6 w-6 text-blue-300" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white tracking-tight">AI GTM Autopilot</h1>
            <p className="text-xs text-slate-400">
              End-to-end B2B Planning, Live Website Audits, Evidence-Backed Scoring, Reply Intelligence & Reporting
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/app/automation"
            className="px-3 py-2 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-xs text-slate-200 font-semibold"
          >
            Automation Center
          </Link>
          <Link
            href="/app/outreach"
            className="px-3 py-2 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-xs text-slate-200 font-semibold"
          >
            Cold Email Workspace
          </Link>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadAll(false)}
            className="px-3 py-2 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-xs text-slate-200 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-blue-400" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: "planner", label: "1. Campaign Planner & Launch", icon: Sparkles },
            { id: "audits", label: "2. Website Intelligence & Scoring", icon: Globe },
            { id: "replies", label: "3. Replies, Follow-Ups & Proposals", icon: Mail },
            { id: "reports", label: "4. Daily Intelligence Report", icon: BarChart3 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2.5 rounded-xl text-xs font-bold border inline-flex items-center gap-2 transition ${
                active
                  ? "bg-blue-600/20 border-blue-500/40 text-white"
                  : "bg-[#0d121f] border-white/10 text-slate-400 hover:text-white"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between ${
            notice.type === "ok"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/30 bg-rose-500/10 text-rose-200"
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === "ok" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
            <span>{notice.text}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} className="text-slate-400 hover:text-white">
            <XCircle className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* TAB 1: AI CAMPAIGN PLANNER & LAUNCHER */}
      {activeTab === "planner" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
            <h2 className="text-sm font-bold text-white uppercase tracking-wider">A. AI Campaign Planner</h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Campaign Name</label>
                <input
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Target Industry</label>
                <input
                  value={industry}
                  onChange={(e) => setIndustry(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Business Type</label>
                <input
                  value={businessType}
                  onChange={(e) => setBusinessType(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Target Country</label>
                <input
                  value={targetCountry}
                  onChange={(e) => setTargetCountry(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Target City / Region</label>
                <input
                  value={targetCity}
                  onChange={(e) => setTargetCity(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Desired Leads</label>
                <input
                  type="number"
                  min={5}
                  max={500}
                  value={desiredLeads}
                  onChange={(e) => setDesiredLeads(Number(e.target.value) || 20)}
                  className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">Ideal Customer Profile (ICP)</label>
              <input
                value={targetProfile}
                onChange={(e) => setTargetProfile(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Campaign Objective</label>
                <input
                  value={campaignObjective}
                  onChange={(e) => setCampaignObjective(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Exclusions</label>
                <input
                  value={exclusions}
                  onChange={(e) => setExclusions(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">Search Keywords (1 per line — approved before execution)</label>
              <textarea
                rows={4}
                value={keywordsText}
                onChange={(e) => setKeywordsText(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs font-mono text-white outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <div className="text-[11px] font-semibold text-slate-400 mb-2">Pipeline Stages to Run</div>
              <div className="flex flex-wrap gap-2">
                {ALL_STAGES.map((st) => {
                  const checked = enabledStages.includes(st.id);
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() =>
                        setEnabledStages((prev) =>
                          prev.includes(st.id) ? prev.filter((x) => x !== st.id) : [...prev, st.id]
                        )
                      }
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                        checked
                          ? "bg-indigo-600/20 border-indigo-500/40 text-indigo-200"
                          : "bg-[#070b14] border-white/10 text-slate-500"
                      }`}
                    >
                      {checked ? "✓ " : ""}{st.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
              <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={approvalMode}
                  onChange={(e) => setApprovalMode(e.target.checked)}
                  className="rounded border-white/20 bg-[#070b14]"
                />
                <span>Require Human Approval before any email sends (Recommended Default)</span>
              </label>

              {isMasterOwner && (
                <select
                  value={executionMode}
                  onChange={(e) => setExecutionMode(e.target.value as any)}
                  className="px-3 py-1.5 rounded-lg bg-[#070b14] border border-white/10 text-xs text-slate-200"
                >
                  <option value="CLOUD">Cloud Search Providers</option>
                  <option value="LOCAL_CHROME">Local Windows Chrome Agent (Owner Only)</option>
                </select>
              )}
            </div>

              {isMasterOwner && (
                <div className="w-full rounded-xl bg-[#070b14] border border-sky-500/25 p-3 flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs text-sky-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeLinkedInSource}
                      onChange={(e) => setIncludeLinkedInSource(e.target.checked)}
                    />
                    <span>
                      Enable <strong>LinkedIn Public Profile Discovery & Enrichment Source</strong> (Owner Only — compliant search indexing, no auto-sending)
                    </span>
                  </label>
                  <div className="flex items-center gap-3 text-[11px]">
                    <Link href="/app/admin/linkedin-research" className="text-sky-400 hover:underline">
                      LinkedIn Research Studio →
                    </Link>
                    <Link href="/app/admin/linkedin-enrichment" className="text-emerald-400 hover:underline">
                      Profile Enrichment →
                    </Link>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled={busy === "plan"}
                onClick={() => void handleGeneratePlan()}
                className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white inline-flex items-center gap-2 disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4 text-blue-300" />
                <span>{busy === "plan" ? "Generating Plan..." : "1. Generate & Review AI Plan"}</span>
              </button>
              <button
                type="button"
                disabled={busy === "launch"}
                onClick={() => void handleLaunchAutopilot()}
                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white inline-flex items-center gap-2 disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                <span>{busy === "launch" ? "Launching..." : "2. Approve & Launch Autopilot Pipeline"}</span>
              </button>
            </div>
          </div>

          {/* Right Column: Plan Preview & Recent Autopilot Runs */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
              <h3 className="text-xs font-bold text-white uppercase tracking-wider">Campaign Strategy Preview</h3>
              {aiPlan ? (
                <div className="space-y-3 text-xs">
                  <p className="text-slate-300 leading-relaxed">{aiPlan.intentSummary}</p>
                  <div className="text-[11px] text-slate-400">
                    Estimated Search Calls: <strong className="text-white">{aiPlan.estimatedSearchCalls}</strong>
                  </div>
                  <div className="space-y-2">
                    {(aiPlan.keywordGroups || []).map((g: any, i: number) => (
                      <div key={i} className="rounded-xl bg-[#070b14] border border-white/10 p-3">
                        <div className="font-semibold text-blue-300 mb-1">{g.group}</div>
                        <div className="text-[11px] text-slate-400 mb-1.5">{g.intent}</div>
                        <div className="flex flex-wrap gap-1.5">
                          {(g.keywords || []).map((kw: string) => (
                            <span key={kw} className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 text-[10px]">
                              {kw}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="text-[11px] text-slate-400">{aiPlan.providerGuidance}</p>
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  Click <strong>Generate & Review AI Plan</strong> to structure search intent, categories, and keyword variations before creating persistent background jobs.
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-white uppercase tracking-wider">Autopilot Campaigns ({campaigns.length})</h3>
                <Link href="/app/automation" className="text-[11px] text-blue-400 hover:underline">
                  View Queue Runs →
                </Link>
              </div>
              <div className="space-y-2.5 max-h-[380px] overflow-y-auto">
                {campaigns.map((c) => {
                  const m = c.metrics_json || {};
                  const st = String(c.status || "QUEUED").toUpperCase();
                  const isRunning = cloudLoopBusyId === c.id;
                  const campLeads = leads.filter((l) => c.automation_run_id && l.automation_run_id === c.automation_run_id);
                  const campDrafts = drafts.filter((d) => c.automation_run_id && d.run_id === c.automation_run_id);
                  const isExpanded = selectedCampaignId === c.id;

                  return (
                    <div key={c.id} className="rounded-xl bg-[#070b14] border border-white/10 p-3 text-xs space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white truncate">{c.name}</span>
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-bold shrink-0 ${autopilotStatusBadge(st)}`}>
                          {isRunning ? "PROCESSING..." : st}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {c.industry} • {c.target_city ? `${c.target_city}, ` : ""}{c.target_country}
                      </div>

                      <div className="grid grid-cols-5 gap-1.5 text-center pt-1">
                        <div className="rounded bg-white/[0.03] p-1.5">
                          <div className="text-[10px] text-slate-400">Leads</div>
                          <div className="font-bold text-white">{m.leads_discovered ?? campLeads.length ?? 0}</div>
                        </div>
                        <div className="rounded bg-white/[0.03] p-1.5">
                          <div className="text-[10px] text-slate-400">Enriched</div>
                          <div className="font-bold text-emerald-300">{m.enriched_leads ?? 0}</div>
                        </div>
                        <div className="rounded bg-white/[0.03] p-1.5">
                          <div className="text-[10px] text-slate-400">Audits</div>
                          <div className="font-bold text-blue-300">{m.audits_count ?? 0}</div>
                        </div>
                        <div className="rounded bg-white/[0.03] p-1.5">
                          <div className="text-[10px] text-slate-400">Drafts</div>
                          <div className="font-bold text-purple-300">{m.drafts_count ?? campDrafts.length ?? 0}</div>
                        </div>
                        <div className="rounded bg-white/[0.03] p-1.5">
                          <div className="text-[10px] text-slate-400">Failed</div>
                          <div className="font-bold text-rose-300">{m.failed_jobs ?? 0}</div>
                        </div>
                      </div>

                      {(c.waiting_reason || c.last_error) && (
                        <div className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded px-2 py-1">
                          {c.last_error || c.waiting_reason}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/[0.06] text-[10px]">
                        <div className="flex flex-wrap gap-1.5">
                          {c.execution_mode !== "LOCAL_CHROME" && ["QUEUED", "PROCESSING", "WAITING_FOR_WORKER", "RETRYING"].includes(st) && (
                            <button
                              type="button"
                              disabled={isRunning}
                              onClick={() => void runAutopilotCloudLoop(c.id)}
                              className="px-2 py-1 rounded bg-blue-600/30 hover:bg-blue-600/50 text-blue-200 font-semibold"
                            >
                              {isRunning ? "Running..." : "Process Batch"}
                            </button>
                          )}
                          {["QUEUED", "PROCESSING", "WAITING_FOR_WORKER"].includes(st) && (
                            <button
                              type="button"
                              onClick={() => void handleCampaignControl(c.id, "pause")}
                              className="px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-semibold"
                            >
                              Pause
                            </button>
                          )}
                          {st === "PAUSED" && (
                            <button
                              type="button"
                              onClick={() => void handleCampaignControl(c.id, "resume")}
                              className="px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 font-semibold"
                            >
                              Resume
                            </button>
                          )}
                          {!["COMPLETED", "CANCELLED"].includes(st) && (
                            <button
                              type="button"
                              onClick={() => void handleCampaignControl(c.id, "cancel")}
                              className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 font-semibold"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedCampaignId(isExpanded ? null : c.id)}
                          className="text-blue-400 hover:underline font-semibold"
                        >
                          {isExpanded ? "Hide Results" : `Inspect (${campLeads.length} leads)`}
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="pt-2 space-y-1.5 border-t border-white/10">
                          {campLeads.length === 0 ? (
                            <div className="text-[11px] text-slate-500">No leads saved for this campaign yet.</div>
                          ) : (
                            campLeads.slice(0, 8).map((l: any) => (
                              <div key={l.id} className="rounded bg-white/[0.03] px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="font-semibold text-white truncate">{l.business_name}</div>
                                  <div className="text-slate-400 truncate">
                                    {l.website || "No website"} • {l.email || "No email"} {l.phone ? `• ${l.phone}` : ""}
                                  </div>
                                </div>
                                <span className="text-[10px] text-emerald-300 shrink-0">
                                  {l.final_lead_score ? `${l.final_lead_score}/100` : l.email_status_v2 || "Saved"}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {campaigns.length === 0 && <p className="text-xs text-slate-500">No Autopilot campaigns launched yet.</p>}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: WEBSITE INTELLIGENCE & EVIDENCE-GROUNDED SCORING */}
      {activeTab === "audits" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Website Live Audit Runner */}
          <div className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
            <h2 className="text-sm font-bold text-white uppercase tracking-wider">D. Real AI Website Intelligence & Audit</h2>
            <p className="text-[11px] text-slate-400">
              Fetches the live target website securely (with SSRF protection), measures HTTP latency, inspects mobile viewport, CTA clarity, SEO meta tags, contact visibility, and internal link status. Zero fabricated scores.
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Select Existing Lead (Optional)</label>
                <select
                  value={auditLeadId}
                  onChange={(e) => {
                    setAuditLeadId(e.target.value);
                    const found = leads.find((l) => String(l.id) === e.target.value);
                    if (found?.website) setAuditUrl(found.website);
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none"
                >
                  <option value="">-- Enter URL manually or pick workspace lead --</option>
                  {leads
                    .filter((l) => l.website)
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.business_name || l.domain} ({l.website})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Target Website URL</label>
                <input
                  value={auditUrl}
                  onChange={(e) => setAuditUrl(e.target.value)}
                  placeholder="https://example.com"
                  className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="button"
                disabled={busy === "audit"}
                onClick={() => void handleRunWebsiteAudit()}
                className="w-full px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white disabled:opacity-50"
              >
                {busy === "audit" ? "Auditing Live Website..." : "Run Live Website Audit"}
              </button>
            </div>

            {latestAudit && (
              <div className="rounded-xl bg-[#070b14] border border-white/10 p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white truncate">{latestAudit.website_url}</span>
                  <span className="px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 text-[10px]">
                    HTTP {latestAudit.http_status ?? "ERR"} • {latestAudit.measured_latency_ms}ms
                  </span>
                </div>
                <p className="text-slate-300">{latestAudit.audit_summary}</p>
                <div className="space-y-1.5 pt-1">
                  {(latestAudit.observed_issues || []).map((iss: any, idx: number) => (
                    <div key={idx} className="rounded-lg bg-white/[0.03] border border-white/10 p-2.5 space-y-1">
                      <div className="font-semibold text-amber-300">{iss.observed_issue}</div>
                      <div className="text-[11px] text-slate-400">Why it matters: {iss.why_it_matters}</div>
                      <div className="text-[11px] text-emerald-300">Suggested fix: {iss.suggested_improvement}</div>
                      <div className="text-[10px] text-slate-500 font-mono">
                        Evidence: {iss.evidence_url} • Confidence: {iss.confidence_level}
                      </div>
                    </div>
                  ))}
                  {(latestAudit.observed_issues || []).length === 0 && (
                    <div className="text-emerald-300 text-[11px]">No critical homepage conversion issues observed.</div>
                  )}
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-white/10 space-y-2">
              <h3 className="text-xs font-bold text-slate-300">Recent Workspace Audits ({audits.length})</h3>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {audits.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() =>
                      setLatestAudit({
                        ...a,
                        observed_issues: Array.isArray(a.observed_issues_json) ? a.observed_issues_json : [],
                      })
                    }
                    className="w-full text-left px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 hover:border-blue-500/40 text-xs"
                  >
                    <div className="font-semibold text-white truncate">{a.website_url}</div>
                    <div className="text-[10px] text-slate-400 truncate">{a.audit_summary}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Evidence-Grounded Lead Qualification & Scoring */}
          <div className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-white uppercase tracking-wider">E. Lead Qualification & Scoring</h2>
                <p className="text-[11px] text-slate-400">
                  Scores leads transparently from real observed website, email, phone, category, audit & review evidence.
                </p>
              </div>
              <button
                type="button"
                disabled={busy === "score"}
                onClick={() => void handleScoreWorkspaceLeads()}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white disabled:opacity-50"
              >
                {busy === "score" ? "Scoring..." : "Re-Score Recent Leads"}
              </button>
            </div>

            <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
              {(
                [
                  ["weightWebsite", "Website"],
                  ["weightEmail", "Email"],
                  ["weightPhone", "Phone"],
                  ["weightCategoryMatch", "Category"],
                  ["weightAuditOpportunities", "Audit Issues"],
                  ["weightReviewSignals", "Reviews"],
                ] as const
              ).map(([key, label]) => (
                <div key={key} className="rounded-xl bg-[#070b14] border border-white/10 p-2">
                  <div className="text-[10px] text-slate-400">{label} Wt</div>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={(scoringWeights as any)[key]}
                    onChange={(e) =>
                      setScoringWeights((prev) => ({ ...prev, [key]: Number(e.target.value) || 0 }))
                    }
                    className="w-full bg-transparent text-xs font-bold text-white outline-none mt-0.5"
                  />
                </div>
              ))}
            </div>

            <div className="space-y-2 max-h-[540px] overflow-y-auto">
              {leads.map((lead) => (
                <div key={lead.id} className="rounded-xl bg-[#070b14] border border-white/10 p-3 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-white">
                      {lead.business_name || lead.domain || `Lead #${lead.id}`}
                    </div>
                    <div className="flex items-center gap-2">
                      {lead.rating != null && (
                        <span className="text-[10px] text-amber-300">
                          {lead.rating}★ ({lead.review_count || 0})
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${priorityBadge(
                          lead.qualification_level || "Low"
                        )}`}
                      >
                        {lead.qualification_level || "Unscored"} ({lead.final_lead_score ?? 0}/100)
                      </span>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-400 flex flex-wrap gap-3">
                    <span>Email: {lead.email || "Missing"}</span>
                    <span>Phone: {lead.phone || "Missing"}</span>
                    {lead.website && (
                      <a
                        href={lead.website}
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue-400 hover:underline inline-flex items-center gap-1"
                      >
                        Site <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                  {lead.positive_signals && (
                    <div className="text-[11px] text-emerald-300">Why qualified: {lead.positive_signals}</div>
                  )}
                  {lead.missing_info && (
                    <div className="text-[11px] text-amber-300/90">Missing: {lead.missing_info}</div>
                  )}
                  {lead.recommended_action && (
                    <div className="text-[11px] text-indigo-300">Next action: {lead.recommended_action}</div>
                  )}
                </div>
              ))}
              {leads.length === 0 && <p className="text-xs text-slate-500">No leads discovered in workspace yet.</p>}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: REPLY INTELLIGENCE, DELIVERABILITY & PROPOSALS */}
      {activeTab === "replies" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Gmail Health/Scope + Reply Classifier */}
          <div className="lg:col-span-6 space-y-4">
            <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-white uppercase tracking-wider">H. Gmail Scope & Deliverability Health</h2>
                <button
                  type="button"
                  disabled={busy === "gmail_sync"}
                  onClick={() => void handleCheckGmailInboxSync()}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-white"
                >
                  Check Gmail Inbox Sync Scope
                </button>
              </div>
              <div className="text-xs text-slate-300">
                Suppression List Count: <strong className="text-white">{suppressionsCount}</strong> blocked / unsubscribed addresses
              </div>
              <div className="space-y-2">
                {gmailAccounts.map((acc) => (
                  <div key={acc.id} className="rounded-xl bg-[#070b14] border border-white/10 p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-white">{acc.sender_email}</span>
                      <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px]">
                        {acc.health_status || "ACTIVE"}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Sent today (UTC): <strong>{acc.sent_today_utc}</strong> / {acc.daily_limit} • Read Scope:{" "}
                      <strong className={acc.has_read_scope ? "text-emerald-300" : "text-amber-300"}>
                        {acc.has_read_scope ? "gmail.readonly Connected" : "Send-only least-privilege OAuth (gmail.send)"}
                      </strong>
                    </div>
                  </div>
                ))}
                {gmailAccounts.length === 0 && (
                  <div className="text-xs text-slate-400">
                    No active Gmail account connected. Connect one in{" "}
                    <Link href="/app/accounts" className="text-blue-400 hover:underline">Email Accounts</Link>.
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
              <h2 className="text-sm font-bold text-white uppercase tracking-wider">I. AI Reply Classifier & CRM Updater</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <input
                  value={replySenderEmail}
                  onChange={(e) => setReplySenderEmail(e.target.value)}
                  placeholder="Prospect email (e.g. info@clinic.com)"
                  className="px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none"
                />
                <input
                  value={replyBizName}
                  onChange={(e) => setReplyBizName(e.target.value)}
                  placeholder="Business Name"
                  className="px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none"
                />
              </div>
              <input
                value={replySubject}
                onChange={(e) => setReplySubject(e.target.value)}
                placeholder="Email Subject"
                className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none"
              />
              <textarea
                rows={3}
                value={replyBody}
                onChange={(e) => setReplyBody(e.target.value)}
                placeholder="Paste incoming prospect reply text here..."
                className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none"
              />
              <button
                type="button"
                disabled={busy === "reply"}
                onClick={() => void handleClassifyReply()}
                className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white disabled:opacity-50"
              >
                {busy === "reply" ? "Classifying & Updating CRM..." : "Classify Reply, Stop Follow-Ups & Update CRM"}
              </button>

              <div className="space-y-2 max-h-64 overflow-y-auto pt-2">
                {replies.map((r) => (
                  <div key={r.id} className="rounded-xl bg-[#070b14] border border-white/10 p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-white">{r.sender_email}</span>
                      <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[10px] font-bold">
                        {r.classification} ({Math.round(Number(r.confidence || 0.8) * 100)}%)
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300">{r.reply_text}</p>
                    <div className="rounded-lg bg-white/[0.03] border border-white/10 p-2 text-[11px] text-emerald-200">
                      <div className="font-semibold text-slate-300 mb-0.5">Suggested Reply Draft ({r.reply_status}):</div>
                      {r.suggested_reply_body}
                    </div>
                    {r.reply_status !== "APPROVED_READY" && (
                      <button
                        type="button"
                        onClick={() => void handleApproveReplyDraft(r.id, r.suggested_reply_body)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 text-[10px] font-bold"
                      >
                        Approve Draft for Sending
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right: Follow-Up Assistant & Proposals */}
          <div className="lg:col-span-6 space-y-4">
            <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-white uppercase tracking-wider">K. Compliant Follow-Up Assistant</h2>
                <button
                  type="button"
                  disabled={busy === "followups"}
                  onClick={() => void handleSuggestFollowups()}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white"
                >
                  Generate Safe Follow-Up Suggestions
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Eligible sent prospects awaiting reply (strictly excludes replied, opted-out, and suppression-listed addresses): <strong>{followupCandidates.length}</strong>.
              </p>
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {followupSuggestions.map((s) => (
                  <div key={s.recipient_id} className="rounded-xl bg-[#070b14] border border-white/10 p-3 text-xs space-y-1">
                    <div className="font-bold text-white">{s.business_name} ({s.email})</div>
                    <div className="text-[11px] text-blue-300">{s.suggested_subject}</div>
                    <pre className="whitespace-pre-wrap text-[11px] text-slate-300 font-sans">{s.suggested_followup_body}</pre>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
              <h2 className="text-sm font-bold text-white uppercase tracking-wider">L. Proposal & Meeting Prep Assistant</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <select
                  value={propLeadId}
                  onChange={(e) => setPropLeadId(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none"
                >
                  <option value="">-- Link to Lead (Optional) --</option>
                  {leads.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.business_name || l.domain}
                    </option>
                  ))}
                </select>
                <input
                  value={propBizName}
                  onChange={(e) => setPropBizName(e.target.value)}
                  placeholder="Or type Prospect Business Name..."
                  className="px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none"
                />
              </div>
              <textarea
                rows={2}
                value={propNotes}
                onChange={(e) => setPropNotes(e.target.value)}
                placeholder="Call requirements, pain points, or budget notes..."
                className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-white/10 text-xs text-white outline-none"
              />
              <button
                type="button"
                disabled={busy === "proposal"}
                onClick={() => void handleGenerateProposal()}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white disabled:opacity-50"
              >
                {busy === "proposal" ? "Generating Proposal..." : "Generate Grounded Proposal & Meeting Prep"}
              </button>

              <div className="space-y-2.5 max-h-72 overflow-y-auto pt-2">
                {proposals.map((p) => (
                  <div key={p.id} className="rounded-xl bg-[#070b14] border border-white/10 p-3.5 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-white">{p.proposal_subject}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          p.approval_status === "APPROVED"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-amber-500/20 text-amber-300"
                        }`}
                      >
                        {p.approval_status}
                      </span>
                    </div>
                    <pre className="whitespace-pre-wrap text-[11px] text-slate-300 font-sans bg-white/[0.02] p-2.5 rounded-lg">
                      {p.proposal_body}
                    </pre>
                    {p.approval_status !== "APPROVED" && (
                      <button
                        type="button"
                        onClick={() => void handleApproveProposal(p.id)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                      >
                        Approve Proposal & Advance CRM Stage
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: DAILY BUSINESS INTELLIGENCE REPORT */}
      {activeTab === "reports" && (
        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white uppercase tracking-wider">M. Business Intelligence & Operations Report</h2>
              <p className="text-[11px] text-slate-400">
                Computed strictly from persisted PostgreSQL workspace records — separates Completed & Verified work from Pending backlog.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleDownloadReportCsv()}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white inline-flex items-center gap-2"
            >
              <Download className="h-4 w-4" /> Export Intelligence CSV
            </button>
          </div>

          {report ? (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="rounded-xl bg-[#070b14] border border-emerald-500/20 p-4 space-y-2">
                <div className="text-xs font-bold text-emerald-300 uppercase">Completed & Verified</div>
                {Object.entries(report.completed_and_verified || {}).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between text-xs border-b border-white/5 py-1">
                    <span className="text-slate-400 capitalize">{k.replace(/_/g, " ")}</span>
                    <strong className="text-white">{String(v)}</strong>
                  </div>
                ))}
              </div>

              <div className="rounded-xl bg-[#070b14] border border-amber-500/20 p-4 space-y-2">
                <div className="text-xs font-bold text-amber-300 uppercase">Pending & Backlog</div>
                {Object.entries(report.pending || {}).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between text-xs border-b border-white/5 py-1">
                    <span className="text-slate-400 capitalize">{k.replace(/_/g, " ")}</span>
                    <strong className="text-white">{String(v)}</strong>
                  </div>
                ))}

                <div className="text-xs font-bold text-rose-300 uppercase pt-3">Provider Diagnostics</div>
                {Object.entries(report.provider_diagnostics || {}).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between text-xs border-b border-white/5 py-1">
                    <span className="text-slate-400 capitalize">{k.replace(/_/g, " ")}</span>
                    <strong className="text-white">{String(v)}</strong>
                  </div>
                ))}
              </div>

              <div className="rounded-xl bg-[#070b14] border border-blue-500/20 p-4 space-y-2">
                <div className="text-xs font-bold text-blue-300 uppercase">Lead Score Distribution</div>
                {Object.entries(report.lead_score_distribution || {}).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between text-xs border-b border-white/5 py-1">
                    <span className="text-slate-400 capitalize">{k.replace(/_/g, " ")}</span>
                    <strong className="text-white">{String(v)}</strong>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400">No report metrics available.</p>
          )}
        </div>
      )}
    </div>
  );
}
