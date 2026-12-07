"use client";

import React, { useEffect, useState } from "react";
import { ShieldCheck, Sliders, Lock, Unlock, RotateCcw, AlertTriangle } from "lucide-react";

export function ClientEntitlementConsole({ clientId }: { clientId: string }) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Plan assign state
  const [targetPlan, setTargetPlan] = useState<"STARTER" | "PROFESSIONAL" | "BUSINESS" | "AGENCY">("PROFESSIONAL");
  const [currency, setCurrency] = useState<"USD" | "PKR">("USD");
  const [durationDays, setDurationDays] = useState("30");
  const [preview, setPreview] = useState<any>(null);

  // Override state
  const [ovFeature, setOvFeature] = useState("ai_agents");
  const [ovAllowed, setOvAllowed] = useState(true);
  const [ovReason, setOvReason] = useState("Owner promotional trial grant");
  const [ovExpiresAt, setOvExpiresAt] = useState("");

  // Quota editing state
  const [quotaEdits, setQuotaEdits] = useState<Record<string, string>>({});

  const authHeaders = () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/clients/${encodeURIComponent(clientId)}/entitlements`, {
        headers: authHeaders(),
        cache: "no-store",
      });
      if (res.ok) {
        const d = await res.json();
        setData(d);
        const pk = d.access?.planKey;
        if (["STARTER", "PROFESSIONAL", "BUSINESS", "AGENCY"].includes(pk)) {
          setTargetPlan(pk);
        }
        const curEdits: Record<string, string> = {};
        Object.entries(d.access?.quotas || {}).forEach(([k, v]: [string, any]) => {
          curEdits[k] = String(v?.limit ?? 0);
        });
        setQuotaEdits(curEdits);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (clientId) void loadData();
  }, [clientId]); // eslint-disable-line react-hooks/exhaustive-deps

  const callAction = async (payload: Record<string, any>) => {
    setMsg(null);
    const res = await fetch(`/api/admin/clients/${encodeURIComponent(clientId)}/entitlements`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg(d.detail || "Action failed");
      return null;
    }
    if (payload.action === "preview_plan_change") {
      setPreview(d);
      return d;
    }
    setMsg(`Completed ${payload.action} cleanly.`);
    setPreview(null);
    await loadData();
    return d;
  };

  if (loading || !data) {
    return <div className="rounded-2xl border border-white/10 bg-[#0c1017] p-5 text-xs text-slate-400">Loading Master Owner Entitlements Console...</div>;
  }

  const access = data.access;
  const overrides = Array.isArray(data.overrides) ? data.overrides : [];

  return (
    <div className="rounded-2xl border border-blue-500/30 bg-[#0b101d] p-5 space-y-6 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
        <div>
          <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-blue-400" /> Master Owner Plan, Quota &amp; Reversible Override Controls
          </h2>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Active DB Tier: <strong className="text-white">{access.planName}</strong> • Currency: <strong>{access.billingCurrency}</strong> {access.isLegacy && <span className="ml-1 px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 font-bold">LEGACY / RETIRED</span>}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void callAction({ action: "reset_counters" })}
          className="px-3 py-1.5 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 font-semibold inline-flex items-center gap-1.5"
        >
          <RotateCcw className="h-3.5 w-3.5 text-amber-400" /> Reset Usage Counters
        </button>
      </div>

      {msg && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-200">{msg}</div>}

      {/* Assign Plan + Impact Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-xl border border-white/10 bg-black/40 p-4 space-y-3">
          <div className="font-bold text-white uppercase text-[10px]">Assign / Upgrade / Downgrade Plan</div>
          <div className="grid grid-cols-3 gap-2">
            <select value={targetPlan} onChange={(e) => setTargetPlan(e.target.value as any)} className="rounded-lg border border-white/10 bg-[#101624] px-2.5 py-2 text-white">
              <option value="STARTER">Starter</option>
              <option value="PROFESSIONAL">Professional</option>
              <option value="BUSINESS">Business</option>
              <option value="AGENCY">Agency</option>
            </select>
            <select value={currency} onChange={(e) => setCurrency(e.target.value as any)} className="rounded-lg border border-white/10 bg-[#101624] px-2.5 py-2 text-white">
              <option value="USD">USD</option>
              <option value="PKR">PKR</option>
            </select>
            <input type="number" value={durationDays} onChange={(e) => setDurationDays(e.target.value)} placeholder="Days" className="rounded-lg border border-white/10 bg-[#101624] px-2.5 py-2 text-white" />
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void callAction({ action: "preview_plan_change", plan_key: targetPlan })}
              className="px-3 py-2 rounded-lg border border-white/15 bg-white/[0.05] text-slate-200 font-semibold"
            >
              Preview Impact
            </button>
            <button
              type="button"
              onClick={() => void callAction({ action: "assign_plan", plan_key: targetPlan, currency, duration_days: Number(durationDays) || 30 })}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold"
            >
              Apply Plan Assignment
            </button>
          </div>
          {preview && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] space-y-1 text-amber-100">
              <div className="font-bold flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" /> Impact Preview: {preview.current_plan} → {preview.target_plan}</div>
              <div>Features lost on change: {preview.lost_features?.length ? preview.lost_features.join(", ") : "None"}</div>
              {preview.active_workflows_exceeded && (
                <div className="text-rose-300">Active workflows exceed limit: {preview.active_workflows_exceeded.current} / {preview.active_workflows_exceeded.new_limit}</div>
              )}
            </div>
          )}
        </div>

        {/* Custom Quotas Editor */}
        <div className="rounded-xl border border-white/10 bg-black/40 p-4 space-y-3">
          <div className="font-bold text-white uppercase text-[10px] flex items-center gap-1.5">
            <Sliders className="h-3.5 w-3.5 text-purple-400" /> Editable Client / Agency Quotas (-1 = Unlimited)
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {Object.entries(quotaEdits).map(([k, val]) => (
              <div key={k}>
                <label className="text-[10px] text-slate-400 block truncate">{k.replace(/_/g, " ")}</label>
                <input
                  value={val}
                  onChange={(e) => setQuotaEdits((prev) => ({ ...prev, [k]: e.target.value }))}
                  className="w-full mt-0.5 rounded-lg border border-white/10 bg-[#101624] px-2 py-1.5 text-white font-mono"
                />
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void callAction({ action: "update_quotas", quotas: quotaEdits })}
            className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold"
          >
            Save Custom Quotas
          </button>
        </div>
      </div>

      {/* Reversible Feature Overrides */}
      <div className="rounded-xl border border-white/10 bg-black/40 p-4 space-y-3">
        <div className="font-bold text-white uppercase text-[10px]">Temporary &amp; Reversible Feature Overrides</div>
        <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
          <select value={ovFeature} onChange={(e) => setOvFeature(e.target.value)} className="rounded-lg border border-white/10 bg-[#101624] px-2.5 py-2 text-white">
            <option value="workflow_builder">workflow_builder</option>
            <option value="workflow_code_execution">workflow_code_execution</option>
            <option value="ai_agents">ai_agents</option>
            <option value="negative_review_intelligence">negative_review_intelligence</option>
            <option value="lead_distribution">lead_distribution</option>
            <option value="developer_api">developer_api</option>
            <option value="team_workspaces">team_workspaces</option>
            <option value="google_maps_research_studio">google_maps_research_studio</option>
          </select>
          <select value={ovAllowed ? "ALLOW" : "DENY"} onChange={(e) => setOvAllowed(e.target.value === "ALLOW")} className="rounded-lg border border-white/10 bg-[#101624] px-2.5 py-2 text-white">
            <option value="ALLOW">Grant Access</option>
            <option value="DENY">Explicit Deny</option>
          </select>
          <input value={ovReason} onChange={(e) => setOvReason(e.target.value)} placeholder="Audit reason..." className="rounded-lg border border-white/10 bg-[#101624] px-2.5 py-2 text-white" />
          <input type="datetime-local" value={ovExpiresAt} onChange={(e) => setOvExpiresAt(e.target.value)} className="rounded-lg border border-white/10 bg-[#101624] px-2.5 py-2 text-white" />
          <button
            type="button"
            onClick={() =>
              void callAction({
                action: "grant_override",
                feature_key: ovFeature,
                is_allowed: ovAllowed,
                reason: ovReason,
                expires_at: ovExpiresAt ? new Date(ovExpiresAt).toISOString() : null,
              })
            }
            className="rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-3 py-2"
          >
            Apply Override
          </button>
        </div>

        {overrides.length > 0 && (
          <div className="space-y-1.5 pt-2">
            {overrides.map((ov: any) => (
              <div key={ov.id} className="flex flex-wrap items-center justify-between gap-2 bg-white/[0.03] px-3 py-2 rounded-lg text-[11px]">
                <div>
                  <span className="font-mono font-bold text-white">{ov.feature_key}</span>{" "}
                  <span className={ov.is_allowed ? "text-emerald-400" : "text-rose-400"}>({ov.is_allowed ? "ALLOW" : "DENY"})</span>{" "}
                  — <span className="text-slate-400">{ov.reason}</span>
                  {ov.expires_at && <span className="text-slate-500 ml-2">Expires: {new Date(ov.expires_at).toLocaleString()}</span>}
                </div>
                {ov.revoked_at ? (
                  <span className="text-slate-500">Revoked</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void callAction({ action: "revoke_override", override_id: ov.id })}
                    className="text-rose-400 hover:underline font-bold"
                  >
                    Revoke Instantly
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
