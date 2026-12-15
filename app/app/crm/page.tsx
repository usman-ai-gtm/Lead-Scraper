"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { CrmTeamNotesSection } from "@/components/crm/CrmTeamNotesSection";
import {
  Database, Plus, DollarSign, TrendingUp, CheckCircle2, AlertCircle,
  Building2, Users, RefreshCw, Layers, ListFilter, Send,
  Trash2, Search, ExternalLink, Sparkles, Download, Briefcase,
  ChevronRight, Award, MessageSquare, FileSpreadsheet, FileText,
  Edit3, Clock, Archive
} from "lucide-react";

export interface CRMDeal {
  id: number;
  title: string;
  company_name: string;
  amount: number;
  currency: string;
  stage: string;
  win_probability: number;
  payment_status: string;
  payment_method?: string | null;
  deal_date?: string | null;
  notes?: string | null;
  client_user_id?: number | null;
  client_name?: string | null;
  client_email?: string | null;
  contact_name?: string;
  contact_email?: string | null;
  contact_phone?: string | null;
  website?: string | null;
  expected_close_date?: string | null;
  created_at?: string;
  lead_score?: number;
  final_lead_score?: number;
  qualification_level?: string;
  buying_intent_score?: number;
  buying_intent_level?: string;
  buying_intent_category?: string;
  is_manual?: boolean;
  is_legacy_unverified?: boolean;
  source?: string;
}

const PIPELINE_STAGES = [
  "New Lead",
  "Qualified",
  "Contacted",
  "Replied",
  "Meeting",
  "Proposal",
  "Won",
  "Lost",
];

const PAYMENT_STATUSES = [
  "UNPAID",
  "Pending",
  "Approved",
  "Payment Received",
  "Rejected",
  "Cancelled",
  "Refunded",
];

function paymentBadge(status: string) {
  const s = String(status || "UNPAID").toLowerCase();
  if (s === "payment received" || s === "approved") {
    return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
  }
  if (s === "pending") {
    return "bg-amber-500/15 text-amber-300 border-amber-500/30";
  }
  if (s === "rejected" || s === "cancelled" || s === "refunded") {
    return "bg-rose-500/15 text-rose-300 border-rose-500/30";
  }
  return "bg-slate-800 text-slate-300 border-white/10";
}

function normalizeStage(stg: string): string {
  if (!stg) return "New Lead";
  const upper = stg.toUpperCase().trim();
  if (upper === "NEW" || upper === "NEW LEAD" || upper === "NEW_LEAD") return "New Lead";
  if (upper === "QUALIFIED") return "Qualified";
  if (upper === "CONTACTED") return "Contacted";
  if (upper === "REPLIED") return "Replied";
  if (upper === "MEETING") return "Meeting";
  if (upper === "PROPOSAL" || upper === "NEGOTIATION") return "Proposal";
  if (upper === "WON" || upper === "CLOSED WON" || upper === "CLOSED_WON") return "Won";
  if (upper === "LOST" || upper === "CLOSED LOST" || upper === "CLOSED_LOST") return "Lost";
  return "New Lead";
}

export default function CRMPage() {
  const { user } = useAuth();
  const isOwner =
    String(user?.role || "").toUpperCase() === "SUPER_ADMIN" ||
    String(user?.account_type || "").toUpperCase() === "MASTER_OWNER";

  const [deals, setDeals] = useState<CRMDeal[]>([]);
  const [legacyDeals, setLegacyDeals] = useState<CRMDeal[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<any[]>([]);
  const [summary, setSummary] = useState({
    total_deals: 0,
    pipeline_value: 0,
    confirmed_revenue: 0,
    pending_payments_count: 0,
    pending_payments_amount: 0,
    legacy_count: 0,
  });

  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"kanban" | "table" | "payments" | "companies" | "contacts" | "legacy">("kanban");
  const [searchQuery, setSearchQuery] = useState("");
  const [stageFilter, setStageFilter] = useState("ALL");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  // Create / Edit Deal Modal State
  const [dealModalOpen, setDealModalOpen] = useState(false);
  const [editingDealId, setEditingDealId] = useState<number | null>(null);
  const [newDealTitle, setNewDealTitle] = useState("");
  const [newDealCompany, setNewDealCompany] = useState("");
  const [newDealAmount, setNewDealAmount] = useState<string>("0");
  const [newDealCurrency, setNewDealCurrency] = useState<"USD" | "PKR">("USD");
  const [newDealStage, setNewDealStage] = useState("New Lead");
  const [newDealWinP, setNewDealWinP] = useState(0);
  const [newDealPaymentStatus, setNewDealPaymentStatus] = useState("UNPAID");
  const [newDealPaymentMethod, setNewDealPaymentMethod] = useState("");
  const [newDealDate, setNewDealDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newDealClientUserId, setNewDealClientUserId] = useState<string>("");
  const [newDealNotes, setNewDealNotes] = useState("");
  const [newDealContact, setNewDealContact] = useState("");
  const [newDealWebsite, setNewDealWebsite] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const loadDeals = async (includeLegacy = false) => {
    setLoading(true);
    try {
      const res = await api.get<any>(`/crm/deals${includeLegacy || activeTab === "legacy" ? "?include_legacy=true" : ""}`);
      const dealList = Array.isArray(res?.deals) ? res.deals : [];
      setDeals(dealList.map((d: any) => ({ ...d, stage: normalizeStage(d.stage) })));
      if (Array.isArray(res?.legacy_deals)) {
        setLegacyDeals(res.legacy_deals);
      }
      if (res?.summary) {
        setSummary(res.summary);
      }
      if (Array.isArray(res?.clients)) {
        setClients(res.clients);
      }
      if (Array.isArray(res?.payment_requests)) {
        setPaymentRequests(res.payment_requests);
      }
    } catch (e: any) {
      setFeedback({ type: "err", msg: e?.message || "Failed to load CRM deals." });
      setDeals([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDeals(activeTab === "legacy");
  }, [activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const openCreateModal = () => {
    setEditingDealId(null);
    setNewDealTitle("");
    setNewDealCompany("");
    setNewDealAmount("0");
    setNewDealCurrency("USD");
    setNewDealStage("New Lead");
    setNewDealWinP(0);
    setNewDealPaymentStatus("UNPAID");
    setNewDealPaymentMethod("");
    setNewDealDate(new Date().toISOString().slice(0, 10));
    setNewDealClientUserId("");
    setNewDealNotes("");
    setNewDealContact("");
    setNewDealWebsite("");
    setDealModalOpen(true);
  };

  const openEditModal = (d: CRMDeal) => {
    setEditingDealId(d.id);
    setNewDealTitle(d.title || "");
    setNewDealCompany(d.company_name || "");
    setNewDealAmount(String(d.amount ?? 0));
    setNewDealCurrency(d.currency === "PKR" ? "PKR" : "USD");
    setNewDealStage(normalizeStage(d.stage));
    setNewDealWinP(Number(d.win_probability ?? 0));
    setNewDealPaymentStatus(d.payment_status || "UNPAID");
    setNewDealPaymentMethod(d.payment_method || "");
    setNewDealDate(d.deal_date || new Date().toISOString().slice(0, 10));
    setNewDealClientUserId(d.client_user_id ? String(d.client_user_id) : "");
    setNewDealNotes(d.notes || "");
    setNewDealContact(d.contact_name || "");
    setNewDealWebsite(d.website || "");
    setDealModalOpen(true);
  };

  const handleStageChange = async (dealId: number, targetStage: string) => {
    try {
      await api.patch(`/crm/deals/${dealId}`, { stage: targetStage });
      await loadDeals();
    } catch (e: any) {
      setFeedback({ type: "err", msg: e?.message || "Failed to update stage." });
    }
  };

  const advanceStage = (dealId: number) => {
    const found = deals.find((d) => d.id === dealId);
    if (!found) return;
    const currentIndex = PIPELINE_STAGES.indexOf(found.stage);
    if (currentIndex >= 0 && currentIndex < PIPELINE_STAGES.length - 2) {
      void handleStageChange(dealId, PIPELINE_STAGES[currentIndex + 1]);
    } else if (found.stage === "Proposal") {
      void handleStageChange(dealId, "Won");
    }
  };

  const handleDeleteDeal = async (dealId: number) => {
    try {
      await api.delete(`/crm/deals/${dealId}`);
      setFeedback({ type: "ok", msg: "Deal removed from database." });
      await loadDeals();
    } catch (e: any) {
      setFeedback({ type: "err", msg: e?.message || "Delete failed." });
    }
  };

  const handleSaveDeal = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setFeedback(null);
    try {
      const amt = Math.max(0, Number(newDealAmount) || 0);
      const selectedClient = clients.find((c) => String(c.id) === newDealClientUserId);
      const payload = {
        title: newDealTitle.trim() || `${newDealCompany.trim() || selectedClient?.full_name || "Client"} — Commercial Deal`,
        company_name: newDealCompany.trim() || selectedClient?.full_name || "",
        amount: amt,
        currency: newDealCurrency,
        stage: newDealStage,
        win_probability: Number(newDealWinP) || 0,
        payment_status: newDealPaymentStatus,
        payment_method: newDealPaymentMethod.trim() || null,
        deal_date: newDealDate || null,
        client_user_id: newDealClientUserId ? Number(newDealClientUserId) : null,
        notes: newDealNotes.trim() || null,
        contact_name: newDealContact.trim() || selectedClient?.full_name || undefined,
        website: newDealWebsite.trim() || undefined,
      };

      if (editingDealId) {
        await api.patch(`/crm/deals/${editingDealId}`, payload);
        setFeedback({ type: "ok", msg: "Deal updated in database." });
      } else {
        await api.post("/crm/deals", payload);
        setFeedback({ type: "ok", msg: "Genuine deal created in database." });
      }

      setDealModalOpen(false);
      await loadDeals();
    } catch (e: any) {
      setFeedback({ type: "err", msg: e?.message || "Failed to save deal." });
    } finally {
      setIsSaving(false);
    }
  };

  const handleReviewSubmission = async (subId: number, action: "APPROVE" | "REJECT") => {
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/payments/submissions/${subId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "err", msg: data?.detail || data?.error || "Failed to review payment request." });
        return;
      }
      setFeedback({
        type: "ok",
        msg: action === "APPROVE" ? `Payment request #${subId} approved & subscription activated.` : `Payment request #${subId} rejected.`,
      });
      await loadDeals();
    } catch (e: any) {
      setFeedback({ type: "err", msg: e?.message || "Review failed." });
    }
  };

  const handleExport = (fmt: "csv" | "xlsx" | "pdf") => {
    window.open(`/api/crm/deals?format=${fmt}`, "_blank");
  };

  const companiesList = useMemo(() => {
    const map = new Map<string, { company_name: string; website?: string | null; totalAmount: number; dealCount: number }>();
    deals.forEach((d) => {
      const key = (d.company_name || "Unknown").toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          company_name: d.company_name,
          website: d.website,
          totalAmount: d.amount || 0,
          dealCount: 1,
        });
      } else {
        const item = map.get(key)!;
        item.totalAmount += d.amount || 0;
        item.dealCount += 1;
      }
    });
    return Array.from(map.values());
  }, [deals]);

  const contactsList = useMemo(() => {
    const list: any[] = [];
    deals.forEach((d) => {
      if (d.contact_email || d.contact_name || d.client_email) {
        list.push({
          id: d.id,
          name: d.client_name || d.contact_name || "Contact",
          email: d.client_email || d.contact_email || "No email on record",
          phone: d.contact_phone,
          company: d.company_name,
          stage: d.stage,
        });
      }
    });
    return list;
  }, [deals]);

  const filteredDeals = useMemo(() => {
    return deals.filter((d) => {
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        !q ||
        d.title.toLowerCase().includes(q) ||
        d.company_name.toLowerCase().includes(q) ||
        (d.contact_email && d.contact_email.toLowerCase().includes(q)) ||
        (d.client_email && d.client_email.toLowerCase().includes(q));
      const matchesStage = stageFilter === "ALL" || d.stage === stageFilter;
      return matchesSearch && matchesStage;
    });
  }, [deals, searchQuery, stageFilter]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Header & Financial Summary */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-6 shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/[0.06] pb-5 mb-5">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-xs font-bold uppercase tracking-wider text-blue-400 bg-blue-500/10 px-2.5 py-0.5 rounded border border-blue-500/20 flex items-center gap-1.5">
                <Database className="h-3.5 w-3.5" />
                Verified Deals & Payment Ledger
              </span>
              <span className="text-[11px] text-slate-400">PostgreSQL Live Sync</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white">CRM &amp; Sales Pipeline</h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Confirmed revenue only counts explicitly approved or received transactions. Unconfirmed requests and auto-captured prospects start at $0.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExport("csv")}
              className="px-3 py-2 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5"
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </button>
            <button
              type="button"
              onClick={() => handleExport("xlsx")}
              className="px-3 py-2 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> XLSX
            </button>
            <button
              type="button"
              onClick={() => handleExport("pdf")}
              className="px-3 py-2 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5"
            >
              <FileText className="h-3.5 w-3.5" /> PDF
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-xl shadow-glow-sm transition-all"
            >
              <Plus className="h-4 w-4" />
              <span>Create Deal</span>
            </button>
            <button
              type="button"
              onClick={() => loadDeals()}
              className="p-2 text-slate-400 hover:text-white rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/10 transition"
              title="Refresh CRM from DB"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`p-3 mb-5 rounded-xl border text-xs flex items-center gap-2 ${
              feedback.type === "ok"
                ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                : "bg-rose-500/10 border-rose-500/25 text-rose-300"
            }`}
          >
            {feedback.type === "ok" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.msg}</span>
          </div>
        )}

        {/* 4 Truthful Financial Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.06]">
            <div className="text-[11px] text-slate-400 font-medium flex items-center gap-1.5 mb-1">
              <DollarSign className="h-3.5 w-3.5 text-blue-400" />
              <span>Open Pipeline Value</span>
            </div>
            <div className="text-xl sm:text-2xl font-black text-white font-mono">
              ${Number(summary.pipeline_value || 0).toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">Across {summary.total_deals} active deals</div>
          </div>

          <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.06]">
            <div className="text-[11px] text-slate-400 font-medium flex items-center gap-1.5 mb-1">
              <Award className="h-3.5 w-3.5 text-emerald-400" />
              <span>Confirmed Received Revenue</span>
            </div>
            <div className="text-xl sm:text-2xl font-black text-emerald-400 font-mono">
              ${Number(summary.confirmed_revenue || 0).toLocaleString()}
            </div>
            <div className="text-[10px] text-emerald-500/80 mt-0.5">Approved &amp; Payment Received only</div>
          </div>

          <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.06]">
            <div className="text-[11px] text-slate-400 font-medium flex items-center gap-1.5 mb-1">
              <Clock className="h-3.5 w-3.5 text-amber-400" />
              <span>Pending Payment Requests</span>
            </div>
            <div className="text-xl sm:text-2xl font-black text-amber-300 font-mono">
              {paymentRequests.filter((p) => String(p.status).toUpperCase() === "PENDING").length}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">Not counted in revenue until approved</div>
          </div>

          <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.06]">
            <div className="text-[11px] text-slate-400 font-medium flex items-center gap-1.5 mb-1">
              <Briefcase className="h-3.5 w-3.5 text-purple-400" />
              <span>Tracked Companies</span>
            </div>
            <div className="text-xl sm:text-2xl font-black text-white font-mono">{companiesList.length}</div>
            <div className="text-[10px] text-slate-500 mt-0.5">Active accounts in CRM</div>
          </div>
        </div>

        {/* View Switcher Tabs */}
        <div className="flex items-center justify-between gap-4 mt-6 pt-5 border-t border-white/[0.06] flex-wrap">
          <div className="flex flex-wrap rounded-xl bg-white/[0.03] border border-white/10 p-1 text-xs gap-1">
            <button
              type="button"
              onClick={() => setActiveTab("kanban")}
              className={`px-3.5 py-1.5 rounded-lg font-semibold transition-all flex items-center gap-1.5 ${
                activeTab === "kanban" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Kanban</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("table")}
              className={`px-3.5 py-1.5 rounded-lg font-semibold transition-all flex items-center gap-1.5 ${
                activeTab === "table" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <ListFilter className="h-3.5 w-3.5" />
              <span>Deals ({deals.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("payments")}
              className={`px-3.5 py-1.5 rounded-lg font-semibold transition-all flex items-center gap-1.5 ${
                activeTab === "payments" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <TrendingUp className="h-3.5 w-3.5" />
              <span>Payment Requests ({paymentRequests.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("companies")}
              className={`px-3.5 py-1.5 rounded-lg font-semibold transition-all flex items-center gap-1.5 ${
                activeTab === "companies" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              <span>Companies ({companiesList.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("contacts")}
              className={`px-3.5 py-1.5 rounded-lg font-semibold transition-all flex items-center gap-1.5 ${
                activeTab === "contacts" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>Contacts ({contactsList.length})</span>
            </button>
            {summary.legacy_count > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab("legacy")}
                className={`px-3.5 py-1.5 rounded-lg font-semibold transition-all flex items-center gap-1.5 ${
                  activeTab === "legacy" ? "bg-amber-600 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                <Archive className="h-3.5 w-3.5" />
                <span>Reconciled Legacy ({summary.legacy_count})</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* KANBAN */}
      {activeTab === "kanban" && (
        <div className="flex gap-4 overflow-x-auto pb-6 min-h-[540px]">
          {PIPELINE_STAGES.map((stg) => {
            const dealsInStage = deals.filter((d) => d.stage === stg);
            const stageTotal = dealsInStage.reduce((acc, d) => acc + (d.amount || 0), 0);

            return (
              <div
                key={stg}
                className="w-72 shrink-0 rounded-2xl border border-white/[0.08] bg-[#090d16] flex flex-col"
              >
                <div className="p-3.5 border-b border-white/[0.06] flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-white">{stg}</span>
                    <span className="text-[10px] text-slate-400 font-mono bg-white/5 px-2 py-0.5 rounded-full">
                      {dealsInStage.length}
                    </span>
                  </div>
                  <span className="text-xs font-mono text-blue-400 font-bold">
                    ${stageTotal.toLocaleString()}
                  </span>
                </div>

                <div className="p-2.5 space-y-2.5 flex-1 overflow-y-auto max-h-[500px]">
                  {dealsInStage.length === 0 ? (
                    <div className="text-center py-10 text-[11px] text-slate-600 border border-dashed border-white/5 rounded-xl">
                      No deals in this stage
                    </div>
                  ) : (
                    dealsInStage.map((deal) => (
                      <div
                        key={deal.id}
                        className="rounded-xl border border-white/[0.07] bg-[#0c121e] p-3.5 hover:border-blue-500/40 transition-all space-y-2.5 group"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-bold text-xs text-white leading-tight">{deal.title}</div>
                            <div className="text-[11px] text-slate-400 mt-0.5">{deal.company_name}</div>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(deal)}
                              className="text-slate-500 hover:text-blue-400 p-1"
                              title="Edit Deal & Payment"
                            >
                              <Edit3 className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteDeal(deal.id)}
                              className="text-slate-500 hover:text-rose-400 p-1"
                              title="Delete Deal"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-xs pt-1">
                          <span className="font-black text-emerald-400 font-mono">
                            {deal.currency} {deal.amount.toLocaleString()}
                          </span>
                          <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${paymentBadge(deal.payment_status)}`}>
                            {deal.payment_status || "UNPAID"}
                          </span>
                        </div>

                        {(deal.final_lead_score || deal.lead_score || deal.buying_intent_level) && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {(deal.final_lead_score || deal.lead_score) && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/20 font-mono">
                                Score {deal.final_lead_score || deal.lead_score}/100
                              </span>
                            )}
                            {deal.buying_intent_level && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-300 border border-purple-500/20 font-mono">
                                {deal.buying_intent_level.replace(" INTENT", "")}
                              </span>
                            )}
                          </div>
                        )}

                        <div className="pt-2 border-t border-white/[0.05] flex items-center justify-between gap-1">
                          <select
                            value={deal.stage}
                            onChange={(e) => handleStageChange(deal.id, e.target.value)}
                            className="bg-transparent text-slate-400 hover:text-white font-medium text-[10px] focus:outline-none cursor-pointer max-w-[120px]"
                          >
                            {PIPELINE_STAGES.map((s) => (
                              <option key={s} value={s} className="bg-[#0c1017] text-white">
                                {s}
                              </option>
                            ))}
                          </select>

                          {deal.stage !== "Won" && deal.stage !== "Lost" && (
                            <button
                              type="button"
                              onClick={() => advanceStage(deal.id)}
                              className="px-2 py-1 rounded bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 text-[10px] font-bold flex items-center gap-1"
                            >
                              <span>Next</span>
                              <ChevronRight className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* DEALS TABLE */}
      {activeTab === "table" && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] overflow-hidden shadow-xl space-y-3 p-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="relative flex-1 w-full max-w-sm">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search deals, clients, emails..."
                className="w-full rounded-xl border border-white/10 bg-white/[0.03] pl-9 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto">
              <span className="text-[11px] text-slate-500">Stage:</span>
              <select
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value)}
                className="rounded-xl border border-white/10 bg-[#0b0f17] px-3 py-1.5 text-xs text-white"
              >
                <option value="ALL">All Stages</option>
                {PIPELINE_STAGES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.08] bg-white/[0.02] text-slate-400 uppercase tracking-wider font-semibold">
                <tr>
                  <th className="py-3 px-4">Deal &amp; Company</th>
                  <th className="py-3 px-4">Stage</th>
                  <th className="py-3 px-4">Payment Status</th>
                  <th className="py-3 px-4">Method &amp; Date</th>
                  <th className="py-3 px-4">Amount</th>
                  <th className="py-3 px-4">Client / Contact</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {filteredDeals.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-500 text-xs">
                      No active deals found. Financial totals remain $0 until real deals or confirmed payments exist.
                    </td>
                  </tr>
                ) : (
                  filteredDeals.map((d) => (
                    <tr key={d.id} className="hover:bg-white/[0.02] transition">
                      <td className="py-3 px-4">
                        <div className="font-bold text-white">{d.title}</div>
                        <div className="text-[11px] text-slate-400">{d.company_name}</div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20 font-bold text-[11px]">
                          {d.stage}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded border font-semibold text-[11px] ${paymentBadge(d.payment_status)}`}>
                          {d.payment_status || "UNPAID"}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[11px] text-slate-300">
                        <div>{d.payment_method || "—"}</div>
                        <div className="text-slate-500">{d.deal_date || String(d.created_at || "").slice(0, 10)}</div>
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-emerald-400">
                        {d.currency} {d.amount.toLocaleString()}
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-slate-300">{d.client_name || d.contact_name || "—"}</div>
                        <div className="text-[10px] text-slate-500">{d.client_email || d.contact_email || ""}</div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(d)}
                            className="p-1 text-slate-400 hover:text-blue-400"
                            title="Edit Deal"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteDeal(d.id)}
                            className="p-1 text-slate-500 hover:text-rose-400"
                            title="Delete"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CUSTOMER PAYMENT REQUESTS */}
      {activeTab === "payments" && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 shadow-xl space-y-4">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
            <div>
              <h3 className="text-sm font-bold text-white">Customer Payment Requests</h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Pending customer submissions do not increment confirmed revenue until reviewed and approved.
              </p>
            </div>
            {isOwner && (
              <Link
                href="/app/admin/payments"
                className="text-xs font-semibold text-blue-400 hover:text-blue-300"
              >
                Open Full Payments Center
              </Link>
            )}
          </div>
          {paymentRequests.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">No payment submissions recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/10 text-slate-400 uppercase text-[11px]">
                  <tr>
                    <th className="py-2.5 px-3">Request</th>
                    <th className="py-2.5 px-3">Client</th>
                    <th className="py-2.5 px-3">Plan</th>
                    <th className="py-2.5 px-3">Amount</th>
                    <th className="py-2.5 px-3">Method &amp; Ref</th>
                    <th className="py-2.5 px-3">Status</th>
                    {isOwner && <th className="py-2.5 px-3 text-right">Owner Review</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {paymentRequests.map((pr) => (
                    <tr key={pr.id}>
                      <td className="py-3 px-3 font-mono text-white">{pr.request_code || `#${pr.id}`}</td>
                      <td className="py-3 px-3">
                        <div className="text-slate-200">{pr.email || pr.username}</div>
                      </td>
                      <td className="py-3 px-3 text-slate-300">{pr.plan_label || pr.requested_plan_key || pr.requested_plan}</td>
                      <td className="py-3 px-3 font-mono text-emerald-300">
                        {(pr.billing_currency || pr.currency || "USD")} {Number(pr.quoted_amount ?? pr.agreed_price_usd ?? 0).toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-slate-400">
                        {pr.payment_method_name} {pr.payment_reference ? `• ${pr.payment_reference}` : ""}
                      </td>
                      <td className="py-3 px-3">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${paymentBadge(pr.status)}`}>
                          {pr.status}
                        </span>
                      </td>
                      {isOwner && (
                        <td className="py-3 px-3 text-right">
                          {String(pr.status).toUpperCase() === "PENDING" ? (
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleReviewSubmission(pr.id, "APPROVE")}
                                className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => handleReviewSubmission(pr.id, "REJECT")}
                                className="px-2.5 py-1 rounded bg-rose-600/20 hover:bg-rose-600/40 text-rose-300 text-[11px] font-bold border border-rose-500/30"
                              >
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-500">Reviewed</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* COMPANIES */}
      {activeTab === "companies" && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 shadow-xl space-y-4">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Building2 className="h-4 w-4 text-blue-400" />
              <span>Tracked Accounts &amp; Companies</span>
            </h3>
            <span className="text-xs text-slate-400 font-mono">{companiesList.length} Accounts</span>
          </div>
          {companiesList.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">No tracked companies in active CRM deals yet.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {companiesList.map((c, i) => (
                <div key={i} className="p-4 rounded-xl border border-white/[0.06] bg-white/[0.02] flex flex-col justify-between space-y-3">
                  <div>
                    <div className="font-bold text-white text-sm mb-1">{c.company_name}</div>
                    <div className="text-xs text-slate-400 flex items-center justify-between">
                      <span>{c.dealCount} deal{c.dealCount > 1 ? "s" : ""}</span>
                      <span className="font-mono font-bold text-emerald-400">${c.totalAmount.toLocaleString()}</span>
                    </div>
                  </div>
                  <div className="pt-3 border-t border-white/[0.04] flex items-center justify-between">
                    <Link
                      href={`/app/research?company=${encodeURIComponent(c.company_name)}`}
                      className="inline-flex items-center gap-1.5 text-xs text-purple-400 hover:text-purple-300 font-semibold"
                    >
                      <Sparkles className="h-3 w-3" /> <span>AI Research</span>
                    </Link>
                    {c.website && (
                      <a
                        href={c.website.startsWith("http") ? c.website : `https://${c.website}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-slate-400 hover:text-white text-xs flex items-center gap-1"
                      >
                        <span>Website</span> <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CONTACTS */}
      {activeTab === "contacts" && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 shadow-xl space-y-4">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Users className="h-4 w-4 text-emerald-400" />
              <span>Account Contacts</span>
            </h3>
            <span className="text-xs text-slate-400 font-mono">{contactsList.length} Contacts</span>
          </div>
          {contactsList.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">No contacts linked to active CRM deals yet.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {contactsList.map((ct) => (
                <div key={ct.id} className="p-4 rounded-xl border border-white/[0.06] bg-white/[0.02] flex flex-col justify-between space-y-3">
                  <div>
                    <div className="font-bold text-white text-sm mb-0.5">{ct.name}</div>
                    <div className="text-xs text-blue-400 font-medium mb-1">{ct.company}</div>
                    <div className="text-[11px] text-slate-300 font-mono">{ct.email}</div>
                    {ct.phone && <div className="text-[11px] text-slate-400 font-mono">{ct.phone}</div>}
                  </div>
                  <div className="pt-3 border-t border-white/[0.04] flex items-center justify-between">
                    <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-white/[0.04] text-slate-400">
                      {ct.stage}
                    </span>
                    <div className="flex items-center gap-2">
                      {ct.phone && (
                        <Link
                          href={`/app/whatsapp?phone=${encodeURIComponent(ct.phone)}`}
                          className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400 hover:text-emerald-300"
                        >
                          <MessageSquare className="h-3 w-3" /> <span>WhatsApp</span>
                        </Link>
                      )}
                      {ct.email && ct.email.includes("@") && (
                        <Link
                          href={`/app/outreach?contact_email=${encodeURIComponent(ct.email)}&company=${encodeURIComponent(ct.company)}`}
                          className="inline-flex items-center gap-1 text-xs font-bold text-blue-400 hover:text-blue-300"
                        >
                          <Send className="h-3 w-3" /> <span>Outreach</span>
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* LEGACY RECONCILED RECORDS ARCHIVE (Excluded from Financial Totals) */}
      {activeTab === "legacy" && (
        <div className="rounded-2xl border border-amber-500/20 bg-[#0c1017] p-5 shadow-xl space-y-4">
          <div className="border-b border-white/[0.06] pb-3">
            <h3 className="text-sm font-bold text-amber-300 flex items-center gap-2">
              <Archive className="h-4 w-4" />
              <span>Reconciled Legacy / Auto-Generated Records ({legacyDeals.length})</span>
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Preserved safely for audit history. Excluded from pipeline and revenue totals because they lacked verified manual confirmation or confirmed payments.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 text-slate-400">
                <tr>
                  <th className="py-2 px-3">Title</th>
                  <th className="py-2 px-3">Source</th>
                  <th className="py-2 px-3">Stage</th>
                  <th className="py-2 px-3">Legacy Value</th>
                  <th className="py-2 px-3">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {legacyDeals.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2.5 px-3 text-slate-200">{d.title}</td>
                    <td className="py-2.5 px-3 text-slate-400">{d.source}</td>
                    <td className="py-2.5 px-3 text-slate-400">{d.stage}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-400">${Number(d.amount || 0).toLocaleString()}</td>
                    <td className="py-2.5 px-3 text-slate-500">{String(d.created_at || "").slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <CrmTeamNotesSection />

      {/* CREATE / EDIT DEAL MODAL */}
      {dealModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="w-full max-w-lg rounded-2xl border border-white/20 bg-[#0c121e] p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-bold text-white">
              {editingDealId ? "Edit Deal & Payment Status" : "Create Genuine CRM Deal"}
            </h2>
            <form onSubmit={handleSaveDeal} className="space-y-3.5">
              {isOwner && clients.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Select Client Account (Optional)</label>
                  <select
                    value={newDealClientUserId}
                    onChange={(e) => {
                      setNewDealClientUserId(e.target.value);
                      const cl = clients.find((c) => String(c.id) === e.target.value);
                      if (cl && !newDealCompany) {
                        setNewDealCompany(cl.full_name || cl.email);
                      }
                    }}
                    className="w-full rounded-xl border border-white/10 bg-[#0b101b] px-3 py-2 text-xs text-white"
                  >
                    <option value="">-- External Company / Manual Client --</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.full_name || c.email} ({c.email}) — {c.plan}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Company / Account Name</label>
                  <input
                    type="text"
                    required
                    value={newDealCompany}
                    onChange={(e) => setNewDealCompany(e.target.value)}
                    placeholder="Client or Company name"
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Deal Title</label>
                  <input
                    type="text"
                    value={newDealTitle}
                    onChange={(e) => setNewDealTitle(e.target.value)}
                    placeholder="e.g. Agency Retainer / License"
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Currency</label>
                  <select
                    value={newDealCurrency}
                    onChange={(e) => setNewDealCurrency(e.target.value === "PKR" ? "PKR" : "USD")}
                    className="w-full rounded-xl border border-white/10 bg-[#0b101b] px-3 py-2 text-xs text-white"
                  >
                    <option value="USD">USD ($)</option>
                    <option value="PKR">PKR</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Agreed Amount</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={newDealAmount}
                    onChange={(e) => setNewDealAmount(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Deal Date</label>
                  <input
                    type="date"
                    value={newDealDate}
                    onChange={(e) => setNewDealDate(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Pipeline Stage</label>
                  <select
                    value={newDealStage}
                    onChange={(e) => setNewDealStage(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#0b101b] px-3 py-2 text-xs text-white"
                  >
                    {PIPELINE_STAGES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Payment Status</label>
                  <select
                    value={newDealPaymentStatus}
                    onChange={(e) => setNewDealPaymentStatus(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#0b101b] px-3 py-2 text-xs text-white"
                  >
                    {PAYMENT_STATUSES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Payment Method</label>
                  <input
                    type="text"
                    value={newDealPaymentMethod}
                    onChange={(e) => setNewDealPaymentMethod(e.target.value)}
                    placeholder="e.g. Bank Transfer, SadaPay, Stripe"
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Win Probability (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={newDealWinP}
                    onChange={(e) => setNewDealWinP(Number(e.target.value))}
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Deal Notes</label>
                <textarea
                  rows={2}
                  value={newDealNotes}
                  onChange={(e) => setNewDealNotes(e.target.value)}
                  placeholder="Agreement terms, deliverables, payment proof notes..."
                  className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white"
                />
              </div>

              <div className="pt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => setDealModalOpen(false)}
                  className="w-1/2 py-2.5 rounded-xl border border-white/10 text-xs font-semibold text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="w-1/2 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-glow-sm"
                >
                  {isSaving ? "Saving..." : editingDealId ? "Save Changes" : "Create Deal"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
