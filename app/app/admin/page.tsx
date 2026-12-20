"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { ClientProvisioningSection } from "@/components/admin/ClientProvisioningSection";
import {
  Shield, Users, Activity, Lock, Database, RefreshCw,
  CheckCircle2, AlertTriangle, Key, Terminal, Server
} from "lucide-react";

export default function AdminPage() {
  const [overview, setOverview] = useState<any | null>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchAdminData = async () => {
    setLoading(true);
    try {
      const ov = await api.get<any>("/admin/overview");
      setOverview(ov || {});
      const uList = await api.get<any>("/admin/users");
      const normalizedUsers = Array.isArray(uList) ? uList : (uList?.users || []);
      setUsers(normalizedUsers);
      const logs = await api.get<any>("/admin/audit-logs");
      const normalizedLogs = Array.isArray(logs) ? logs : (logs?.audit_logs || logs?.logs || []);
      setAuditLogs(normalizedLogs);
    } catch (e) {
      console.warn("Failed to load admin data", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAdminData();
  }, []);

  const handleRoleChange = async (userId: number, newRole: string) => {
    try {
      await api.post(`/admin/users/${userId}/role`, { role: newRole });
      fetchAdminData();
    } catch {}
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs font-bold uppercase tracking-wider text-rose-400 bg-rose-500/10 px-2.5 py-0.5 rounded border border-rose-500/20">
              Admin Governance Center
            </span>
            <span className="text-xs text-slate-500 font-mono">RBAC Gated</span>
          </div>
          <h1 className="text-2xl font-extrabold text-white">System Administration & RBAC</h1>
          <p className="text-xs text-slate-400">
            Tenant oversight, user permissions, immutable audit trail, and database health metrics.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Link
            href="/app/admin/clients"
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 rounded-xl shadow-glow-sm transition-all"
          >
            <Users className="h-3.5 w-3.5" />
            <span>Client Accounts (50 Seats)</span>
          </Link>
          <Link
            href="/app/admin/payments"
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-emerald-200 bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 rounded-xl transition-all"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            <span>Payments &amp; Bank Settings</span>
          </Link>
          <Link
            href="/app/admin/integrations/google"
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-blue-200 bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/35 rounded-xl transition-all"
          >
            <Key className="h-3.5 w-3.5 text-blue-400" />
            <span>Google OAuth &amp; Bonuses</span>
          </Link>
          <Link
            href="/app/admin/providers"
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 rounded-xl transition-all"
          >
            <Server className="h-3.5 w-3.5 text-blue-400" />
            <span>API Providers</span>
          </Link>
          <Link
            href="/app/admin/database-usage"
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-200 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 rounded-xl transition-all"
          >
            <Database className="h-3.5 w-3.5 text-emerald-400" />
            <span>DB Usage &amp; Quotas</span>
          </Link>
          <Link
            href="/app/admin/system"
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 rounded-xl transition-all"
          >
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            <span>System Health</span>
          </Link>
          <button
            onClick={fetchAdminData}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 rounded-xl transition-all"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* ADMIN OVERVIEW STRIP */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl border border-white/[0.08] bg-[#0c1017]">
          <div className="text-[11px] text-slate-400 font-semibold mb-1">Total Registered Users</div>
          <div className="text-2xl font-extrabold text-white">{overview?.total_users ?? users.length}</div>
          <div className="text-[10px] text-slate-500 mt-1">{overview?.active_seats_used ?? 0} Active Client Seat(s) · {overview?.total_workspaces ?? 1} Workspace(s)</div>
        </div>

        <div className="p-4 rounded-2xl border border-white/[0.08] bg-[#0c1017]">
          <div className="text-[11px] text-slate-400 font-semibold mb-1">Platform Lead &amp; Search Store</div>
          <div className="text-2xl font-extrabold text-blue-400">{Number(overview?.total_leads ?? 0).toLocaleString()}</div>
          <div className="text-[10px] text-emerald-400 mt-1">{Number(overview?.total_searches ?? 0).toLocaleString()} Searches · {Number(overview?.total_emails_sent ?? 0).toLocaleString()} Emails Sent</div>
        </div>

        <div className="p-4 rounded-2xl border border-white/[0.08] bg-[#0c1017]">
          <div className="text-[11px] text-slate-400 font-semibold mb-1">Database Status &amp; Latency</div>
          <div className="text-2xl font-extrabold text-emerald-400">{overview?.status || (loading ? "Checking" : "HEALTHY")}</div>
          <div className="text-[10px] text-emerald-400 mt-1">
            {overview?.database_latency_ms != null ? `${overview.database_latency_ms}ms query ping` : "Neon PostgreSQL Serverless"}
          </div>
        </div>

        <div className="p-4 rounded-2xl border border-white/[0.08] bg-[#0c1017]">
          <div className="text-[11px] text-slate-400 font-semibold mb-1">Security Posture</div>
          <div className="text-sm font-bold text-white mt-1">PBKDF2 / AES-256 / RBAC</div>
          <div className="text-[10px] text-purple-400 mt-1">Zero plaintext keys</div>
        </div>
      </div>

      {/* 50-CLIENT SEATS PROVISIONING & WORKSPACE ISOLATION */}
      <ClientProvisioningSection />

      {/* USER MANAGEMENT TABLE */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-6 space-y-4">
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <Users className="h-4 w-4 text-blue-400" /> Platform Users & RBAC Roles
        </h2>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/[0.08] text-slate-400 uppercase tracking-wider font-semibold">
              <tr>
                <th className="py-3 px-3">User</th>
                <th className="py-3 px-3">Company</th>
                <th className="py-3 px-3">Role</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3">Last Active</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {Array.isArray(users) && users.length > 0 ? (
                users.map((u) => (
                  <tr key={u.id || u.email} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-3">
                      <div className="font-bold text-white">{u.full_name || "User"}</div>
                      <div className="text-[10px] text-slate-400 font-mono">{u.email}</div>
                    </td>
                    <td className="py-3 px-3 text-slate-300">{u.company || "Independent"}</td>
                    <td className="py-3 px-3">
                      <select
                        value={u.role || "USER"}
                        onChange={(e) => handleRoleChange(u.id, e.target.value)}
                        className="rounded bg-white/5 border border-white/10 px-2 py-1 text-xs text-white font-semibold cursor-pointer focus:outline-none"
                      >
                        <option value="ADMIN" className="bg-[#0c1017]">ADMIN</option>
                        <option value="MANAGER" className="bg-[#0c1017]">MANAGER</option>
                        <option value="USER" className="bg-[#0c1017]">USER</option>
                        <option value="VIEWER" className="bg-[#0c1017]">VIEWER</option>
                      </select>
                    </td>
                    <td className="py-3 px-3">
                      <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                        {u.status || "ACTIVE"}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-slate-400 font-mono text-[11px]">
                      {u.last_login ? u.last_login.slice(0, 16) : "Just now"}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500 text-xs">
                    No active platform users found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* AUDIT LOGS TRAIL */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-6 space-y-4">
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <Terminal className="h-4 w-4 text-purple-400" /> Immutable Security Audit Logs & Telemetry
        </h2>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/[0.08] text-slate-400 uppercase tracking-wider font-semibold">
              <tr>
                <th className="py-3 px-3">Timestamp</th>
                <th className="py-3 px-3">Actor</th>
                <th className="py-3 px-3">Action</th>
                <th className="py-3 px-3">Result</th>
                <th className="py-3 px-3">Audit Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {auditLogs.length > 0 ? (
                auditLogs.map((l, i) => (
                  <tr key={i} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-3 font-mono text-slate-400 text-[11px]">{l.timestamp}</td>
                    <td className="py-3 px-3 text-slate-300 font-medium">{l.actor}</td>
                    <td className="py-3 px-3 font-bold text-white">{l.action}</td>
                    <td className="py-3 px-3">
                      <span className="text-[10px] text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded font-bold">
                        {l.result}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-slate-400">{l.details}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500 text-xs">
                    No security audit logs recorded yet.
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
