"use client";

import React, { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  Shield, Lock, Users, Globe, Ban, Plus, RefreshCw,
  CheckCircle2, XCircle, History, AlertCircle, Search, Layers, CheckSquare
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

  // Dynamic filtering & registration
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [featureSearch, setFeatureSearch] = useState("");
  const [newKey, setNewKey] = useState("");
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newRoute, setNewRoute] = useState("");
  const [clientSearchByFeature, setClientSearchByFeature] = useState<Record<string, string>>({});
  const [selectedClientByFeature, setSelectedClientByFeature] = useState<Record<string, string>>({});

  // Multi-Feature Client Assignment Matrix
  const [matrixClientId, setMatrixClientId] = useState<string>("");
  const [matrixCheckedKeys, setMatrixCheckedKeys] = useState<Set<string>>(new Set());
  const [savingMatrix, setSavingMatrix] = useState(false);

  const hasLoadedRef = useRef(false);

  const isOwner =
    user?.role === "SUPER_ADMIN" ||
    (user as any)?.account_type === "MASTER_OWNER";

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/admin/private-features", {
        headers: { Authorization: `Bearer ${getToken()}` },
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Master Owner access denied");
      } else {
        setFeatures(data.features || []);
        setGrants(data.grants || []);
        setAuditLogs(data.auditLogs || []);
        setClients(data.clients || []);
      }
    } catch (e: any) {
      setError(e?.message || "Failed to load private features");
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (authLoading) return;
    if (!user || !isOwner) {
      setLoading(false);
      return;
    }
    if (!hasLoadedRef.current) {
      hasLoadedRef.current = true;
      void loadData(false);
    }
  }, [authLoading, user?.id, isOwner]);

  // Sync checkboxes whenever matrixClientId or grants change
  useEffect(() => {
    if (!matrixClientId) {
      setMatrixCheckedKeys(new Set());
      return;
    }
    const uid = Number(matrixClientId);
    const active = new Set<string>(
      grants
        .filter((g) => Number(g.user_id) === uid && g.is_active)
        .map((g) => String(g.feature_key))
    );
    setMatrixCheckedKeys(active);
  }, [matrixClientId, grants]);

  const handleCreateFeature = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess("");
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
    if (!res.ok) setError(data.detail || "Failed to create feature");
    else {
      setSuccess(`Created private feature "${data.feature.name}" (MASTER_OWNER_ONLY default).`);
      setNewKey("");
      setNewName("");
      setNewDesc("");
      setNewRoute("");
      await loadData(true);
    }
  };

  const handleSetLevel = async (featureKey: string, accessLevel: AccessLevel) => {
    setError("");
    setSuccess("");
    const res = await fetch(`/api/admin/private-features/${encodeURIComponent(featureKey)}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getToken()}`,
      },
      body: JSON.stringify({ access_level: accessLevel }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.detail || "Failed to update access level");
    else {
      setSuccess(`Updated ${featureKey} -> ${accessLevel}`);
      await loadData(true);
    }
  };

  const handleClientGrant = async (featureKey: string, clientUserId: number, grant: boolean) => {
    setError("");
    setSuccess("");
    const res = await fetch(`/api/admin/private-features/${encodeURIComponent(featureKey)}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getToken()}`,
      },
      body: JSON.stringify({ client_user_id: clientUserId, grant }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.detail || "Failed to update client access");
    else {
      setSuccess(grant ? `Granted access on ${featureKey}` : `Revoked access on ${featureKey}`);
      await loadData(true);
    }
  };

  const handleSaveClientMatrix = async () => {
    if (!matrixClientId) return;
    setSavingMatrix(true);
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
          action: "bulk_client_update",
          client_user_id: Number(matrixClientId),
          feature_keys: Array.from(matrixCheckedKeys),
        }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.detail || "Failed to update client feature bundle");
      else {
        setSuccess(`Updated ${matrixCheckedKeys.size} shared feature(s) for client #${matrixClientId}.`);
        await loadData(true);
      }
    } finally {
      setSavingMatrix(false);
    }
  };

  if (loading) {
    return (
      <div className="p-8 flex items-center gap-3 text-slate-300">
        <RefreshCw className="h-5 w-5 animate-spin text-amber-400" />
        <span>Loading Dynamic Feature Registry &amp; Permissions...</span>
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
              Private Features &amp; Client Access is strictly locked to the Master Owner account.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const categories = ["ALL", ...Array.from(new Set(features.map((f) => String(f.category || "Workspace Tools"))))];
  const filteredFeatures = features.filter((f) => {
    if (categoryFilter !== "ALL" && String(f.category || "Workspace Tools") !== categoryFilter) return false;
    if (featureSearch.trim()) {
      const q = featureSearch.toLowerCase();
      return (
        String(f.name || "").toLowerCase().includes(q) ||
        String(f.feature_key || "").toLowerCase().includes(q) ||
        String(f.description || "").toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-6 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-semibold mb-2">
            <Shield className="h-3.5 w-3.5" />
            <span>DYNAMIC MASTER OWNER GOVERNANCE ({features.length} Modules · {clients.length} Clients)</span>
          </div>
          <h1 className="text-2xl font-bold text-white">
            Private Features &amp; Client Access
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Automatically syncs every workspace module and Owner Research tool. Grant single/multiple tools per client or All Clients without sharing Master Owner credentials or data.
          </p>
        </div>
        <button
          onClick={() => void loadData(false)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-white/10 bg-white/[0.04] text-sm font-medium text-slate-200 hover:bg-white/[0.08] cursor-pointer"
        >
          <RefreshCw className="h-4 w-4" />
          Sync Modules &amp; Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* Multi-Feature Per-Client Assignment Matrix */}
      <div className="rounded-2xl border border-blue-500/25 bg-[#0d121f] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <CheckSquare className="h-4 w-4 text-blue-400" /> Quick Multi-Feature Client Sharing
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Select a specific customer to grant or revoke multiple features simultaneously (server-enforced).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={matrixClientId}
              onChange={(e) => setMatrixClientId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-white/15 bg-slate-950 text-xs text-white min-w-[260px]"
            >
              <option value="">Choose client account...</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name || c.username} — {c.email} ({c.plan || c.account_type} · {c.status})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!matrixClientId || savingMatrix}
              onClick={() => void handleSaveClientMatrix()}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
            >
              {savingMatrix ? "Saving..." : `Save ${matrixCheckedKeys.size} Selected`}
            </button>
          </div>
        </div>
        {matrixClientId && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t border-white/10 max-h-60 overflow-y-auto pr-1">
            {features.map((f) => {
              const checked = matrixCheckedKeys.has(f.feature_key);
              return (
                <label
                  key={f.feature_key}
                  className={`flex items-start gap-2.5 p-2.5 rounded-xl border text-xs cursor-pointer transition ${
                    checked
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"
                      : "border-white/10 bg-black/30 text-slate-300 hover:border-white/25"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setMatrixCheckedKeys((prev) => {
                        const next = new Set(prev);
                        if (next.has(f.feature_key)) next.delete(f.feature_key);
                        else next.add(f.feature_key);
                        return next;
                      })
                    }
                    className="mt-0.5 accent-emerald-500"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{f.name}</div>
                    <div className="text-[10px] font-mono text-slate-400 truncate">{f.feature_key} · {f.access_level}</div>
                  </div>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {/* Register New Private Feature */}
      <form
        onSubmit={handleCreateFeature}
        className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4"
      >
        <h2 className="text-sm font-bold text-white flex items-center gap-2">
          <Plus className="h-4 w-4 text-amber-400" />
          Register New Private Feature (Defaults Strictly to MASTER_OWNER_ONLY)
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <input
            type="text"
            placeholder="feature_key (e.g. ai_dialer)"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            required
            className="px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-xs text-white"
          />
          <input
            type="text"
            placeholder="Display Name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            required
            className="px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-xs text-white"
          />
          <input
            type="text"
            placeholder="Route Path (optional)"
            value={newRoute}
            onChange={(e) => setNewRoute(e.target.value)}
            className="px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-xs text-white"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer"
          >
            Create Private Feature
          </button>
        </div>
        <input
          type="text"
          placeholder="Description"
          value={newDesc}
          onChange={(e) => setNewDesc(e.target.value)}
          className="w-full px-3 py-2 rounded-xl border border-white/10 bg-black/40 text-xs text-white"
        />
      </form>

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                categoryFilter === cat
                  ? "bg-amber-500 text-slate-950 border-amber-500"
                  : "border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
        <div className="relative min-w-[240px]">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={featureSearch}
            onChange={(e) => setFeatureSearch(e.target.value)}
            placeholder="Filter registered modules..."
            className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-white/10 bg-black/40 text-xs text-white"
          />
        </div>
      </div>

      {/* Dynamic Feature List */}
      <div className="space-y-4">
        {filteredFeatures.map((feat) => {
          const featureGrants = grants.filter((g) => g.feature_key === feat.feature_key);
          const q = (clientSearchByFeature[feat.feature_key] || "").toLowerCase().trim();
          const matchingClients = clients.filter((c) => {
            if (!q) return true;
            return (
              String(c.email || "").toLowerCase().includes(q) ||
              String(c.username || "").toLowerCase().includes(q) ||
              String(c.full_name || "").toLowerCase().includes(q) ||
              String(c.plan || "").toLowerCase().includes(q)
            );
          });

          return (
            <div
              key={feat.feature_key}
              className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-white">{feat.name}</h3>
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                      {feat.feature_key}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30">
                      <Layers className="h-3 w-3 inline mr-1" />
                      {feat.category || "Workspace Tools"}
                    </span>
                  </div>
                  {feat.description && (
                    <p className="text-xs text-slate-400 mt-1">{feat.description}</p>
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
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                          active
                            ? "bg-amber-500 text-slate-950 border-amber-500"
                            : "border-white/10 text-slate-300 hover:bg-white/[0.06]"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-3 border-t border-white/10 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      placeholder="Search client by email, username, or plan..."
                      value={clientSearchByFeature[feat.feature_key] || ""}
                      onChange={(e) =>
                        setClientSearchByFeature((prev) => ({
                          ...prev,
                          [feat.feature_key]: e.target.value,
                        }))
                      }
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-white/10 bg-black/40 text-xs text-white"
                    />
                  </div>
                  <select
                    value={selectedClientByFeature[feat.feature_key] || ""}
                    onChange={(e) =>
                      setSelectedClientByFeature((prev) => ({
                        ...prev,
                        [feat.feature_key]: e.target.value,
                      }))
                    }
                    className="px-3 py-1.5 rounded-xl border border-white/10 bg-slate-950 text-xs text-white flex-1 min-w-[260px]"
                  >
                    <option value="">Select from {matchingClients.length} client accounts...</option>
                    {matchingClients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.full_name || c.username} — {c.email} [{c.plan || c.account_type} · {c.status}]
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
                    className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                  >
                    Grant Access
                  </button>
                </div>

                {featureGrants.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {featureGrants.map((g) => (
                      <div
                        key={`${g.feature_key}-${g.user_id}`}
                        className={`inline-flex items-center gap-2 px-3 py-1 rounded-full border text-xs ${
                          g.is_active
                            ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                            : "bg-slate-800/70 border-slate-700 text-slate-400"
                        }`}
                      >
                        <span className="font-bold text-[10px] uppercase">
                          {g.is_active ? "ACTIVE" : "REVOKED"}
                        </span>
                        <span>
                          {g.full_name || g.username || g.email} ({g.email})
                        </span>
                        {g.is_active ? (
                          <button
                            onClick={() => void handleClientGrant(feat.feature_key, g.user_id, false)}
                            className="text-rose-400 hover:text-rose-300 cursor-pointer"
                            title="Revoke immediately"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <button
                            onClick={() => void handleClientGrant(feat.feature_key, g.user_id, true)}
                            className="text-emerald-400 hover:text-emerald-300 cursor-pointer"
                            title="Re-enable access"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">No explicit client overrides recorded for this module.</p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Audit Logs */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-6 space-y-3">
        <h2 className="text-base font-semibold text-white flex items-center gap-2">
          <History className="h-4 w-4 text-amber-400" />
          Feature Activation History &amp; Audit Logs
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-400 border-b border-white/10">
              <tr>
                <th className="py-2 pr-4">Time</th>
                <th className="py-2 pr-4">Feature</th>
                <th className="py-2 pr-4">Action</th>
                <th className="py-2 pr-4">Actor</th>
                <th className="py-2 pr-4">Target</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {auditLogs.map((log) => (
                <tr key={log.id} className="text-slate-300">
                  <td className="py-2 pr-4 whitespace-nowrap">{new Date(log.created_at).toLocaleString()}</td>
                  <td className="py-2 pr-4 font-mono">{log.feature_key}</td>
                  <td className="py-2 pr-4 font-semibold text-white">{log.action}</td>
                  <td className="py-2 pr-4">{log.actor_email || `User #${log.actor_user_id}`}</td>
                  <td className="py-2 pr-4">{log.target_email || (log.target_user_id ? `User #${log.target_user_id}` : "—")}</td>
                </tr>
              ))}
              {auditLogs.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-4 text-center text-slate-500">No audit events recorded yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
