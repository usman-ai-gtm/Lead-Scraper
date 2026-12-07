"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import {
  Building2, Users, Plus, Lock, Sparkles, ArrowRight, RefreshCw, BarChart3, CheckCircle2
} from "lucide-react";

export default function AgencyWorkspacesPage() {
  const { user, switchWorkspace } = useAuth();
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [members, setMembers] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);

  const [wsName, setWsName] = useState("");
  const [clientLabel, setClientLabel] = useState("");
  const [leadCap, setLeadCap] = useState("5000");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("MANAGER");
  const [msg, setMsg] = useState<string | null>(null);

  const authHeaders = () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") : "";
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/workspaces", { headers: authHeaders(), cache: "no-store" });
      const d = await res.json();
      if (res.status === 403 || res.status === 401) {
        setForbidden(d.detail || "Multi-Client Agency Workspaces requires Agency plan.");
        return;
      }
      setForbidden(null);
      setWorkspaces(d.workspaces || []);
      setMembers(d.members || []);
      setSummary(d.cross_workspace_summary || null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return <div className="p-8 text-slate-300 flex items-center gap-2"><RefreshCw className="h-5 w-5 animate-spin text-blue-400" /> Loading Agency Workspaces...</div>;

  if (forbidden) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-8 text-center space-y-4">
          <Lock className="h-10 w-10 text-amber-400 mx-auto" />
          <h1 className="text-2xl font-bold text-white">Agency Multi-Client Workspaces Locked</h1>
          <p className="text-sm text-slate-300">{forbidden}</p>
          <Link href="/app/subscription" className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-bold">
            <Sparkles className="h-4 w-4" /> Upgrade to Agency Plan <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Building2 className="h-6 w-6 text-indigo-400" /> Agency Multi-Client Workspaces & Quotas
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Create isolated sub-workspaces per agency client, allocate lead caps, invite team members, and view cross-workspace totals.
          </p>
        </div>
        {summary && (
          <div className="flex gap-3 text-xs">
            <div className="px-3.5 py-2 rounded-xl border border-white/10 bg-[#0d121f]">
              Workspaces: <strong className="text-white">{summary.total_workspaces}</strong> / {summary.max_workspaces < 0 ? "∞" : summary.max_workspaces}
            </div>
            <div className="px-3.5 py-2 rounded-xl border border-white/10 bg-[#0d121f]">
              Combined Client Leads: <strong className="text-emerald-400">{summary.total_leads_across_clients}</strong>
            </div>
          </div>
        )}
      </div>

      {msg && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">{msg}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
          <h2 className="text-sm font-bold text-white flex items-center gap-2"><Plus className="h-4 w-4 text-blue-400" /> Create Client Workspace</h2>
          <input value={wsName} onChange={(e) => setWsName(e.target.value)} placeholder="Workspace Name (e.g. Acme Client Hub)" className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white" />
          <div className="grid grid-cols-2 gap-2">
            <input value={clientLabel} onChange={(e) => setClientLabel(e.target.value)} placeholder="Client Account Label" className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white" />
            <input type="number" value={leadCap} onChange={(e) => setLeadCap(e.target.value)} placeholder="Monthly Lead Cap" className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white" />
          </div>
          <button
            type="button"
            onClick={async () => {
              const res = await fetch("/api/workspaces", {
                method: "POST",
                headers: authHeaders(),
                body: JSON.stringify({ action: "create_workspace", name: wsName, client_label: clientLabel, monthly_lead_cap: Number(leadCap) || null }),
              });
              const d = await res.json();
              if (!res.ok) return setMsg(d.detail || "Failed");
              setWsName(""); setClientLabel("");
              setMsg(`Created client workspace "${d.workspace.name}".`);
              await loadData();
            }}
            className="w-full py-2.5 rounded-xl bg-blue-600 text-white text-xs font-bold"
          >
            Create Client Workspace
          </button>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
          <h2 className="text-sm font-bold text-white flex items-center gap-2"><Users className="h-4 w-4 text-emerald-400" /> Team Roles & Members ({members.length})</h2>
          <div className="flex gap-2">
            <input value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="colleague@agency.com" className="flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white" />
            <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white">
              <option value="MANAGER">Manager</option>
              <option value="MEMBER">Member</option>
              <option value="VIEWER">Viewer</option>
            </select>
            <button
              type="button"
              onClick={async () => {
                const res = await fetch("/api/workspaces", {
                  method: "POST",
                  headers: authHeaders(),
                  body: JSON.stringify({ action: "invite_member", email: inviteEmail, member_role: inviteRole }),
                });
                const d = await res.json();
                if (!res.ok) return setMsg(d.detail || "Failed");
                setInviteEmail("");
                setMsg(`Added ${d.member.invited_email} as ${d.member.member_role}.`);
                await loadData();
              }}
              className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
            >
              Add
            </button>
          </div>
          <div className="space-y-1.5 max-h-36 overflow-y-auto">
            {members.map((m) => (
              <div key={m.id} className="flex items-center justify-between text-xs bg-white/[0.02] px-3 py-2 rounded-xl">
                <span className="text-slate-200">{m.invited_email}</span>
                <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-bold">{m.member_role}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Cross-Workspace Reporting */}
      <div className="rounded-2xl border border-white/10 bg-[#0d121f] p-5 space-y-3">
        <h2 className="text-sm font-bold text-white flex items-center gap-2"><BarChart3 className="h-4 w-4 text-sky-400" /> Managed Workspaces & Cross-Workspace Metrics</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {workspaces.map((w) => (
            <div key={w.id} className="rounded-xl border border-white/10 bg-black/40 p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-white">{w.client_label || w.name}</span>
                <span className="text-[10px] text-slate-400">WS #{w.id}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center bg-white/[0.03] p-2 rounded-lg">
                <div><div className="text-white font-bold">{w.leads_count}</div><div className="text-[10px] text-slate-500">Leads</div></div>
                <div><div className="text-white font-bold">{w.deals_count}</div><div className="text-[10px] text-slate-500">CRM Deals</div></div>
                <div><div className="text-white font-bold">{w.workflows_count}</div><div className="text-[10px] text-slate-500">Workflows</div></div>
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="text-[10px] text-slate-400">Lead Cap: {w.monthly_lead_cap ?? "Plan Default"}</span>
                <button type="button" onClick={() => switchWorkspace(w.id)} className="text-blue-400 hover:underline text-[11px] font-semibold">
                  Switch Context
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
