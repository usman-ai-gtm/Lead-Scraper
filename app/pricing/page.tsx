"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Header } from "@/components/marketing/Header";
import { Footer } from "@/components/marketing/Footer";
import { V3PlanSelector, V3PlanSelection } from "@/components/payments/V3PlanSelector";
import { Sparkles, MessageCircle, UserPlus, LogIn, ArrowRight, ShieldCheck } from "lucide-react";

export default function PricingPage() {
  const WHATSAPP_NUMBER = "+923174383702";
  const [selected, setSelected] = useState<V3PlanSelection | null>(null);

  const buildOrderQuery = (sel: V3PlanSelection) => {
    const params = new URLSearchParams({
      plan: sel.planKey,
      currency: sel.currency,
      interval: sel.billingInterval,
    });
    return `/app/subscription?${params.toString()}`;
  };

  return (
    <div className="min-h-screen bg-[#07090e] text-slate-100 flex flex-col selection:bg-blue-600 selection:text-white">
      <Header />

      <section className="py-16 sm:py-20 relative overflow-hidden">
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[700px] h-[350px] bg-blue-600/10 blur-[130px] rounded-full pointer-events-none" />

        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 relative z-10 space-y-10">
          <div className="text-center space-y-4">
            <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-500/10 px-4 py-1.5 text-xs font-semibold text-blue-400">
              <Sparkles className="h-3.5 w-3.5" />
              <span>AI GTM &amp; VISUAL WORKFLOW AUTOMATION PRICING</span>
            </div>

            <h1 className="text-3xl sm:text-5xl font-extrabold text-white tracking-tight">
              Simple, Transparent Plans in PKR &amp; USD
            </h1>

            <p className="text-sm sm:text-base text-slate-400 max-w-2xl mx-auto">
              Switch between Pakistan (PKR) and International (USD) markets. Every tier scales smoothly from lead extraction and CRM to visual automation workflows, AI Agents, and multi-client Agency workspaces.
            </p>
          </div>

          <V3PlanSelector
            initialPlan="PROFESSIONAL"
            initialCurrency="USD"
            onSelect={setSelected}
            renderCta={(sel) => {
              const targetUrl = buildOrderQuery(sel);
              const signupHref = `/signup?next=${encodeURIComponent(targetUrl)}`;
              const waText = encodeURIComponent(
                `Hello Usman AI GTM, I selected ${sel.planName} (${sel.displayPrice}/${sel.billingInterval === "yearly" ? "yr" : "mo"} ${sel.currency}) and want to activate my workspace.`
              );
              return (
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    href={signupHref}
                    className="px-5 py-3 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-xs shadow-glow-sm inline-flex items-center gap-2"
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>Create Account &amp; Activate</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                  <Link
                    href={`/login?next=${encodeURIComponent(targetUrl)}`}
                    className="px-4 py-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200 font-semibold text-xs inline-flex items-center gap-2"
                  >
                    <LogIn className="h-4 w-4" />
                    <span>Sign In</span>
                  </Link>
                  <a
                    href={`https://wa.me/${WHATSAPP_NUMBER.replace(/[^0-9]/g, "")}?text=${waText}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-4 py-3 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 font-semibold text-xs inline-flex items-center gap-2"
                  >
                    <MessageCircle className="h-4 w-4" />
                    <span>WhatsApp Support</span>
                  </a>
                </div>
              );
            }}
          />

          <div className="rounded-2xl border border-white/10 bg-[#0c1018] p-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0" />
              <span>
                <strong className="text-white">48-Hour Free Trial Policy:</strong> Available separately via Owner grant (Day 1: 5 Maps + 5 Find Leads · Day 2: 10 Maps + 10 Find Leads · 30 total · automatic lock at 48 hours).
              </span>
            </div>
            <span>Selected: <strong className="text-white">{selected?.planName || "Professional"}</strong></span>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
