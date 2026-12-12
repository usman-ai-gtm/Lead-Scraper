"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import {
  Plug, CheckCircle2, AlertTriangle, KeyRound, Webhook, Settings2, Lock,
  RefreshCw, Play, Trash2, Copy, Check, Plus, X
} from "lucide-react";

export default function IntegrationsEcosystemPage() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [integrations, setIntegrations] = useState<any[]>([]);
  const [apiKeys, setApiKeys] = useState<any[]>([]);
  const [webhooks, setWebhooks] = useState<any[]>([]);
  const [entitlements, setEntitlements] = useState<any>({});
  const [categoryFilter, setCategoryFilter] = useState("ALL");

  // Config Modal
  const [editing, setEditing] = useState<any>(null);
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // API Key & Webhook inputs
  const [newKeyName, setNewKeyName] = useState("");
  const [createdPlainKey, setCreatedPlainKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [whName, setWhName] = useState("");
  const [whUrl, setWhUrl] = useState("");

  const authHeaders = () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/integrations", { headers: authHeaders(), cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setIntegrations(d.integrations || []);
        setApiKeys(d.api_keys || []);
        setWebhooks(d.webhooks || []);
        setEntitlements(d.entitlements || {});
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleTest = async (connectorKey: string) => {
    setTestingKey(connectorKey);
    setBanner(null);
    try {
      const res = await fetch(`/api/integrations/${encodeURIComponent(connectorKey)}/test`, {
        method: "POST",
        headers: authHeaders(),
      });
      const d = await res.json();
      setBanner({
        type: d.ok ? "ok" : "err",
        text: `${connectorKey}: ${d.detail || d.status || "Tested"}`,
      });
      await loadData();
    } finally {
      setTestingKey(null);
    }
  };

  const categories = ["ALL", ...Array.from(new Set(integrations.map((i) => i.category)))];
  const visible = categoryFilter === "ALL" ? integrations : integrations.filter((i) => i.category === categoryFilter);

  if (loading) {
    return (
      <div className="p-8 text-slate-300 flex items-center gap-2">
        <RefreshCw className="h-5 w-5 animate-spin text-blue-400" /> Loading Integration Ecosystem...
      </div>
    );
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Plug className="h-6 w-6 text-blue-400" /> Integrations Ecosystem, API Keys & Webhooks
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            All connector credentials are AES-256-CBC encrypted per workspace and tested live against real endpoints.
          </p>
        </div>
        <Link href="/app/gmail-health" className="px-4 py-2 rounded-xl bg-emerald-600/20 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
          Open Gmail Deliverability & Health →
        </Link>
      </div>

      {banner && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex items-center justify-between ${
            banner.type === "ok"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/30 bg-rose-500/10 text-rose-200"
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)}><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {/* Category Filter */}
      <div className="flex flex-wrap gap-2">
        {categories.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCategoryFilter(c)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
              categoryFilter === c ? "bg-blue-600 text-white border-blue-500" : "bg-[#0d121f] text-slate-400 border-white/10"
            }`}
          >
            {c}
          </button>
        ))}
      </div>

      {/* Connectors Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {visible.map((conn) => (
          <div key={conn.connector_key} className="rounded-2xl border border-white/10 bg-[#0d121f] p-4 flex flex-col justify-between space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-white">{conn.name}</span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    conn.status === "CONNECTED"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : conn.status === "CONFIGURED"
                      ? "bg-sky-500/20 text-sky-300"
                      : conn.status === "ERROR"
                      ? "bg-rose-500/20 text-rose-300"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  {conn.status}
                </span>
              </div>
              <div className="text-[10px] text-slate-500">{conn.category} • {conn.auth_type}</div>
              <p className="text-xs text-slate-400">{conn.description}</p>
              {conn.masked_preview && (
                <div className="text-[10px] text-emerald-300 font-mono">Saved secret: {conn.masked_preview}</div>
              )}
              {conn.last_error && (
                <div className="text-[10px] text-rose-300 truncate">{conn.last_error}</div>
              )}
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-white/10">
              {!conn.unlocked ? (
                <Link href="/app/subscription" className="w-full py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5">
                  <Lock className="h-3.5 w-3.5" /> Requires Business+ Plan
                </Link>
              ) : conn.connector_key === "gmail" ? (
                <>
                  <Link href="/app/accounts" className="flex-1 py-2 rounded-xl bg-blue-600/20 text-blue-300 text-xs font-semibold text-center">
                    Manage Gmail OAuth
                  </Link>
                  <button
                    type="button"
                    onClick={() => void handleTest("gmail")}
                    disabled={testingKey === "gmail"}
                    className="px-3 py-2 rounded-xl border border-white/10 bg-white/[0.04] text-xs text-white"
                  >
                    {testingKey === "gmail" ? "..." : "Test"}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(conn);
                      setFormValues({ ...(conn.config_json || {}) });
                    }}
                    className="flex-1 py-2 rounded-xl border border-white/10 bg-white/[0.05] hover:bg-white/[0.1] text-white text-xs font-semibold inline-flex items-center justify-center gap-1"
                  >
                    <Settings2 className="h-3.5 w-3.5" /> Configure
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTest(conn.connector_key)}
                    disabled={testingKey === conn.connector_key}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-xs font-bold inline-flex items-center gap-1"
                  >
                    <Play className="h-3 w-3" /> {testingKey === conn.connector_key ? "Testing" : "Test"}
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Developer API Keys & Outgoing Webhooks */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-amber-400" /> Developer REST API v1 Keys
            </h2>
            {!entitlements.developer_api && <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300">Business+ Required</span>}
          </div>
          <p className="text-[11px] text-slate-400">Endpoint: <code>GET/POST /api/v1/leads</code> with header <code>Authorization: Bearer usm_live_...</code></p>
          {entitlements.developer_api && (
            <div className="flex gap-2">
              <input value={newKeyName} onChange={(e) => setNewKeyName(e.target.value)} placeholder="Key label (e.g. Zapier Prod)" className="flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white" />
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch("/api/integrations/api-keys", {
                    method: "POST",
                    headers: authHeaders(),
                    body: JSON.stringify({ name: newKeyName || "API Key" }),
                  });
                  const d = await res.json();
                  if (res.ok) {
                    setCreatedPlainKey(d.plaintext_key);
                    setNewKeyName("");
                    await loadData();
                  } else {
                    setBanner({ type: "err", text: d.detail || "Failed" });
                  }
                }}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold inline-flex items-center gap-1"
              >
                <Plus className="h-3.5 w-3.5" /> Generate Key
              </button>
            </div>
          )}
          {createdPlainKey && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-1">
              <div className="text-[11px] font-bold text-emerald-300">Copy your secret API key now (shown once):</div>
              <div className="flex items-center justify-between gap-2 font-mono text-xs text-white break-all">
                <span>{createdPlainKey}</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(createdPlainKey);
                    setCopiedKey(true);
                  }}
                  className="px-2 py-1 rounded bg-white/10 shrink-0"
                >
                  {copiedKey ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            {apiKeys.map((k) => (
              <div key={k.id} className="flex items-center justify-between text-xs bg-white/[0.02] px-3 py-2 rounded-xl border border-white/5">
                <div>
                  <div className="font-semibold text-white">{k.name} <span className="font-mono text-slate-400">({k.key_prefix}...)</span></div>
                  <div className="text-[10px] text-slate-500">{k.is_active ? "Active" : "Revoked"}</div>
                </div>
                {k.is_active && (
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch(`/api/integrations/api-keys?id=${k.id}`, { method: "DELETE", headers: authHeaders() });
                      await loadData();
                    }}
                    className="text-rose-400 hover:underline text-[11px]"
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Outgoing Webhooks */}
        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Webhook className="h-4 w-4 text-purple-400" /> Outgoing Event Webhooks
            </h2>
            {!entitlements.webhooks && <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300">Business+ Required</span>}
          </div>
          {entitlements.webhooks && (
            <div className="space-y-2">
              <input value={whName} onChange={(e) => setWhName(e.target.value)} placeholder="Webhook name" className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white" />
              <div className="flex gap-2">
                <input value={whUrl} onChange={(e) => setWhUrl(e.target.value)} placeholder="https://hooks.yourdomain.com/usman-events" className="flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white" />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch("/api/integrations/webhooks", {
                      method: "POST",
                      headers: authHeaders(),
                      body: JSON.stringify({ name: whName || "Event Webhook", target_url: whUrl }),
                    });
                    const d = await res.json();
                    if (res.ok) {
                      setWhName(""); setWhUrl("");
                      setBanner({ type: "ok", text: `Webhook added. Signing secret: ${d.signing_secret}` });
                      await loadData();
                    } else {
                      setBanner({ type: "err", text: d.detail || "Failed" });
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-purple-600 text-white text-xs font-bold"
                >
                  Add Webhook
                </button>
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            {webhooks.map((w) => (
              <div key={w.id} className="flex items-center justify-between text-xs bg-white/[0.02] px-3 py-2 rounded-xl border border-white/5">
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">{w.name}</div>
                  <div className="text-[10px] text-slate-400 truncate">{w.target_url}</div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch(`/api/integrations/webhooks?id=${w.id}`, { method: "DELETE", headers: authHeaders() });
                    await loadData();
                  }}
                  className="text-rose-400 shrink-0 ml-2"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Configure Connector Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0d121f] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Configure {editing.name}</h3>
              <button type="button" onClick={() => setEditing(null)}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            <div className="rounded-xl border border-blue-500/20 bg-blue-500/[0.06] p-3 text-[11px] text-slate-300 space-y-1">
              <div className="font-bold text-blue-200">Quick Setup Guide</div>
              <p>
                {editing.connector_key === "google_sheets"
                  ? "1) Share or copy your target Google Sheet URL. 2) Paste your OAuth Access/Service Token or Sheet ID below. 3) Click Encrypt & Save, then click Test to verify access."
                  : editing.connector_key === "google_drive"
                  ? "1) Open Google Drive and copy the target Folder ID from the URL bar. 2) Authorize or paste your Drive token below. 3) Save and run Test."
                  : editing.connector_key === "google_calendar"
                  ? "1) Choose your target Google Calendar ID (default: primary). 2) Paste your Calendar token/key below. 3) Save and click Test."
                  : "1) Copy the required credentials from your provider dashboard. 2) Paste them below — secrets are encrypted server-side before saving. 3) Click Test to confirm connection."}
              </p>
            </div>
            <div className="space-y-3">
              {(editing.config_fields || []).map((f: any) => (
                <div key={f.key}>
                  <label className="text-[11px] font-semibold text-slate-300">{f.label}</label>
                  <input
                    type={f.secret ? "password" : "text"}
                    value={formValues[f.key] || ""}
                    onChange={(e) => setFormValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    placeholder={f.placeholder}
                    className="w-full mt-1 rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white"
                  />
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 rounded-xl border border-white/10 text-xs text-slate-300">Cancel</button>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch(`/api/integrations/${encodeURIComponent(editing.connector_key)}/configure`, {
                    method: "POST",
                    headers: authHeaders(),
                    body: JSON.stringify(formValues),
                  });
                  const d = await res.json();
                  setEditing(null);
                  setBanner({ type: res.ok ? "ok" : "err", text: d.message || d.detail });
                  await loadData();
                }}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold"
              >
                Encrypt & Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
