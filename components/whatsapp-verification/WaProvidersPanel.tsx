"use client";

import React, { useState } from "react";
import { ShieldCheck, RefreshCw, ExternalLink, AlertCircle, CheckCircle2, Settings2 } from "lucide-react";

interface WaProvidersPanelProps {
  providers: any[];
  authHeaders: (json?: boolean) => Record<string, string>;
  onUpdated: (providers: any[], message: string) => void;
  onError: (msg: string) => void;
}

export function WaProvidersPanel({
  providers,
  authHeaders,
  onUpdated,
  onError,
}: WaProvidersPanelProps) {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [formFields, setFormFields] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const openEditor = (p: any) => {
    setEditingKey(editingKey === p.provider_key ? null : p.provider_key);
    setFormFields({ ...(p.non_secret_config || {}) });
  };

  const handleSave = async (providerKey: string) => {
    setBusyKey(`save:${providerKey}`);
    onError("");
    try {
      const res = await fetch("/api/admin/whatsapp-verification/providers", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          action: "save_credentials",
          provider_key: providerKey,
          fields: formFields,
          is_enabled: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onError(data.detail || "Failed to save provider credentials");
        return;
      }
      setEditingKey(null);
      onUpdated(data.providers || [], data.test_result?.message || "Credentials saved cleanly.");
    } catch (e: any) {
      onError(e?.message || "Failed to save credentials");
    } finally {
      setBusyKey(null);
    }
  };

  const handleTest = async (providerKey: string) => {
    setBusyKey(`test:${providerKey}`);
    onError("");
    try {
      const res = await fetch("/api/admin/whatsapp-verification/providers", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({ action: "test_connection", provider_key: providerKey }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onError(data.detail || "Health test failed");
        return;
      }
      onUpdated(data.providers || [], data.test_result?.message || "Connection checked.");
    } catch (e: any) {
      onError(e?.message || "Health check failed");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" /> Verification Providers, Documented Capabilities & Cost Controls
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Official Meta APIs prohibit silent consumer lookup without sending messages. Paid lookup credits are never spent automatically without explicit Owner execution.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {providers.map((p) => {
          const isEditing = editingKey === p.provider_key;
          return (
            <div key={p.provider_key} className="rounded-xl border border-white/10 bg-slate-950/60 p-3.5 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-100 flex items-center gap-1.5">
                    {p.provider_name}
                    <a
                      href={p.official_docs_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-400 hover:text-blue-300"
                      title="Official Provider Documentation"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{p.honest_capability_summary}</div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full border text-[10px] font-bold shrink-0 ${
                    p.health_status === "CONNECTED"
                      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                      : p.health_status === "CONFIGURED"
                      ? "bg-blue-500/20 text-blue-300 border-blue-500/40"
                      : p.health_status === "ERROR"
                      ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                      : "bg-slate-800 text-slate-300 border-white/10"
                  }`}
                >
                  {p.health_status}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px] bg-slate-900/60 rounded-lg p-2 border border-white/5">
                <div>
                  <span className="text-slate-400">Consumer Lookup: </span>
                  <strong className={p.supports_consumer_lookup ? "text-emerald-300" : "text-amber-300"}>
                    {p.supports_consumer_lookup ? "Supported (BSP)" : "Not Supported Silently"}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-400">Profile Picture: </span>
                  <strong className="text-slate-200">{p.supports_profile_picture === "OWNED_WABA_ONLY" ? "Owned WABA Only" : "Unavailable"}</strong>
                </div>
                <div className="col-span-2 text-slate-300">
                  <span className="text-slate-400">Pricing: </span>{p.pricing_summary}
                </div>
                <div className="col-span-2 text-slate-300">
                  <span className="text-slate-400">Rate Limit: </span>{p.rate_limit_summary}
                </div>
              </div>

              <div className="rounded-lg bg-amber-500/5 border border-amber-500/20 p-2 text-[11px] text-amber-200/90 flex items-start gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-400" />
                <span>{p.limitation_notice}</span>
              </div>

              {p.masked_preview && (
                <div className="text-[11px] text-slate-400 font-mono">
                  Stored Key Preview: <span className="text-slate-200">{p.masked_preview}</span>
                </div>
              )}
              {p.last_error && (
                <div className="text-[11px] text-rose-300">Last Error: {p.last_error}</div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                {p.credential_fields?.length > 0 && (
                  <button
                    type="button"
                    onClick={() => openEditor(p)}
                    className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 flex items-center gap-1"
                  >
                    <Settings2 className="h-3 w-3" /> {isEditing ? "Cancel" : p.configured ? "Update Credentials" : "Configure"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleTest(p.provider_key)}
                  disabled={busyKey === `test:${p.provider_key}`}
                  className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-[11px] text-emerald-200 flex items-center gap-1"
                >
                  {busyKey === `test:${p.provider_key}` ? (
                    <RefreshCw className="h-3 w-3 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3" />
                  )}
                  Test Connection ($0)
                </button>
              </div>

              {isEditing && (
                <div className="pt-2 border-t border-white/10 space-y-2">
                  {p.credential_fields.map((f: any) => (
                    <div key={f.key}>
                      <label className="text-[11px] text-slate-400 block mb-0.5">{f.label}</label>
                      <input
                        type={f.secret ? "password" : "text"}
                        value={formFields[f.key] || ""}
                        onChange={(e) => setFormFields((prev) => ({ ...prev, [f.key]: e.target.value }))}
                        placeholder={f.placeholder}
                        className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => void handleSave(p.provider_key)}
                    disabled={busyKey === `save:${p.provider_key}`}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white"
                  >
                    {busyKey === `save:${p.provider_key}` ? "Encrypting & Testing..." : "Save Encrypted Credentials"}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
