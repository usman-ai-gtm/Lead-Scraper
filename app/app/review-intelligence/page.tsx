"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Sparkles, AlertTriangle, Lock, MessageSquareWarning, ArrowRight } from "lucide-react";

export default function ReviewIntelligencePage() {
  const [businessName, setBusinessName] = useState("");
  const [rating, setRating] = useState("3.4");
  const [offerFocus, setOfferFocus] = useState("Booking Conversion & Fast Response Automation");
  const [reviewsText, setReviewsText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);

  const authHeaders = () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  };

  const analyze = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/review-intelligence", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ business_name: businessName, rating: Number(rating), offer_focus: offerFocus, reviews_text: reviewsText }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.detail || "Forbidden");
        return;
      }
      setResult(d.analysis);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
          <MessageSquareWarning className="h-6 w-6 text-rose-400" /> Negative Review Intelligence Engine
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          Detect recurring prospect customer complaints from negative reviews and convert them into non-generic outbound pitch hooks (Business & Agency).
        </p>
      </div>

      {error && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-xs text-amber-200">
            <Lock className="h-5 w-5 text-amber-400 shrink-0" />
            <span>{error}</span>
          </div>
          <Link href="/app/subscription" className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold shrink-0 inline-flex items-center gap-1">
            Upgrade <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      <form onSubmit={analyze} className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="Target Business Name" className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white" required />
          <input value={rating} onChange={(e) => setRating(e.target.value)} placeholder="Avg Star Rating (e.g. 3.4)" className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white" />
          <input value={offerFocus} onChange={(e) => setOfferFocus(e.target.value)} placeholder="Your Offer Focus" className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white" />
        </div>
        <textarea rows={4} value={reviewsText} onChange={(e) => setReviewsText(e.target.value)} placeholder="Paste customer negative reviews or complaints here..." className="w-full rounded-xl border border-white/10 bg-black/40 p-3 text-xs text-white" required />
        <button type="submit" disabled={loading} className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5">
          <Sparkles className="h-4 w-4" /> {loading ? "Analyzing Pain Points..." : "Analyze Negative Reviews"}
        </button>
      </form>

      {result && (
        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-base font-bold text-white">{result.business_name}</span>
              <span className="ml-2 text-[10px] px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/20">
                Source: Supplied Review / Evidence Input
              </span>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-rose-500/20 text-rose-300 font-bold">{result.severity}</span>
          </div>
          <div className="space-y-2">
            <div className="font-bold text-slate-300 uppercase text-[10px]">Detected Complaint Themes</div>
            {(result.detected_pain_themes || []).map((t: any, i: number) => (
              <div key={i} className="rounded-xl border border-white/10 bg-black/40 p-3">
                <div className="font-bold text-amber-300">{t.theme}</div>
                <div className="text-slate-300 mt-0.5">Recommended Solution Angle: {t.recommended_hook}</div>
              </div>
            ))}
          </div>
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-1">
            <div className="font-bold text-emerald-300">Ready-to-Send Personalized Pitch Hook</div>
            <p className="text-slate-100">{result.recommended_outreach_angle}</p>
          </div>
        </div>
      )}
    </div>
  );
}
