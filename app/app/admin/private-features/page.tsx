"use client";

import React, { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  Shield, Lock, Users, Globe, Ban, Plus, RefreshCw,
  CheckCircle2, XCircle, History, AlertCircle
} from "lucide-react";

type AccessLevel = "MASTER_OWNER_ONLY" | "SELECTED_CLIENTS" | "ALL_CLIENTS" | "DISABLED";

export default function PrivateFeaturesAdminPage() {
  const { user, loading: authLoading } = useAuth();
  const [features, setFeatures] = useState<any[]>([]);
  const [grants, setGrants] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [newKey, setNewKey] = useState("");
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newRoute, setNewRoute] = useState("");
  const [selectedClientByFeature, setSelectedClientByFeature] = useState<Record<string, string>>({});

  const isOwner =
    user?.role === "ADMIN" ||
    user?.role === "SUPER_ADMIN" ||
    (user as any)?.account_type === "MASTER_OWNER";

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const loadData = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/admin/private-features", {
        headers: { Authorization: `Bearer ${getToken()}` },
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Access denied");
      } else {
        setFeatures(data.features || []);
        setGrants(data.grants || []);
        setAuditLogs(data.auditLogs || []);
        setClients(data.clients || []);
      }
    } catch (e: any) {
      setError(e?.message || "Failed to load private features");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!authLoading && user && isOwner) {
      void loadData();
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [authLoading, user, isOwner]);

  const handleCreateFeature = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/admin/private-features", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({
          feature_key: newKey,
          name: newName,
          description: newDesc,
          route_path: newRoute,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Failed to create feature");
      } else {
        setSuccess(`Created private feature "${data.feature.name}" (MASTER_OWNER_ONLY).`);
        setNewKey("");
        setNewName("");
        setNewDesc("");
        setNewRoute("");
        await loadData();
      }
    } catch (e: any) {
      setError(e?.message || "Failed to create feature");
    }
  };

  const handleSetLevel = async (featureKey: string, level: AccessLevel) => {
    setError("");
    setSuccess("");
    try {
      const res = await fetch(`/api/admin/private-features/${encodeURIComponent(featureKey)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({ access_level: level }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Failed to update access level");
      } else {
        setSuccess(`Updated ${featureKey} to ${level}`);
        await loadData();
      }
    } catch (e: any) {
      setError(e?.message || "Update failed");
    }
  };

  const handleClientGrant = async (featureKey: string, clientUserId: number, grant: boolean) => {
    setError("");
    setSuccess("");
    try {
      const res = await fetch(`/api/admin/private-features/${encodeURIComponent(featureKey)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({ client_user_id: clientUserId, grant }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Failed to update client access");
      } else {
        setSuccess(grant ? "Client access granted." : "Client access revoked immediately.");
        await loadData();
      }
    } catch (e: any) {
      setError(e?.message || "Update failed");
    }
  };

  if (authLoading || loading) {
    return (
      <div className="p-8 flex items-center gap-3 text-slate-400">
        <RefreshCw className="h-5 w-5 animate-spin" />
        <span>Loading Private Features &amp; Client Access...</span>
      </div>
    );
  }

  if (!isOwner) {
    return (
      <div className="p-8 max-w-xl mx-auto">
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-rose-200 flex items-start gap-3">
          <Lock className="h-6 w-6 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-lg font-bold">Master Owner Access Required</h2>
            <p className="text-sm text-rose-300/80 mt-1">
              This module is strictly restricted to the Master Owner account.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-semibold mb-2">
            <Shield className="h-3.5 w-3.5" />
            <span>MASTER OWNER GOVERNANCE</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Private Features &amp; Client Access
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            All new features default to MASTER_OWNER_ONLY. Grant or revoke client access with server-side enforcement.
          </p>
        </div>
        <button
          onClick={() => void loadData()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-400 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* Create New Private Feature */}
      <form
        onSubmit={handleCreateFeature}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-4"
      >
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Plus className="h-4 w-4 text-amber-500" />
          Register New Private Feature (Defaults to MASTER_OWNER_ONLY)
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <input
            type="text"
            placeholder="feature_key (e.g. ai_dialer)"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            required
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
          />
          <input
            type="text"
            placeholder="Display Name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            required
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
          />
          <input
            type="text"
            placeholder="Route Path (optional)"
            value={newRoute}
            onChange={(e) => setNewRoute(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold text-sm"
          >
            Create Private Feature
          </button>
        </div>
        <input
          type="text"
          placeholder="Description"
          value={newDesc}
          onChange={(e) => setNewDesc(e.target.value)}
          className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
        />
      </form>

      {/* Feature List */}
      <div className="space-y-4">
        {features.map((feat) => {
          const featureGrants = grants.filter(
            (g) => g.feature_key === feat.feature_key && g.is_active
          );
          return (
            <div
              key={feat.feature_key}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg font-bold">{feat.name}</h3>
                    <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                      {feat.feature_key}
                    </span>
                  </div>
                  {feat.description && (
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                      {feat.description}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { level: "MASTER_OWNER_ONLY", label: "Owner Only", icon: Lock },
                      { level: "SELECTED_CLIENTS", label: "Selected Clients", icon: Users },
                      { level: "ALL_CLIENTS", label: "All Clients", icon: Globe },
                      { level: "DISABLED", label: "Disabled", icon: Ban },
                    ] as const
                  ).map(({ level, label, icon: Icon }) => {
                    const active = feat.access_level === level;
                    return (
                      <button
                        key={level}
                        onClick={() => void handleSetLevel(feat.feature_key, level)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                          active
                            ? "bg-amber-500 text-slate-950 border-amber-500"
                            : "border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Client Access Grants */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={selectedClientByFeature[feat.feature_key] || ""}
                    onChange={(e) =>
                      setSelectedClientByFeature((prev) => ({
                        ...prev,
                        [feat.feature_key]: e.target.value,
                      }))
                    }
                    className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
                  >
                    <option value="">Select client to grant access...</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id} className="bg-slate-900 text-white">
                        {c.full_name || c.email} ({c.email})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!selectedClientByFeature[feat.feature_key]}
                    onClick={() => {
                      const cid = Number(selectedClientByFeature[feat.feature_key]);
                      if (cid) void handleClientGrant(feat.feature_key, cid, true);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold"
                  >
                    Grant Client Access
                  </button>
                </div>

                {featureGrants.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {featureGrants.map((g) => (
                      <div
                        key={g.id}
                        className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-400"
                      >
                        <span>{g.full_name || g.email || `User #${g.user_id}`}</span>
                        <button
                          onClick={() => void handleClientGrant(feat.feature_key, g.user_id, false)}
                          className="text-rose-400 hover:text-rose-300"
                          title="Revoke access immediately"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">No individual client grants active.</p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Audit Logs */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-3">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <History className="h-4 w-4 text-amber-500" />
          Feature Activation History &amp; Audit Logs
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-4">Time</th>
                <th className="py-2 pr-4">Feature</th>
                <th className="py-2 pr-4">Action</th>
                <th className="py-2 pr-4">Actor</th>
                <th className="py-2 pr-4">Target</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="py-2 pr-4 whitespace-nowrap">
                    {new Date(log.created_at).toLocaleString()}
                  </td>
                  <td className="py-2 pr-4 font-mono">{log.feature_key}</td>
                  <td className="py-2 pr-4 font-semibold">{log.action}</td>
                  <td className="py-2 pr-4">{log.actor_email || `User #${log.actor_user_id}`}</td>
                  <td className="py-2 pr-4">
                    {log.target_email || (log.target_user_id ? `User #${log.target_user_id}` : "—")}
                  </td>
                </tr>
              ))}
              {auditLogs.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-4 text-center text-slate-500">
                    No audit events recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
