"use client";

import React, { useEffect, useState } from "react";
import { Check, X, Sparkles, Crown, Zap, Building2, Rocket } from "lucide-react";

export interface V3PlanSelection {
  planKey: "STARTER" | "PROFESSIONAL" | "BUSINESS" | "AGENCY";
  planName: string;
  currency: "PKR" | "USD";
  billingInterval: "monthly" | "yearly";
  amount: number;
  displayPrice: string;
  isStartingFrom: boolean;
  quotas: Record<string, { limit: number; label: string; unit: string }>;
}

const YEARLY_FALLBACK: Record<
  string,
  Record<"PKR" | "USD", { display: string; amount: number; monthlyEq: string; savings: string; startingFrom?: boolean }>
> = {
  STARTER: {
    USD: { display: "$80", amount: 80, monthlyEq: "$9/mo", savings: "Save $28/yr (vs $108/yr)" },
    PKR: { display: "PKR 13,324", amount: 13324, monthlyEq: "PKR 1,499/mo", savings: "Save PKR 4,664/yr (26% OFF)" },
  },
  PROFESSIONAL: {
    USD: { display: "$177", amount: 177, monthlyEq: "$19/mo", savings: "Save $51/yr (vs $228/yr)" },
    PKR: { display: "PKR 37,254", amount: 37254, monthlyEq: "PKR 3,999/mo", savings: "Save PKR 10,734/yr (22% OFF)" },
  },
  BUSINESS: {
    USD: { display: "$440", amount: 440, monthlyEq: "$49/mo", savings: "Save $148/yr (vs $588/yr)" },
    PKR: { display: "PKR 80,807", amount: 80807, monthlyEq: "PKR 8,999/mo", savings: "Save PKR 27,181/yr (25% OFF)" },
  },
  AGENCY: {
    USD: { display: "$890+", amount: 890, monthlyEq: "$99+/mo", savings: "Save $298+/yr (vs $1,188+/yr)", startingFrom: true },
    PKR: { display: "PKR 179,789+", amount: 179789, monthlyEq: "PKR 19,999+/mo", savings: "Save PKR 60,199+/yr (25% OFF)", startingFrom: true },
  },
};

export function V3PlanSelector({
  initialPlan = "PROFESSIONAL",
  initialCurrency = "USD",
  initialInterval = "monthly",
  activePlanKey,
  onSelect,
  renderCta,
}: {
  initialPlan?: string;
  initialCurrency?: string;
  initialInterval?: string;
  activePlanKey?: string | null;
  onSelect?: (sel: V3PlanSelection) => void;
  renderCta?: (sel: V3PlanSelection) => React.ReactNode;
}) {
  const [plans, setPlans] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [billingInterval, setBillingInterval] = useState<"monthly" | "yearly">(
    String(initialInterval || "").toLowerCase() === "yearly" ? "yearly" : "monthly"
  );
  const [currency, setCurrency] = useState<"PKR" | "USD">(
    String(initialCurrency || "").toUpperCase() === "PKR" ? "PKR" : "USD"
  );
  const [selectedPlanKey, setSelectedPlanKey] = useState<string>(
    ["STARTER", "PROFESSIONAL", "BUSINESS", "AGENCY"].includes(String(initialPlan || "").toUpperCase())
      ? String(initialPlan).toUpperCase()
      : "PROFESSIONAL"
  );

  useEffect(() => {
    async function loadCatalog() {
      setLoading(true);
      try {
        const res = await fetch("/api/plans", { cache: "no-store" });
        if (res.ok) {
          const d = await res.json();
          if (Array.isArray(d.plans)) setPlans(d.plans);
        }
      } finally {
        setLoading(false);
      }
    }
    void loadCatalog();
  }, []);

  const resolvePriceForPlan = (plan: any, cur: "PKR" | "USD", interval: "monthly" | "yearly") => {
    if (interval === "yearly") {
      const fb = YEARLY_FALLBACK[plan.plan_key]?.[cur] || YEARLY_FALLBACK[plan.plan_key]?.USD;
      const yr = plan?.prices_by_interval?.yearly?.[cur] || fb;
      const meta = plan?.yearly_meta?.[cur] || fb;
      return {
        currency: cur,
        amount: Number(yr?.amount ?? meta?.amount ?? 0),
        display_price: String(yr?.display_price || yr?.display || meta?.display || (cur === "PKR" ? "PKR 0" : "$0")),
        is_starting_from: Boolean(yr?.is_starting_from || meta?.startingFrom || plan.plan_key === "AGENCY"),
        savingsText: String(meta?.savingsText || meta?.savings || fb?.savings || ""),
        monthlyEquivalent: String(meta?.monthlyEquivalent || meta?.monthlyEq || fb?.monthlyEq || ""),
      };
    }
    const p = plan?.prices_by_interval?.monthly?.[cur] || plan?.prices?.[cur] || { amount: 0, display_price: cur === "PKR" ? "PKR 0" : "$0", is_starting_from: false };
    return {
      currency: cur,
      amount: Number(p.amount || 0),
      display_price: String(p.display_price || ""),
      is_starting_from: Boolean(p.is_starting_from),
      savingsText: "",
      monthlyEquivalent: "",
    };
  };

  const buildSelection = (plan: any, cur: "PKR" | "USD", interval: "monthly" | "yearly"): V3PlanSelection => {
    const resolved = resolvePriceForPlan(plan, cur, interval);
    return {
      planKey: plan.plan_key,
      planName: plan.name,
      currency: resolved.currency,
      billingInterval: interval,
      amount: resolved.amount,
      displayPrice: resolved.display_price,
      isStartingFrom: resolved.is_starting_from,
      quotas: plan.quotas || {},
    };
  };

  useEffect(() => {
    const found = plans.find((p) => p.plan_key === selectedPlanKey) || plans[0];
    if (found && onSelect) {
      onSelect(buildSelection(found, currency, billingInterval));
    }
  }, [plans, selectedPlanKey, currency, billingInterval]); // eslint-disable-line react-hooks/exhaustive-deps

  const iconForPlan = (k: string) => {
    if (k === "STARTER") return <Zap className="h-4 w-4 text-sky-400" />;
    if (k === "PROFESSIONAL") return <Rocket className="h-4 w-4 text-amber-400" />;
    if (k === "BUSINESS") return <Crown className="h-4 w-4 text-purple-400" />;
    return <Building2 className="h-4 w-4 text-emerald-400" />;
  };

  const highlightsForPlan = (p: any): Array<{ label: string; ok: boolean }> => {
    const f = p.features || {};
    const q = p.quotas || {};
    const wfLimit = q.active_workflows?.limit;
    const runLimit = q.monthly_workflow_executions?.limit;
    return [
      { label: `${wfLimit ?? 2} Active Visual Workflows`, ok: true },
      { label: `${Number(runLimit || 500).toLocaleString()} Workflow Runs / mo`, ok: true },
      { label: "Find Leads, Saved Leads & Starter CRM", ok: Boolean(f.lead_scraper) },
      { label: "Email Campaigns & Follow-Up Sequences", ok: Boolean(f.email_campaigns) },
      { label: "Contact Enrichment & Gmail Deliverability", ok: Boolean(f.contact_enrichment) },
      { label: "AI Agent Builder & Knowledge Base", ok: Boolean(f.ai_agents) },
      { label: "Sandboxed JS/Script Nodes & Developer API", ok: Boolean(f.workflow_code_execution) },
      { label: "Negative Review Intel & Lead Distribution", ok: Boolean(f.negative_review_intelligence) },
      { label: "Multi-Client Agency Workspaces", ok: Boolean(f.team_workspaces) },
    ];
  };

  if (loading) {
    return <div className="py-12 text-center text-xs text-slate-400">Loading plans catalog from database...</div>;
  }

  const chosenObj = plans.find((p) => p.plan_key === selectedPlanKey) || plans[0];

  return (
    <div className="space-y-8">
      {/* Controls Row: Billing Frequency Toggle + Market Currency */}
      <div className="flex flex-wrap items-center justify-center gap-4">
        <div className="inline-flex rounded-xl border border-white/10 bg-[#0d121f] p-1">
          <button
            type="button"
            onClick={() => setBillingInterval("monthly")}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              billingInterval === "monthly" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setBillingInterval("yearly")}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
              billingInterval === "yearly" ? "bg-amber-500 text-slate-950" : "text-slate-400 hover:text-white"
            }`}
          >
            <span>Yearly</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded font-black ${billingInterval === "yearly" ? "bg-black/20 text-slate-950" : "bg-emerald-500/20 text-emerald-300"}`}>
              Save ~25%
            </span>
          </button>
        </div>

        <div className="inline-flex rounded-xl border border-white/10 bg-[#0d121f] p-1">
          <button
            type="button"
            onClick={() => setCurrency("PKR")}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              currency === "PKR" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            Pakistan (PKR)
          </button>
          <button
            type="button"
            onClick={() => setCurrency("USD")}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              currency === "USD" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            International (USD)
          </button>
        </div>
      </div>

      {/* 4 Official Tiers Grid (Shows ONLY 4 Monthly OR 4 Yearly plans) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        {plans.map((plan) => {
          const isSelected = plan.plan_key === selectedPlanKey;
          const isCurrent = String(activePlanKey || "").toUpperCase() === plan.plan_key;
          const resolved = resolvePriceForPlan(plan, currency, billingInterval);
          const items = highlightsForPlan(plan);

          return (
            <div
              key={plan.plan_key}
              onClick={() => setSelectedPlanKey(plan.plan_key)}
              className={`cursor-pointer rounded-2xl border p-5 flex flex-col justify-between transition-all ${
                isSelected
                  ? "border-blue-500 bg-gradient-to-b from-[#131d36] to-[#0a0f1c] ring-2 ring-blue-500/30"
                  : plan.plan_key === "PROFESSIONAL"
                  ? "border-amber-500/40 bg-[#0d1322] hover:border-amber-400"
                  : "border-white/10 bg-[#0b101b] hover:border-white/25"
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold text-white text-base">
                    {iconForPlan(plan.plan_key)}
                    <span>{plan.name}</span>
                  </div>
                  {isCurrent ? (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">ACTIVE</span>
                  ) : plan.badge_text ? (
                    <span className="text-[9px] px-2 py-0.5 rounded-full bg-white/10 text-slate-300 font-semibold">{plan.badge_text}</span>
                  ) : null}
                </div>

                <div>
                  <div className="text-3xl font-black text-white">
                    {resolved.display_price}
                    <span className="text-xs font-medium text-slate-400">
                      {billingInterval === "yearly" ? " / year" : " / month"}
                    </span>
                  </div>
                  {billingInterval === "yearly" && resolved.savingsText && (
                    <div className="mt-1 space-y-0.5">
                      <span className="inline-block text-[10px] font-bold text-emerald-300 bg-emerald-500/15 px-2 py-0.5 rounded border border-emerald-500/25">
                        {resolved.savingsText}
                      </span>
                      <div className="text-[10px] text-slate-400">Monthly standard: {resolved.monthlyEquivalent}</div>
                    </div>
                  )}
                  {plan.plan_key === "AGENCY" && (
                    <div className="text-[10px] text-amber-300 font-semibold mt-0.5">
                      Starting price · Custom quotas available
                    </div>
                  )}
                  <p className="text-[11px] text-slate-400 mt-1">{plan.tagline}</p>
                </div>

                <ul className="space-y-1.5 pt-2 border-t border-white/10 text-[11px]">
                  {items.map((it, idx) => (
                    <li key={idx} className={`flex items-start gap-1.5 ${it.ok ? "text-slate-200" : "text-slate-600"}`}>
                      {it.ok ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <X className="h-3.5 w-3.5 text-slate-600 shrink-0 mt-0.5" />
                      )}
                      <span>{it.label}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-4 mt-4 border-t border-white/10">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedPlanKey(plan.plan_key);
                  }}
                  className={`w-full py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    isSelected
                      ? "bg-blue-600 text-white"
                      : "bg-white/[0.06] hover:bg-white/[0.12] text-slate-200"
                  }`}
                >
                  {isSelected ? `Selected: ${plan.name}` : `Choose ${plan.name}`}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {chosenObj && renderCta && (
        <div className="rounded-2xl border border-blue-500/30 bg-[#0d1424] p-5 flex flex-wrap items-center justify-between gap-4">
          {(() => {
            const sel = buildSelection(chosenObj, currency, billingInterval);
            return (
              <>
                <div>
                  <div className="text-xs uppercase tracking-wider font-bold text-blue-400 flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" /> Selected Package Summary ({billingInterval.toUpperCase()})
                  </div>
                  <div className="text-lg font-extrabold text-white mt-0.5">
                    {sel.planName} — {sel.displayPrice} / {billingInterval === "yearly" ? "year" : "month"} ({sel.currency})
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Includes {chosenObj.quotas?.monthly_leads?.limit?.toLocaleString() || "-"} leads/mo • {chosenObj.quotas?.daily_emails?.limit || "-"} emails/day • {chosenObj.quotas?.active_workflows?.limit || "-"} active workflows
                  </div>
                </div>
                <div>{renderCta(sel)}</div>
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
}
