"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Crown,
  Zap,
  Sliders,
  Check,
  XCircle,
  Clock,
  RefreshCw,
  DollarSign,
  Database,
  MapPin,
  AlertCircle,
  Search,
  ChevronDown,
  Globe,
} from "lucide-react";
import {
  FixedOrCustomPlan,
  BuilderDurationUnit,
  FIXED_PLAN_SPECS,
  CUSTOM_UNIT_PRICING,
} from "@/lib/custom-plans";
import {
  GLOBAL_CURRENCIES,
  POPULAR_CURRENCY_CODES,
  findCurrencyMeta,
  searchGlobalCurrencies,
} from "@/lib/currencies-iso4217";

export interface FxRateItem {
  currency: string;
  rateFromUsd: number;
  source: string;
  isManualOverride: boolean;
  updatedAt: string;
}

export interface PlanSelectionValue {
  plan: FixedOrCustomPlan;
  durationUnit: BuilderDurationUnit | "years" | "lifetime";
  durationValue: number | null;
  includeGoogleMaps: boolean;
  priceUsd: number;
  leadAllowance: number;
  dailyEmailLimit: number;
  planLabel: string;
  currency: string;
  exchangeRate: number;
  convertedAmount: number;
  fxAvailable: boolean;
  fxSource: string;
  fxUpdatedAt?: string;
}

export function CustomPlanBuilder({
  initialPlan = "BASIC",
  initialUnit = "hours",
  initialQty = 1,
  initialCurrency = "USD",
  activePlanType,
  onChange,
  onPlanCommitted,
  ctaSlot,
}: {
  initialPlan?: FixedOrCustomPlan;
  initialUnit?: BuilderDurationUnit;
  initialQty?: number;
  initialCurrency?: string;
  activePlanType?: string | null;
  onChange?: (selection: PlanSelectionValue) => void;
  onPlanCommitted?: (selection: PlanSelectionValue) => void;
  ctaSlot?: (selection: PlanSelectionValue) => React.ReactNode;
}) {
  const [selectedPlan, setSelectedPlan] = useState<FixedOrCustomPlan>(initialPlan);
  const [durationUnit, setDurationUnit] = useState<BuilderDurationUnit>(initialUnit);
  const [quantity, setQuantity] = useState<number>(Math.max(1, initialQty || 1));
  const [includeMaps, setIncludeMaps] = useState<boolean>(true);
  const [currency, setCurrency] = useState<string>(initialCurrency || "USD");

  const [currencyMenuOpen, setCurrencyMenuOpen] = useState<boolean>(false);
  const [currencySearch, setCurrencySearch] = useState<string>("");
  const currencyMenuRef = useRef<HTMLDivElement>(null);

  const [rates, setRates] = useState<Record<string, FxRateItem>>({});
  const [fxLoading, setFxLoading] = useState<boolean>(true);
  const [fxError, setFxError] = useState<string | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (currencyMenuRef.current && !currencyMenuRef.current.contains(e.target as Node)) {
        setCurrencyMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const selectedCurrencyMeta = useMemo(() => findCurrencyMeta(currency), [currency]);
  const filteredGlobalCurrencies = useMemo(() => searchGlobalCurrencies(currencySearch), [currencySearch]);

  const loadRates = async () => {
    setFxLoading(true);
    setFxError(null);
    try {
      const res = await fetch("/api/payments/fx", { cache: "no-store" });
      if (!res.ok) throw new Error("Unable to load exchange rates");
      const data = await res.json();
      const map: Record<string, FxRateItem> = {};
      for (const r of data.rates || []) {
        map[String(r.currency).toUpperCase()] = r;
      }
      setRates(map);
    } catch {
      setFxError("Live currency conversion temporarily unavailable — showing base USD amounts cleanly.");
    } finally {
      setFxLoading(false);
    }
  };

  useEffect(() => {
    loadRates();
  }, []);

  const unitConfig = CUSTOM_UNIT_PRICING[durationUnit];
  const clampedQty = Math.min(unitConfig.maxQty, Math.max(unitConfig.minQty, Math.floor(Number(quantity) || 1)));

  const handleUnitChange = (u: BuilderDurationUnit) => {
    setDurationUnit(u);
    const maxForUnit = CUSTOM_UNIT_PRICING[u].maxQty;
    if (clampedQty > maxForUnit) setQuantity(maxForUnit);
    if (selectedPlan !== "CUSTOM") setSelectedPlan("CUSTOM");
  };

  const buildSelectionFor = (planOverride: FixedOrCustomPlan): PlanSelectionValue => {
    let priceUsd = FIXED_PLAN_SPECS.BASIC.priceUsd;
    let leadAllowance = FIXED_PLAN_SPECS.BASIC.leadAllowance;
    let dailyEmailLimit = FIXED_PLAN_SPECS.BASIC.dailyEmailLimit;
    let planLabel = "Basic Plan ($25 / 30 Days)";
    let durUnitOut: BuilderDurationUnit | "years" | "lifetime" = "days";
    let durValOut: number | null = 30;
    let mapsOut = false;

    if (planOverride === "ANNUAL" || planOverride === "LIFETIME") {
      priceUsd = FIXED_PLAN_SPECS.ANNUAL.priceUsd;
      leadAllowance = FIXED_PLAN_SPECS.ANNUAL.leadAllowance;
      dailyEmailLimit = FIXED_PLAN_SPECS.ANNUAL.dailyEmailLimit;
      planLabel = "Annual Pro ($100 / Year)";
      durUnitOut = "years";
      durValOut = 1;
      mapsOut = true;
    } else if (planOverride === "CUSTOM") {
      const rule = CUSTOM_UNIT_PRICING[durationUnit];
      priceUsd = Number((clampedQty * rule.usdPerUnit).toFixed(2));
      leadAllowance = clampedQty * rule.leadsPerUnit;
      dailyEmailLimit = rule.dailyEmailLimit;
      durUnitOut = durationUnit;
      durValOut = clampedQty;
      mapsOut = includeMaps;
      const unitWord = clampedQty === 1 ? rule.unitLabelSingular : rule.unitLabelPlural;
      planLabel = `Custom (${clampedQty} ${unitWord} • $${priceUsd} • ${leadAllowance.toLocaleString()} Leads)`;
    }

    const curMeta = findCurrencyMeta(currency);
    if (curMeta.code === "USD") {
      return {
        plan: planOverride,
        durationUnit: durUnitOut,
        durationValue: durValOut,
        includeGoogleMaps: mapsOut,
        priceUsd,
        leadAllowance,
        dailyEmailLimit,
        planLabel,
        currency: "USD",
        exchangeRate: 1,
        convertedAmount: priceUsd,
        fxAvailable: true,
        fxSource: "Base Pricing Currency",
      };
    }

    const fxItem = rates[curMeta.code];
    if (!fxItem || !Number.isFinite(Number(fxItem.rateFromUsd)) || Number(fxItem.rateFromUsd) <= 0) {
      return {
        plan: planOverride,
        durationUnit: durUnitOut,
        durationValue: durValOut,
        includeGoogleMaps: mapsOut,
        priceUsd,
        leadAllowance,
        dailyEmailLimit,
        planLabel,
        currency: "USD",
        exchangeRate: 1,
        convertedAmount: priceUsd,
        fxAvailable: false,
        fxSource: fxLoading ? "Loading exchange rates..." : "Conversion unavailable — pay USD",
      };
    }

    const rate = Number(fxItem.rateFromUsd);
    const rawConv = priceUsd * rate;
    const convertedAmount =
      curMeta.decimals === 0 ? Math.round(rawConv) : Number(rawConv.toFixed(curMeta.decimals));

    return {
      plan: planOverride,
      durationUnit: durUnitOut,
      durationValue: durValOut,
      includeGoogleMaps: mapsOut,
      priceUsd,
      leadAllowance,
      dailyEmailLimit,
      planLabel,
      currency: curMeta.code,
      exchangeRate: Number(rate.toFixed(4)),
      convertedAmount,
      fxAvailable: true,
      fxSource: curMeta.note ? `${fxItem.source} • ${curMeta.note}` : fxItem.source,
      fxUpdatedAt: fxItem.updatedAt,
    };
  };

  const selection: PlanSelectionValue = useMemo(
    () => buildSelectionFor(selectedPlan),
    [selectedPlan, durationUnit, clampedQty, includeMaps, currency, rates, fxLoading]
  );

  const handleCommitPlan = (planToSelect: FixedOrCustomPlan) => {
    setSelectedPlan(planToSelect);
    const nextSel = buildSelectionFor(planToSelect);
    if (onChange) onChange(nextSel);
    if (onPlanCommitted) onPlanCommitted(nextSel);
  };

  useEffect(() => {
    if (onChange) onChange(selection);
  }, [selection]);

  const formatTargetAmount = (usdAmount: number) => {
    const meta = findCurrencyMeta(selection.currency);
    if (selection.currency === "USD" || !selection.fxAvailable) return `$${usdAmount.toFixed(2)} USD`;
    const conv =
      meta.decimals === 0
        ? Math.round(usdAmount * selection.exchangeRate)
        : Number((usdAmount * selection.exchangeRate).toFixed(meta.decimals));
    return `${meta.symbol}${conv.toLocaleString()} ${meta.code}`;
  };

  return (
    <div className="space-y-6">
      {/* Global Currency Selector Header */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5" />
              <span>Global Payment Currency Selector (USD Base • {GLOBAL_CURRENCIES.length} ISO 4217 + USDT)</span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              All subscriptions are priced strictly in USD. Converted totals are estimated from current FX or Owner rates; final verification confirms receipt.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Searchable All-Currencies Dropdown */}
            <div className="relative" ref={currencyMenuRef}>
              <button
                type="button"
                onClick={() => setCurrencyMenuOpen((v) => !v)}
                className="px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/15 text-xs font-bold text-white inline-flex items-center gap-2 cursor-pointer"
                aria-expanded={currencyMenuOpen}
                aria-label="Browse all ISO 4217 currencies"
              >
                <Search className="h-3.5 w-3.5 text-emerald-400" />
                <span>
                  {selectedCurrencyMeta.code} — {selectedCurrencyMeta.name}
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              </button>

              {currencyMenuOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 max-w-[90vw] rounded-2xl border border-white/15 bg-[#0a0f19] shadow-2xl z-40 p-3 space-y-2">
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={currencySearch}
                      onChange={(e) => setCurrencySearch(e.target.value)}
                      placeholder="Search code, currency, or country (e.g. JPY, Naira, Germany)..."
                      autoFocus
                      className="w-full rounded-xl border border-white/15 bg-[#060911] pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div className="max-h-64 overflow-y-auto space-y-1 pr-1">
                    {filteredGlobalCurrencies.length === 0 ? (
                      <div className="py-4 text-center text-xs text-slate-400">No matching ISO currency found.</div>
                    ) : (
                      filteredGlobalCurrencies.map((c) => {
                        const active = currency === c.code;
                        const hasRate = c.code === "USD" || Boolean(rates[c.code]?.rateFromUsd);
                        return (
                          <button
                            key={c.code}
                            type="button"
                            onClick={() => {
                              setCurrency(c.code);
                              setCurrencyMenuOpen(false);
                              setCurrencySearch("");
                            }}
                            className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                              active
                                ? "bg-emerald-600/25 border border-emerald-500/40 text-white"
                                : "hover:bg-white/[0.06] text-slate-200 border border-transparent"
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-bold flex items-center gap-1.5">
                                <span className="font-mono text-emerald-300">{c.code}</span>
                                <span className="truncate">{c.name}</span>
                              </div>
                              <div className="text-[10px] text-slate-400 truncate">
                                {c.countries.slice(0, 3).join(", ")}
                                {c.note ? ` • ${c.note}` : ""}
                              </div>
                            </div>
                            <span className="text-[10px] font-mono text-slate-400 shrink-0">
                              {hasRate ? "Live" : "USD fallback"}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={loadRates}
              disabled={fxLoading}
              title="Refresh exchange rates"
              className="p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-slate-300 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${fxLoading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {/* Popular Currency Quick Selector */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {POPULAR_CURRENCY_CODES.map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => setCurrency(code)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer inline-flex items-center gap-1 ${
                currency === code
                  ? "bg-emerald-600 text-white border-emerald-400 shadow-sm"
                  : "bg-white/[0.03] text-slate-300 border-white/10 hover:bg-white/[0.07]"
              }`}
            >
              <span>{code}</span>
              {code === "USDT" && (
                <span className="text-[9px] font-mono uppercase opacity-80">TRC20</span>
              )}
            </button>
          ))}
          {!POPULAR_CURRENCY_CODES.includes(currency as any) && (
            <span className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 text-white border border-emerald-400">
              {selectedCurrencyMeta.code} ({selectedCurrencyMeta.name})
            </span>
          )}
        </div>

        {currency === "USDT" && (
          <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200">
            <strong>USDT — TRC20 Network Only:</strong> Only send USDT over the TRC20 network when paying via crypto. Wrong-network transfers may be permanently lost.
          </div>
        )}
      </div>

      {(fxError || (!selection.fxAvailable && currency !== "USD")) && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>
            {fxError ||
              `Live conversion for ${currency} is temporarily unavailable. USD amount ($${selection.priceUsd.toFixed(2)} USD) applies cleanly without estimated rates.`}
          </span>
        </div>
      )}

      {/* 3 Plan Options Grid: Basic ($25), Lifetime ($100), Custom Plan Builder */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* FIXED 1: BASIC $25 */}
        <div
          className={`rounded-2xl border p-5 flex flex-col justify-between transition-all ${
            selectedPlan === "BASIC"
              ? "border-blue-500 bg-[#0e172a] shadow-lg shadow-blue-900/20"
              : "border-white/[0.08] bg-[#0c1017] hover:border-white/20"
          }`}
        >
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/30">
                Fixed • 30 Days
              </span>
              {activePlanType === "BASIC" && (
                <span className="text-[10px] font-black text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded-full">
                  YOUR ACTIVE PLAN
                </span>
              )}
            </div>
            <div className="flex items-baseline justify-between mb-1">
              <h3 className="text-lg font-extrabold text-white">Basic</h3>
              <div className="text-right">
                <div className="text-2xl font-black text-white">$25 USD</div>
                {selection.currency !== "USD" && selection.fxAvailable && (
                  <div className="text-[11px] font-mono text-emerald-300">≈ {formatTargetAmount(25)}</div>
                )}
              </div>
            </div>
            <p className="text-[11px] text-slate-400 mb-3">30 consecutive days • Standard web lead generation</p>

            <ul className="space-y-1.5 text-xs text-slate-200 mb-4">
              <li className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span>2,500 leads / 30-day cycle</span>
              </li>
              <li className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span>10 Gmail outreach emails / UTC day</span>
              </li>
              <li className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span>XLSX, PDF, CSV &amp; JSON Exports</span>
              </li>
              <li className="flex items-center gap-2 text-rose-300">
                <XCircle className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                <span className="font-semibold">Google Maps Lead Generation NOT Included</span>
              </li>
            </ul>
          </div>

          <button
            type="button"
            onClick={() => handleCommitPlan("BASIC")}
            className={`w-full py-2.5 rounded-xl font-bold text-xs cursor-pointer transition-all ${
              selectedPlan === "BASIC"
                ? "bg-blue-600 text-white shadow-md"
                : "bg-white/[0.06] hover:bg-blue-600/30 text-slate-200 border border-white/10"
            }`}
          >
            {selectedPlan === "BASIC" ? "Choose Basic ($25 USD) ✓" : "Choose Basic ($25 USD)"}
          </button>
        </div>

        {/* FIXED 2: ANNUAL PRO $100 / YEAR */}
        <div
          className={`rounded-2xl border p-5 flex flex-col justify-between transition-all ${
            selectedPlan === "ANNUAL" || selectedPlan === "LIFETIME"
              ? "border-amber-400 bg-[#1a1508] shadow-lg shadow-amber-900/20"
              : "border-amber-500/30 bg-gradient-to-b from-[#151208] to-[#0c1017] hover:border-amber-400/60"
          }`}
        >
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 inline-flex items-center gap-1">
                <Crown className="h-3 w-3" />
                <span>1 Year (12 Months) • Pro</span>
              </span>
              {(activePlanType === "ANNUAL" || activePlanType === "LIFETIME") && (
                <span className="text-[10px] font-black text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded-full">
                  YOUR ACTIVE PLAN
                </span>
              )}
            </div>
            <div className="flex items-baseline justify-between mb-1">
              <h3 className="text-lg font-extrabold text-amber-200">Annual Pro</h3>
              <div className="text-right">
                <div className="text-2xl font-black text-amber-300">$100 USD <span className="text-xs font-semibold text-amber-200/80">/ Year</span></div>
                {selection.currency !== "USD" && selection.fxAvailable && (
                  <div className="text-[11px] font-mono text-emerald-300">≈ {formatTargetAmount(100)} / yr</div>
                )}
              </div>
            </div>
            <p className="text-[11px] text-slate-400 mb-3">12-month annual subscription • Manual renewal upon expiration</p>

            <ul className="space-y-1.5 text-xs text-slate-200 mb-4">
              <li className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span className="font-semibold text-amber-200">Google Maps Lead Generation INCLUDED</span>
              </li>
              <li className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span>50,000 leads fair-use workspace allowance</span>
              </li>
              <li className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span>AI Lead Research Briefs &amp; Proposals</span>
              </li>
              <li className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span>Up to 500 Gmail outreach emails / UTC day</span>
              </li>
            </ul>
          </div>

          <button
            type="button"
            onClick={() => handleCommitPlan("ANNUAL")}
            className={`w-full py-2.5 rounded-xl font-black text-xs cursor-pointer transition-all ${
              selectedPlan === "ANNUAL" || selectedPlan === "LIFETIME"
                ? "bg-gradient-to-r from-amber-400 to-yellow-500 text-black shadow-md"
                : "bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 border border-amber-500/40"
            }`}
          >
            {selectedPlan === "ANNUAL" || selectedPlan === "LIFETIME" ? "Choose Annual Pro ($100/Yr) ✓" : "Choose Annual Pro ($100/Yr)"}
          </button>
        </div>

        {/* INTERACTIVE 3: CUSTOM PLAN BUILDER */}
        <div
          className={`rounded-2xl border p-5 flex flex-col justify-between transition-all ${
            selectedPlan === "CUSTOM"
              ? "border-purple-500 bg-[#150f26] shadow-lg shadow-purple-900/25"
              : "border-purple-500/30 bg-[#0c1017] hover:border-purple-400/60"
          }`}
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 inline-flex items-center gap-1">
                <Sliders className="h-3 w-3" />
                <span>Custom Plan Builder</span>
              </span>
              {activePlanType === "CUSTOM" && (
                <span className="text-[10px] font-black text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded-full">
                  YOUR ACTIVE PLAN
                </span>
              )}
            </div>

            <div className="flex items-baseline justify-between">
              <h3 className="text-lg font-extrabold text-white">Pay-As-You-Need</h3>
              <div className="text-right">
                <div className="text-2xl font-black text-purple-300">
                  ${(clampedQty * unitConfig.usdPerUnit).toFixed(0)} USD
                </div>
                {selection.currency !== "USD" && selection.fxAvailable && (
                  <div className="text-[11px] font-mono text-emerald-300">
                    ≈ {formatTargetAmount(clampedQty * unitConfig.usdPerUnit)}
                  </div>
                )}
              </div>
            </div>

            {/* Duration Unit Selector */}
            <div className="grid grid-cols-4 gap-1.5">
              {(["hours", "days", "weeks", "months"] as BuilderDurationUnit[]).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => handleUnitChange(u)}
                  className={`py-1.5 rounded-lg text-[11px] font-bold capitalize border cursor-pointer transition-all ${
                    durationUnit === u
                      ? "bg-purple-600 text-white border-purple-400"
                      : "bg-white/[0.04] text-slate-300 border-white/10 hover:bg-white/[0.08]"
                  }`}
                >
                  {u}
                </button>
              ))}
            </div>

            {/* Quantity Picker + Rates Table */}
            <div className="flex items-center justify-between gap-2 bg-black/30 p-2.5 rounded-xl border border-white/10">
              <div className="text-xs text-slate-300">
                Quantity ({unitConfig.unitLabelPlural}):
                <div className="text-[10px] text-slate-400">
                  ${unitConfig.usdPerUnit}/{unitConfig.unitLabelSingular.toLowerCase()} • {unitConfig.leadsPerUnit.toLocaleString()} leads/unit
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPlan("CUSTOM");
                    setQuantity(Math.max(1, clampedQty - 1));
                  }}
                  className="h-7 w-7 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer"
                >
                  -
                </button>
                <input
                  type="number"
                  min={unitConfig.minQty}
                  max={unitConfig.maxQty}
                  value={clampedQty}
                  onChange={(e) => {
                    setSelectedPlan("CUSTOM");
                    setQuantity(Math.max(1, parseInt(e.target.value || "1", 10) || 1));
                  }}
                  className="w-14 text-center rounded-lg bg-[#0a0f1a] border border-white/15 py-1 text-xs font-bold text-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPlan("CUSTOM");
                    setQuantity(Math.min(unitConfig.maxQty, clampedQty + 1));
                  }}
                  className="h-7 w-7 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            {/* Toggle Google Maps inside Custom Plan */}
            <label className="flex items-center justify-between p-2.5 rounded-xl bg-black/25 border border-white/10 text-xs cursor-pointer">
              <span className="flex items-center gap-2 text-slate-200 font-semibold">
                <MapPin className="h-3.5 w-3.5 text-amber-400" />
                <span>Include Google Maps Lead Search</span>
              </span>
              <input
                type="checkbox"
                checked={includeMaps}
                onChange={(e) => {
                  setSelectedPlan("CUSTOM");
                  setIncludeMaps(e.target.checked);
                }}
                className="accent-purple-500 h-4 w-4"
              />
            </label>

            <div className="p-2.5 rounded-xl bg-purple-500/10 border border-purple-500/25 text-[11px] text-purple-200 space-y-1">
              <div className="flex justify-between">
                <span>Lead Allowance (Server Enforced):</span>
                <strong className="text-white">{(clampedQty * unitConfig.leadsPerUnit).toLocaleString()} leads</strong>
              </div>
              <div className="flex justify-between">
                <span>Daily Cold Email Cap:</span>
                <strong className="text-white">{unitConfig.dailyEmailLimit}/day</strong>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => handleCommitPlan("CUSTOM")}
            className={`w-full py-2.5 rounded-xl font-bold text-xs cursor-pointer transition-all mt-4 ${
              selectedPlan === "CUSTOM"
                ? "bg-purple-600 text-white shadow-md"
                : "bg-purple-600/25 hover:bg-purple-600/45 text-purple-200 border border-purple-500/40"
            }`}
          >
            {selectedPlan === "CUSTOM"
              ? `Use This Custom (${clampedQty} ${clampedQty === 1 ? unitConfig.unitLabelSingular : unitConfig.unitLabelPlural} • $${clampedQty * unitConfig.usdPerUnit}) ✓`
              : `Use This Custom ($${clampedQty * unitConfig.usdPerUnit} USD)`}
          </button>
        </div>
      </div>

      {/* Live Selected Order Summary Strip */}
      <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
          <div className="text-xs font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
            <Zap className="h-4 w-4" />
            <span>Selected Package Breakdown (Server-Verified Pricing)</span>
          </div>
          <div className="text-[11px] text-slate-400">
            Rate Source: <span className="text-slate-200 font-medium">{selection.fxSource}</span>
            {selection.currency !== "USD" && selection.fxAvailable && (
              <span> (1 USD = {selection.exchangeRate} {selection.currency})</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          <div className="p-2.5 rounded-xl bg-black/30 border border-white/10">
            <div className="text-[10px] text-slate-400">Selected Package</div>
            <div className="font-bold text-white truncate" title={selection.planLabel}>
              {selection.planLabel}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-black/30 border border-white/10">
            <div className="text-[10px] text-slate-400 flex items-center gap-1">
              <Clock className="h-3 w-3 text-blue-400" />
              <span>Duration</span>
            </div>
            <div className="font-bold text-blue-300">
              {selection.durationUnit === "lifetime"
                ? "Lifetime (No Expiry)"
                : selection.durationUnit === "years"
                ? `${selection.durationValue || 1} Year (12 Months)`
                : `${selection.durationValue} ${selection.durationUnit}`}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-black/30 border border-white/10">
            <div className="text-[10px] text-slate-400 flex items-center gap-1">
              <Database className="h-3 w-3 text-purple-400" />
              <span>Lead Allowance</span>
            </div>
            <div className="font-bold text-purple-300">{selection.leadAllowance.toLocaleString()} leads</div>
          </div>
          <div className="p-2.5 rounded-xl bg-black/30 border border-white/10">
            <div className="text-[10px] text-slate-400">Google Maps</div>
            <div className={`font-bold ${selection.includeGoogleMaps ? "text-emerald-300" : "text-rose-300"}`}>
              {selection.includeGoogleMaps ? "Included" : "Not Included"}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35">
            <div className="text-[10px] text-emerald-200 font-semibold">
              {selection.currency === "USD" || !selection.fxAvailable ? "Payable Total (USD Base)" : `Estimated Total (${selection.currency})`}
            </div>
            <div className="font-black text-white text-sm">
              {selection.currency === "USD" || !selection.fxAvailable
                ? `$${selection.priceUsd.toFixed(2)} USD`
                : `${formatTargetAmount(selection.priceUsd)} ($${selection.priceUsd} USD)`}
            </div>
          </div>
        </div>

        <p className="text-[11px] text-amber-200/90">
          {selection.currency === "USD" || !selection.fxAvailable
            ? "Transfer the exact USD figure shown above."
            : "Subscriptions are priced in USD. Converted local figures are estimates using current FX or Owner rates; manual verification confirms final receipt."}{" "}
          Custom rate table: $1/hour (50 leads/hr) • $15/day (250 leads/day) • $50/week (1,000 leads/wk) • $75/month (5,000 leads/mo).
        </p>

        {ctaSlot && <div className="pt-2">{ctaSlot(selection)}</div>}
      </div>
    </div>
  );
}
