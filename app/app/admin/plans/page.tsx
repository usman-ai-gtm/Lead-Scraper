"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import {
  Shield, DollarSign, RefreshCw, AlertTriangle, CheckCircle2, ArrowRight, Lock, Users
} from "lucide-react";

export default function OwnerPlansAndLegacyMigrationPage() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [catalog, setCatalog] = useState<any>(null);
  const [legacyCustomers, setLegacyCustomers] = useState<any[]>([]);
  const [migrationLogs, setMigrationLogs] = useState<any[]>([]);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [selectedTargets, setSelectedTargets] = useState<Record<number, { plan: string; currency: string }>>({});

  const authHeaders = () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const [planRes, legRes] = await Promise.all([
        fetch("/api/admin/plans", { headers: authHeaders(), cache: "no-store" }),
        fetch("/api/admin/legacy-migrations", { headers: authHeaders(), cache: "no-store" }),
      ]);
      if (planRes.ok) setCatalog(await planRes.json());
      if (legRes.ok) {
        const d = await legRes.json();
        setLegacyCustomers(d.legacy_customers || []);
        setMigrationLogs(d.migration_logs || []);
        const initSel: Record<number, { plan: string; currency: string }> = {};
        for (const c of d.legacy_customers || []) {
          initSel[c.id] = { plan: c.recommended_plan || "STARTER", currency: "USD" };
        }
        setSelectedTargets(initSel);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const isTrueMasterOwner =
    user?.role === "SUPER_ADMIN" || (user as any)?.account_type === "MASTER_OWNER";

  if (!isTrueMasterOwner) {
    return (
      <div className="p-8 max-w-2xl mx-auto text-center">
        <Lock className="h-10 w-10 text-rose-400 mx-auto mb-3" />
        <h1 className="text-xl font-bold text-white">Master Owner Access Required</h1>
      </div>
    );
  }

  if (loading) {
    return <div className="p-8 text-slate-300 flex items-center gap-2"><RefreshCw className="h-5 w-5 animate-spin text-blue-400" /> Loading Plans & Legacy Roster...</div>;
  }

  const mapsReleased = Boolean(catalog?.release_flags?.google_maps_research_studio_enabled);
  const officialPlans = (catalog?.plans || []).filter((p: any) => p.is_active_offering);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Shield className="h-6 w-6 text-amber-400" /> Owner Commercial Catalogue & Legacy Migration Console
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Control official PKR/USD plan pricing, global Google Maps Research Studio release toggle, and safe individual legacy customer migrations.
          </p>
        </div>
        <Link href="/app/admin/clients" className="px-4 py-2 rounded-xl border border-white/10 bg-white/[0.05] text-xs font-bold text-white">
          ← Back to Client Accounts
        </Link>
      </div>

      {msg && (
        <div className={`rounded-xl border px-4 py-2.5 text-xs ${msg.type === "ok" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200" : "border-rose-500/30 bg-rose-500/10 text-rose-200"}`}>
          {msg.text}
        </div>
      )}

      {/* Global Platform Release Flag */}
      <div className="rounded-2xl border border-amber-500/30 bg-[#121625] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="text-sm font-bold text-white flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400" /> Global Google Maps Research Studio Release Gate
          </div>
          <p className="text-xs text-slate-400">
            Default state is <strong>FALSE (Master Owner Only)</strong>. Even if enabled here, customers still require an explicit plan-level entitlement or override to access <code>/app/admin/maps-research</code>.
          </p>
        </div>
        <button
          type="button"
          onClick={async () => {
            const res = await fetch("/api/admin/plans", {
              method: "POST",
              headers: authHeaders(),
              body: JSON.stringify({
                action: "toggle_release_flag",
                flag_key: "google_maps_research_studio_enabled",
                is_enabled: !mapsReleased,
              }),
            });
            if (res.ok) {
              setMsg({ type: "ok", text: `Google Maps Research Studio global release flag set to ${!mapsReleased}.` });
              await loadAll();
            }
          }}
          className={`px-4 py-2.5 rounded-xl text-xs font-bold ${
            mapsReleased ? "bg-emerald-600 text-white" : "bg-slate-800 border border-white/15 text-amber-300"
          }`}
        >
          {mapsReleased ? "RELEASED (Click to Restrict Owner-Only)" : "RESTRICTED: MASTER OWNER ONLY"}
        </button>
      </div>

      {/* Official Dual-Currency Plans */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
        <h2 className="text-sm font-bold text-white flex items-center gap-2"><DollarSign className="h-4 w-4 text-emerald-400" /> Official Active Plans Catalogue (PKR & USD)</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {officialPlans.map((p: any) => (
            <div key={p.plan_key} className="rounded-xl border border-white/10 bg-black/40 p-4 space-y-2 text-xs">
              <div className="font-bold text-white text-sm">{p.name} ({p.plan_key})</div>
              <div className="text-emerald-300 font-bold">PKR: {p.prices?.PKR?.display_price} / mo</div>
              <div className="text-blue-300 font-bold">USD: {p.prices?.USD?.display_price} / mo</div>
              <div className="text-[11px] text-slate-400 pt-1 border-t border-white/10">
                Workflows: {p.quotas?.active_workflows?.limit} • Runs: {p.quotas?.monthly_workflow_executions?.limit} • Leads: {p.quotas?.monthly_leads?.limit}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Legacy Customer Preservation & Explicit Migration Table */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2"><Users className="h-4 w-4 text-purple-400" /> Legacy Customers ({legacyCustomers.length} Preserved Read-Only)</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Retired plans ($25 Basic, $100 Lifetime, Custom) keep 100% of their active access untouched until you explicitly migrate each customer here.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[10px] uppercase text-slate-400 border-b border-white/10">
              <tr>
                <th className="py-2 pr-3">Customer</th>
                <th className="py-2 pr-3">Legacy Plan</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Target Plan</th>
                <th className="py-2 pr-3">Currency</th>
                <th className="py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {legacyCustomers.map((c) => {
                const sel = selectedTargets[c.id] || { plan: c.recommended_plan || "STARTER", currency: "USD" };
                return (
                  <tr key={c.id}>
                    <td className="py-2.5 pr-3">
                      <Link href={`/app/admin/clients/${c.id}`} className="font-bold text-white hover:underline">
                        #{c.id} {c.username}
                      </Link>
                      <div className="text-[10px] text-slate-500">{c.email}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 font-bold text-[10px]">
                        {c.v3_plan_key || c.plan} (LEGACY / RETIRED)
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-300">{c.v3_status || c.user_status}</td>
                    <td className="py-2.5 pr-3">
                      <select
                        value={sel.plan}
                        onChange={(e) => setSelectedTargets((prev) => ({ ...prev, [c.id]: { ...sel, plan: e.target.value } }))}
                        className="rounded-lg border border-white/10 bg-black/50 px-2 py-1 text-white"
                      >
                        <option value="STARTER">Starter</option>
                        <option value="PROFESSIONAL">Professional</option>
                        <option value="BUSINESS">Business</option>
                        <option value="AGENCY">Agency</option>
                      </select>
                    </td>
                    <td className="py-2.5 pr-3">
                      <select
                        value={sel.currency}
                        onChange={(e) => setSelectedTargets((prev) => ({ ...prev, [c.id]: { ...sel, currency: e.target.value } }))}
                        className="rounded-lg border border-white/10 bg-black/50 px-2 py-1 text-white"
                      >
                        <option value="USD">USD</option>
                        <option value="PKR">PKR</option>
                      </select>
                    </td>
                    <td className="py-2.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch("/api/admin/legacy-migrations", {
                            method: "POST",
                            headers: authHeaders(),
                            body: JSON.stringify({ user_id: c.id, target_plan: sel.plan, currency: sel.currency }),
                          });
                          const d = await res.json();
                          setMsg({ type: res.ok ? "ok" : "err", text: d.message || d.detail });
                          await loadAll();
                        }}
                        className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold inline-flex items-center gap-1"
                      >
                        Migrate <ArrowRight className="h-3 w-3" />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {legacyCustomers.length === 0 && (
                <tr><td colSpan={6} className="py-4 text-slate-500 text-center">All customers are on v3 plans.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        {migrationLogs.length > 0 && (
          <div className="pt-3 border-t border-white/10 space-y-1 text-[11px] text-slate-400">
            <div className="font-bold text-slate-300">Audit Trail of Legacy Migrations</div>
            {migrationLogs.slice(0, 8).map((l) => (
              <div key={l.id}>
                <CheckCircle2 className="h-3 w-3 text-emerald-400 inline mr-1" />
                User #{l.user_id} ({l.username}): {l.previous_legacy_plan} → {l.target_plan_key} ({l.billing_currency})
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
