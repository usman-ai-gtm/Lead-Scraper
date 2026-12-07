"use client";

import React, { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { Sparkles, Key, CheckCircle2, AlertCircle, Clock, Ban, PlusCircle } from "lucide-react";

export default function Free48hAdminPage() {
  const { user, loading: authLoading } = useAuth();
  const [entitlements, setEntitlements] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [geminiInfo, setGeminiInfo] = useState<any>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [selectedClientId, setSelectedClientId] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const isOwner =
    user?.role === "ADMIN" ||
    user?.role === "SUPER_ADMIN" ||
    (user as any)?.account_type === "MASTER_OWNER";

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const loadData = async () => {
    const res = await fetch("/api/admin/free-48h", {
      headers: { Authorization: `Bearer ${getToken()}` },
      cache: "no-store",
    });
    if (res.ok) {
      const data = await res.json();
      setEntitlements(data.entitlements || []);
      setClients(data.clients || []);
      setGeminiInfo(data.gemini || null);
    }
  };

  useEffect(() => {
    if (!authLoading && user && isOwner) void loadData();
  }, [authLoading, user, isOwner]);

  const postAction = async (payload: any) => {
    setError("");
    setSuccess("");
    const res = await fetch("/api/admin/free-48h", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) setError(data.detail || "Action failed");
    else {
      if (data.models) setModels(data.models);
      setSuccess("Updated successfully.");
      await loadData();
    }
    return data;
  };

  if (!isOwner && !authLoading) {
    return <div className="p-8 text-rose-400">Master Owner access required.</div>;
  }

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Sparkles className="h-6 w-6 text-amber-500" />
          48-Hour Free Trial Management (30 Leads Total)
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Unlocks selected accounts cleanly for 48 hours with separate Day 1 (5 Maps + 5 Find = 10) and Day 2 (10 Maps + 10 Find = 20) quotas, auto-locking automatically upon expiry.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-400 flex items-center gap-2">
          <AlertCircle className="h-4 w-4" /> <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" /> <span>{success}</span>
        </div>
      )}

      {/* Gemini API Configuration */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-4">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Key className="h-4 w-4 text-amber-500" />
          Gemini Lead Research Provider
        </h2>
        <div className="text-xs text-slate-500">
          Status: {geminiInfo?.configured ? `Configured (${geminiInfo.masked_key})` : "Not Configured"}
        </div>
        <div className="flex flex-wrap gap-3">
          <input
            type="password"
            placeholder="Enter Gemini API Key"
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
            className="flex-1 min-w-[240px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
          />
          <button
            onClick={() => void postAction({ action: "save_gemini_key", api_key: apiKeyInput }).then(() => setApiKeyInput(""))}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold text-sm"
          >
            Save Encrypted Key
          </button>
          <button
            onClick={() => void postAction({ action: "test_gemini_key" })}
            className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold"
          >
            Test Connection
          </button>
        </div>
        {models.length > 0 && (
          <div className="text-xs text-emerald-400">
            Available Gemini Models: {models.slice(0, 8).join(", ")}
          </div>
        )}
      </div>

      {/* Enable for Client */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-4">
        <h2 className="text-base font-semibold">Enable 48 Hours Per Day 10 Lead for Client</h2>
        <div className="flex flex-wrap gap-3">
          <select
            value={selectedClientId}
            onChange={(e) => setSelectedClientId(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
          >
            <option value="">Select client...</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id} className="bg-slate-900 text-white">
                {c.full_name || c.email} ({c.email})
              </option>
            ))}
          </select>
          <button
            disabled={!selectedClientId}
            onClick={() => void postAction({ action: "enable_client", client_user_id: Number(selectedClientId) })}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-semibold"
          >
            Activate 48-Hour Plan
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-3">Client</th>
                <th className="py-2 pr-3">Activated</th>
                <th className="py-2 pr-3">Expires</th>
                <th className="py-2 pr-3">Day 1 (Maps / Find)</th>
                <th className="py-2 pr-3">Day 2 (Maps / Find)</th>
                <th className="py-2 pr-3">Total Used</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {entitlements.map((e) => {
                const expired = new Date(e.expires_at).getTime() <= Date.now();
                const d1M = Number(e.day1_maps_used || 0);
                const d1F = Number(e.day1_find_used || 0);
                const d2M = Number(e.day2_maps_used || 0);
                const d2F = Number(e.day2_find_used || 0);
                return (
                <tr key={e.id}>
                  <td className="py-2 pr-3">{e.full_name || e.email || `User #${e.user_id}`}</td>
                  <td className="py-2 pr-3">{new Date(e.activated_at).toLocaleString()}</td>
                  <td className="py-2 pr-3">{new Date(e.expires_at).toLocaleString()}</td>
                  <td className="py-2 pr-3 font-mono">Maps {d1M}/5 · Find {d1F}/5</td>
                  <td className="py-2 pr-3 font-mono">Maps {d2M}/10 · Find {d2F}/10</td>
                  <td className="py-2 pr-3 font-bold">{d1M + d1F + d2M + d2F}/30</td>
                  <td className="py-2 pr-3">
                    {expired ? (
                      <span className="text-rose-400 font-semibold">Expired (Locked)</span>
                    ) : e.is_active ? (
                      <span className="text-emerald-400 font-semibold">Active</span>
                    ) : (
                      <span className="text-slate-400">Disabled</span>
                    )}
                  </td>
                  <td className="py-2 pr-3 flex gap-2">
                    <button
                      onClick={() => void postAction({ action: "extend_entitlement", entitlement_id: e.id })}
                      className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                    >
                      <PlusCircle className="h-3.5 w-3.5" /> +24h
                    </button>
                    {e.is_active && (
                      <button
                        onClick={() => void postAction({ action: "disable_entitlement", entitlement_id: e.id })}
                        className="inline-flex items-center gap-1 text-rose-400 hover:underline"
                      >
                        <Ban className="h-3.5 w-3.5" /> Disable
                      </button>
                    )}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
