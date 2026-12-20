"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Database,
  HardDrive,
  Network,
  PauseCircle,
  RefreshCw,
  Server,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(val >= 10 || i === 0 ? 1 : 2)} ${units[i]}`;
}

function barColor(pct: number): string {
  if (pct >= 95) return "bg-rose-500";
  if (pct >= 80) return "bg-amber-400";
  if (pct >= 50) return "bg-sky-400";
  return "bg-emerald-400";
}

export default function AdminDatabaseUsagePage() {
  const { user, loading: authLoading } = useAuth();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyAction, setBusyAction] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [forbidden, setForbidden] = useState(false);

  const isTrueMasterOwner =
    user?.role === "SUPER_ADMIN" ||
    (user as any)?.account_type === "MASTER_OWNER";
  const userId = user?.id;

  const getToken = () =>
    typeof window !== "undefined" ? localStorage.getItem("usman_gtm_token") || "" : "";

  const loadData = useCallback(async (bypassCache = false, silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setError("");
    try {
      const qs = bypassCache ? "?refresh=1" : "";
      const res = await fetch(`/api/admin/database-usage${qs}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        return;
      }
      const json = await res.json();
      if (!res.ok) {
        setError(json?.detail || "Failed to load database usage metrics.");
        return;
      }
      setData(json);
    } catch (e: any) {
      setError(e?.message || "Network error loading database usage telemetry.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!userId || !isTrueMasterOwner) {
      setForbidden(true);
      setLoading(false);
      return;
    }
    void loadData(false, false);
  }, [authLoading, userId, isTrueMasterOwner, loadData]);

  const handleSlotAction = async (action: "reset_and_probe" | "ping_slot", slot: string) => {
    setBusyAction(`${action}:${slot}`);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/database-usage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({ action, slot }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.detail || "Action failed.");
        return;
      }
      const p = json?.probe;
      if (p?.ok) {
        setNotice(`${slot} connected cleanly (${p.latencyMs}ms).`);
      } else {
        setError(`${slot} status: ${p?.status || "ERROR"} — ${p?.error || "Connection unavailable."}`);
      }
      await loadData(true, true);
    } catch (e: any) {
      setError(e?.message || "Action failed.");
    } finally {
      setBusyAction("");
    }
  };

  if (forbidden) {
    return (
      <div className="max-w-xl mx-auto mt-16 p-6 rounded-2xl border border-rose-500/30 bg-rose-500/10 text-center space-y-2">
        <ShieldCheck className="h-8 w-8 text-rose-400 mx-auto" />
        <h1 className="text-lg font-extrabold text-white">Master Owner Access Required</h1>
        <p className="text-xs text-slate-300">
          Database quota governance and multi-project routing controls are restricted strictly to the authenticated Master Owner.
        </p>
      </div>
    );
  }

  const gov = data?.governor;
  const nq = data?.neon_quota;
  const proj = nq?.project;
  const util = nq?.utilization;
  const fp = data?.footprint;
  const slots: any[] = data?.project_slots || [];
  const rt = data?.runtime_telemetry;
  const comp = data?.compliance;

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Link href="/app/admin" className="text-xs font-semibold text-slate-400 hover:text-white inline-flex items-center gap-1">
              <ArrowLeft className="h-3 w-3" />
              <span>Admin Center</span>
            </Link>
            <span className="text-slate-600">/</span>
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
              Multi-Project DB Governor
            </span>
          </div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <Database className="h-6 w-6 text-emerald-400" />
            <span>Database Usage &amp; Quota Management</span>
          </h1>
          <p className="text-xs text-slate-400 max-w-3xl">
            Live Neon usage monitoring, HTTP 402 circuit breaker protection, egress optimization telemetry, and compliant single-org project isolation.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busyAction !== "" || loading}
            onClick={() => void handleSlotAction("reset_and_probe", "PRODUCTION")}
            className="px-3.5 py-2 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Zap className="h-3.5 w-3.5" />
            {busyAction === "reset_and_probe:PRODUCTION" ? "Probing..." : "Reset Breaker & Probe DB"}
          </button>
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void loadData(true, true)}
            className="px-3.5 py-2 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-emerald-400" : ""}`} />
            <span>Refresh Live Metrics</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200 flex items-start gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {/* Governor Status Banner */}
      {loading && !data ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-8 text-center text-xs text-slate-400">
          Loading read-only database usage &amp; Neon quota telemetry...
        </div>
      ) : (
        <>
          <div
            className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
              gov?.state === "PAUSED_QUOTA_EXCEEDED"
                ? "border-rose-500/40 bg-rose-500/10 text-rose-100"
                : gov?.state === "WARNING_HIGH_USAGE"
                ? "border-amber-500/40 bg-amber-500/10 text-amber-100"
                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"
            }`}
          >
            <div className="flex items-start gap-3">
              {gov?.state === "PAUSED_QUOTA_EXCEEDED" ? (
                <PauseCircle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" />
              ) : gov?.state === "WARNING_HIGH_USAGE" ? (
                <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="text-xs font-extrabold uppercase tracking-wide">
                  Governor State: {gov?.state || "ACTIVE"}
                </div>
                <div className="text-xs text-slate-200 mt-0.5">{gov?.reason}</div>
                {proj?.quotaResetAt && (
                  <div className="text-[11px] text-slate-300 mt-1 font-mono">
                    Monthly Quota Reset: {proj.quotaResetAt}
                    {gov?.retryAfterSeconds > 0 ? ` · Next auto-probe in ~${gov.retryAfterSeconds}s` : ""}
                  </div>
                )}
              </div>
            </div>
            <span className="px-3 py-1 rounded-full text-[11px] font-bold bg-black/30 border border-white/10">
              Non-Critical Jobs: {gov?.allowNonCriticalBackgroundJobs ? "ALLOWED" : "PAUSED SAFELY"}
            </span>
          </div>

          {/* Neon Cloud Quota Cards */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
              <div>
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Activity className="h-4 w-4 text-sky-400" />
                  Neon Cloud Plan Consumption {proj ? `— ${proj.name} (${proj.id})` : ""}
                </h2>
                <p className="text-[11px] text-slate-400">
                  {nq?.available
                    ? `Org: ${nq.orgName || nq.orgId} · Plan: ${String(nq.plan || "free").toUpperCase()} · Cached 5 min (read-only API)`
                    : nq?.error || "Neon API key not configured on server."}
                </p>
              </div>
              {proj?.endpointState && (
                <span className="text-[11px] font-mono px-2.5 py-1 rounded-lg border border-white/10 bg-black/30 text-slate-300">
                  Compute: {proj.endpointState} ({proj.minCu ?? 0.25}–{proj.maxCu ?? 2} CU)
                </span>
              )}
            </div>

            {proj && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  {
                    label: "Public Network Transfer (Egress)",
                    value: `${proj.dataTransferGb} GB / 5 GB`,
                    sub: fmtBytes(proj.dataTransferBytes),
                    pct: util?.networkTransferPct ?? 0,
                    icon: Network,
                  },
                  {
                    label: "Compute Time (CU-hours)",
                    value: `${proj.computeCuHours} / 100 CU-hrs`,
                    sub: `${Math.round(proj.activeTimeSeconds / 3600)}h active wall time`,
                    pct: util?.computeCuHoursPct ?? 0,
                    icon: Server,
                  },
                  {
                    label: "Postgres Storage",
                    value: proj.logicalStorageMb != null ? `${proj.logicalStorageMb} MB / 1,024 MB` : "Unavailable",
                    sub: proj.logicalStorageBytes != null ? fmtBytes(proj.logicalStorageBytes) : "",
                    pct: util?.storagePct ?? 0,
                    icon: HardDrive,
                  },
                  {
                    label: "Projects in Single Org",
                    value: `${nq.projectsCount ?? 1} / ${nq.projectsLimit ?? 100}`,
                    sub: `${proj.branchesCount ?? 1} / 10 branches on prod`,
                    pct: util?.projectsPct ?? 0,
                    icon: Database,
                  },
                ].map((m) => {
                  const Icon = m.icon;
                  return (
                    <div key={m.label} className="rounded-xl border border-white/[0.06] bg-black/30 p-4 space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span className="font-semibold">{m.label}</span>
                        <Icon className="h-3.5 w-3.5 text-slate-400" />
                      </div>
                      <div className="text-lg font-extrabold text-white">{m.value}</div>
                      <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${barColor(m.pct)}`}
                          style={{ width: `${Math.min(100, Math.max(0, m.pct))}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                        <span>{m.sub}</span>
                        <span className={m.pct >= 95 ? "text-rose-400 font-bold" : m.pct >= 80 ? "text-amber-300 font-bold" : "text-emerald-300"}>
                          {m.pct}%
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Multi-Project Compliance Routing Matrix */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-4">
            <div className="border-b border-white/[0.06] pb-3">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                Authorized Project Slots &amp; Workload Isolation
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {comp?.permittedMultiProjectSetup}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {slots.map((s) => (
                <div key={s.slot} className="rounded-xl border border-white/[0.08] bg-black/30 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-white">{s.slot}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                        !s.configured
                          ? "border-slate-600 bg-slate-800 text-slate-300"
                          : s.breakerState === "OPEN"
                          ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                          : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                      }`}
                    >
                      {!s.configured ? "UNCONFIGURED" : s.breakerState === "OPEN" ? "PAUSED (402)" : "CONFIGURED"}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 space-y-0.5">
                    <div>Env: {s.envVarName}</div>
                    <div className="truncate">Host: {s.hostLabel || "—"}</div>
                    {s.isSameHostAsProduction && (
                      <div className="text-amber-300">Warning: Points to same host as PRODUCTION</div>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">{s.complianceNote}</p>
                  <div className="flex flex-wrap gap-1">
                    {(s.allowedWorkloads || []).map((w: string) => (
                      <span key={w} className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-slate-300 border border-white/[0.06]">
                        {w}
                      </span>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={!s.configured || busyAction !== ""}
                    onClick={() => void handleSlotAction("ping_slot", s.slot)}
                    className="w-full py-1.5 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-semibold text-slate-200 cursor-pointer disabled:opacity-40"
                  >
                    {busyAction === `ping_slot:${s.slot}` ? "Testing..." : "Ping Slot (Read-Only)"}
                  </button>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-3 text-[11px] text-amber-100 leading-relaxed">
              <strong>Compliance Policy:</strong> {comp?.prohibitedBehavior} {comp?.dataSafetyGuarantee}
            </div>
          </div>

          {/* Runtime Caller Telemetry + Top Tables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
                <h2 className="text-sm font-bold text-white">In-Process Query &amp; Egress Telemetry</h2>
                <span className="text-[10px] font-mono text-slate-400">Since boot (0 DB writes)</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="p-2.5 rounded-lg bg-black/30 border border-white/[0.06]">
                  <div className="text-[10px] text-slate-400">Queries</div>
                  <div className="text-base font-bold text-white">{rt?.totalQueries ?? 0}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-black/30 border border-white/[0.06]">
                  <div className="text-[10px] text-slate-400">Est. Egress</div>
                  <div className="text-base font-bold text-sky-300">{rt?.totalApproxMb ?? 0} MB</div>
                </div>
                <div className="p-2.5 rounded-lg bg-black/30 border border-white/[0.06]">
                  <div className="text-[10px] text-slate-400">402 Quota Hits</div>
                  <div className="text-base font-bold text-rose-400">{rt?.totalQuotaHits ?? 0}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-black/30 border border-white/[0.06]">
                  <div className="text-[10px] text-slate-400">Blocked by Breaker</div>
                  <div className="text-base font-bold text-amber-300">{rt?.totalBlockedByBreaker ?? 0}</div>
                </div>
              </div>
              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-left text-[11px]">
                  <thead className="text-slate-400 border-b border-white/[0.06]">
                    <tr>
                      <th className="py-2 pr-2">Caller / Table</th>
                      <th className="py-2 px-2">Queries</th>
                      <th className="py-2 px-2">Est. Size</th>
                      <th className="py-2 pl-2">Errors / 402</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04] font-mono">
                    {(rt?.topCallers || []).length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-5 text-center text-slate-500 font-sans">
                          No queries recorded in this server instance yet.
                        </td>
                      </tr>
                    ) : (
                      (rt.topCallers || []).map((c: any) => (
                        <tr key={c.label}>
                          <td className="py-1.5 pr-2 text-slate-200 truncate max-w-[180px]">{c.label}</td>
                          <td className="py-1.5 px-2 text-slate-300">{c.queries}</td>
                          <td className="py-1.5 px-2 text-sky-300">{fmtBytes(c.approxBytes)}</td>
                          <td className="py-1.5 pl-2 text-rose-300">{c.errors} / {c.quotaHits}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#0c1017] p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
                <h2 className="text-sm font-bold text-white">Top Storage-Consuming Tables</h2>
                <span className="text-[10px] font-mono text-slate-400">
                  {fp?.available ? `${fp.databasePretty} total · ${fp.activeConnections} conn` : "Unavailable"}
                </span>
              </div>
              {!fp?.available ? (
                <div className="rounded-xl border border-slate-700 bg-black/30 p-5 text-xs text-slate-300">
                  {fp?.error || "Database table statistics are temporarily unavailable while quota circuit breaker is open."}
                </div>
              ) : (
                <div className="overflow-x-auto max-h-72">
                  <table className="w-full text-left text-[11px]">
                    <thead className="text-slate-400 border-b border-white/[0.06]">
                      <tr>
                        <th className="py-2 pr-2">Table</th>
                        <th className="py-2 px-2">Size</th>
                        <th className="py-2 px-2">Est. Rows</th>
                        <th className="py-2 pl-2">Seq / Idx Scan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04] font-mono">
                      {(fp.topTables || []).map((t: any) => (
                        <tr key={t.tableName}>
                          <td className="py-1.5 pr-2 text-slate-200">{t.tableName}</td>
                          <td className="py-1.5 px-2 text-emerald-300">{t.totalPretty}</td>
                          <td className="py-1.5 px-2 text-slate-300">{Number(t.estRows || 0).toLocaleString()}</td>
                          <td className="py-1.5 pl-2 text-slate-400">{t.seqScan} / {t.idxScan}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
