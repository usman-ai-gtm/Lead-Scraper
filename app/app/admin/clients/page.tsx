"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { ClientProvisioningSection } from "@/components/admin/ClientProvisioningSection";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { ShieldAlert, CheckCircle2, Archive, RefreshCw, Lock } from "lucide-react";

interface LegacyLifetimeAccount {
  id: number;
  username: string;
  email: string;
  full_name?: string;
  workspace_id: number;
  status: string;
  plan_label?: string;
  subscription_start?: string | null;
  proposed_expiry_from_activation: string;
  proposed_expiry_from_now: string;
  would_be_expired_if_from_activation: boolean;
}

export default function AdminClientsPage() {
  const { user, loading: authLoading } = useAuth();
  const isAdminOrOwner = user?.role === "ADMIN" || user?.role === "SUPER_ADMIN" || user?.account_type === "MASTER_OWNER";
  const isTrueMasterOwner =
    user?.role === "SUPER_ADMIN" ||
    user?.account_type === "MASTER_OWNER" ||
    ["mu0602503@gmail.com", "admin@usmangtm.com", "selftest_founder_2026@usmanai.com"].includes(
      String(user?.email || "").toLowerCase()
    );

  const [legacyAccounts, setLegacyAccounts] = useState<LegacyLifetimeAccount[]>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [expiryMode, setExpiryMode] = useState<"FROM_NOW" | "FROM_ACTIVATION">("FROM_NOW");
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [panelOpen, setPanelOpen] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [notice, setNotice] = useState<{ text: string; type: "ok" | "err" } | null>(null);

  const loadLegacyAccounts = async () => {
    if (!isTrueMasterOwner) return;
    try {
      const res = await api.get<{ legacy_lifetime_accounts: LegacyLifetimeAccount[] }>(
        "/admin/clients/lifetime-migration"
      );
      const list = Array.isArray(res?.legacy_lifetime_accounts) ? res.legacy_lifetime_accounts : [];
      setLegacyAccounts(list);
      setSelectedIds(list.map((a) => a.id));
    } catch {
      // Hidden automatically if non-owner or unavailable
    }
  };

  useEffect(() => {
    void loadLegacyAccounts();
  }, [isTrueMasterOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleMigrate = async () => {
    setNotice(null);
    if (confirmPhrase.trim() !== "MIGRATE_TO_ANNUAL") {
      setNotice({ text: 'Type MIGRATE_TO_ANNUAL exactly to confirm migration.', type: "err" });
      return;
    }
    if (selectedIds.length === 0) {
      setNotice({ text: "Select at least one legacy Lifetime account.", type: "err" });
      return;
    }
    setMigrating(true);
    try {
      const res = await api.post<any>("/admin/clients/lifetime-migration", {
        user_ids: selectedIds,
        confirm_phrase: confirmPhrase.trim(),
        expiry_mode: expiryMode,
      });
      setNotice({
        text: `Snapshot ${res.snapshot_key} saved. Migrated ${res.migrated_count} legacy account(s) to $100 / Year Annual Pro.`,
        type: "ok",
      });
      setConfirmPhrase("");
      await loadLegacyAccounts();
    } catch (err: any) {
      setNotice({ text: err?.message || "Migration failed.", type: "err" });
    } finally {
      setMigrating(false);
    }
  };

  if (authLoading) {
    return (
      <div className="p-8 text-center text-xs text-slate-400">Verifying administrator access...</div>
    );
  }

  if (!isAdminOrOwner) {
    return (
      <div className="p-8 max-w-lg mx-auto mt-16 rounded-2xl border border-rose-500/30 bg-rose-500/10 text-center space-y-2">
        <Lock className="h-8 w-8 text-rose-400 mx-auto" />
        <h2 className="text-lg font-bold text-white">Restricted Access</h2>
        <p className="text-xs text-slate-300">Administrator or Master Owner role required.</p>
      </div>
    );
  }

  return (
      <div className="space-y-6 animate-fade-in">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-purple-400 mb-1">
              <span className="h-2 w-2 rounded-full bg-purple-500 animate-pulse" />
              <span>Multi-Tenant Account Provisioning &amp; Governance</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              Client Accounts &amp; Subscription Management
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Real-time multi-tenant management: provision client seats, assign Starter / Professional / Business / Agency plans in PKR or USD, manage quotas &amp; overrides, and review legacy migrations.{" "}
              <Link href="/app/admin/plans" className="text-blue-400 hover:underline font-bold">Open Legacy Migration &amp; Global Release Console →</Link>
            </p>
          </div>
        </div>

        {isTrueMasterOwner && legacyAccounts.length > 0 && (
          <div className="rounded-2xl border border-amber-500/35 bg-amber-950/20 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <Archive className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-bold text-amber-200">
                    Legacy Lifetime Accounts Review ({legacyAccounts.length} grandfathered customer accounts preserved)
                  </h2>
                  <p className="text-xs text-slate-300 mt-0.5">
                    Existing Lifetime accounts were intentionally preserved untouched when switching pricing to $100 / Year. Review them here and optionally migrate with an automatic DB snapshot backup.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPanelOpen((v) => !v)}
                className="px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-bold cursor-pointer shrink-0"
              >
                {panelOpen ? "Hide Legacy Migration Review" : "Review & Migrate Legacy Accounts"}
              </button>
            </div>

            {notice && (
              <div
                className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
                  notice.type === "ok"
                    ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-200"
                    : "bg-rose-500/15 border-rose-500/35 text-rose-200"
                }`}
              >
                {notice.type === "ok" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <ShieldAlert className="h-4 w-4 shrink-0" />}
                <span>{notice.text}</span>
              </div>
            )}

            {panelOpen && (
              <div className="space-y-4 pt-2 border-t border-amber-500/20 text-xs">
                <div className="overflow-x-auto rounded-xl border border-white/10 bg-black/30">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/10 text-[11px] uppercase text-slate-400">
                        <th className="py-2.5 px-3">Select</th>
                        <th className="py-2.5 px-3">User</th>
                        <th className="py-2.5 px-3">Activated</th>
                        <th className="py-2.5 px-3">New Expiry (If 1 Yr From Now)</th>
                        <th className="py-2.5 px-3">New Expiry (If 1 Yr From Activation)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {legacyAccounts.map((acc) => {
                        const checked = selectedIds.includes(acc.id);
                        return (
                          <tr key={acc.id} className="hover:bg-white/[0.02]">
                            <td className="py-2 px-3">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setSelectedIds((prev) =>
                                    e.target.checked ? [...prev, acc.id] : prev.filter((id) => id !== acc.id)
                                  )
                                }
                              />
                            </td>
                            <td className="py-2 px-3 font-mono text-white">
                              #{acc.id} • {acc.email || acc.username}
                            </td>
                            <td className="py-2 px-3 text-slate-300">
                              {acc.subscription_start ? new Date(acc.subscription_start).toLocaleDateString() : "N/A"}
                            </td>
                            <td className="py-2 px-3 text-emerald-300 font-mono">
                              {new Date(acc.proposed_expiry_from_now).toLocaleDateString()} (ACTIVE)
                            </td>
                            <td className={`py-2 px-3 font-mono ${acc.would_be_expired_if_from_activation ? "text-rose-300" : "text-amber-300"}`}>
                              {new Date(acc.proposed_expiry_from_activation).toLocaleDateString()}{" "}
                              {acc.would_be_expired_if_from_activation ? "(EXPIRED)" : "(ACTIVE)"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">1-Year Expiration Rule</label>
                    <select
                      value={expiryMode}
                      onChange={(e) => setExpiryMode(e.target.value as "FROM_NOW" | "FROM_ACTIVATION")}
                      className="rounded-xl border border-white/10 bg-[#121824] px-3 py-2 text-white text-xs"
                    >
                      <option value="FROM_NOW">1 Year from Today (Keep Active 12 Months)</option>
                      <option value="FROM_ACTIVATION">1 Year from Original Activation Date</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">
                      Type <code className="text-amber-300">MIGRATE_TO_ANNUAL</code> to confirm snapshot &amp; conversion
                    </label>
                    <input
                      type="text"
                      value={confirmPhrase}
                      onChange={(e) => setConfirmPhrase(e.target.value)}
                      placeholder="MIGRATE_TO_ANNUAL"
                      className="rounded-xl border border-white/10 bg-[#121824] px-3 py-2 text-white font-mono text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleMigrate}
                    disabled={migrating || selectedIds.length === 0}
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs inline-flex items-center gap-2 cursor-pointer disabled:opacity-40"
                  >
                    {migrating ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
                    <span>Snapshot &amp; Migrate {selectedIds.length} Selected Account(s)</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <ClientProvisioningSection />
      </div>
  );
}
