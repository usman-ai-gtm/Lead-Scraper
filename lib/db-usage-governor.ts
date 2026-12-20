/**
 * USMAN AI GTM — Centralized Multi-Project Database Usage Governor & Workload Router
 *
 * Compliance & Safety Guarantees:
 * - Keeps 100% of production data (customers, workspaces, leads, CRM, campaigns, auth, Maps history)
 *   in the primary production DATABASE_URL project. Never moves or deletes production data.
 * - Never rotates free Gmail accounts or pools multiple free accounts to evade Neon limits.
 * - Supports legitimately separate projects within ONE authorized Neon organization (up to 100 projects
 *   on Free tier, each with independent compute/storage/egress quotas) OR local PostgreSQL for
 *   independent DEV_TEST and RESEARCH_SANDBOX workloads only.
 * - Trips a bounded HTTP 402 quota circuit breaker immediately on quota-exceeded responses so
 *   serverless routes and workers stop hammering a suspended database and automatically probe/resume
 *   after cooldown.
 * - Keeps runtime telemetry strictly in memory (never writes telemetry back to the constrained DB).
 * - Never exposes connection strings, credentials, or NEON_API_KEY values.
 */

import { neon } from "@neondatabase/serverless";

export type DbProjectSlot = "PRODUCTION" | "DEV_TEST" | "RESEARCH_SANDBOX";

export type DbWorkloadClass =
  | "PRODUCTION_CORE"
  | "AUTH_SESSION"
  | "BACKGROUND_NOTIFICATIONS"
  | "LOCAL_AGENT_POLL"
  | "DEV_TEST"
  | "RESEARCH_SANDBOX";

export type GovernorState = "ACTIVE" | "WARNING_HIGH_USAGE" | "PAUSED_QUOTA_EXCEEDED";

export const NEON_FREE_PLAN_LIMITS = {
  projectsPerAccount: 100,
  branchesPerProject: 10,
  computeHoursPerProject: 100, // CU-hours / month
  storageBytesPerProject: 1024 * 1024 * 1024, // 1 GiB / project
  accountStorageBytesTotal: 20 * 1024 * 1024 * 1024, // 20 GiB account-wide cap
  networkTransferBytesPerProject: 5 * 1024 * 1024 * 1024, // 5 GiB / project / month
  warningRatio: 0.8,
  pauseNonCriticalRatio: 0.95,
} as const;

export const QUOTA_BREAKER_COOLDOWN_MS = 120_000; // 2 minutes between recovery probes
const NEON_METRICS_CACHE_MS = 5 * 60_000; // 5 minutes cache on read-only Neon API & pg_stat queries
const MAX_TOP_CALLERS = 25;

export class DbQuotaExceededError extends Error {
  readonly code = "DB_QUOTA_EXCEEDED";
  readonly status = 503;
  readonly retryAfterSeconds: number;
  readonly projectSlot: DbProjectSlot;

  constructor(message: string, projectSlot: DbProjectSlot = "PRODUCTION", retryAfterSeconds = 120) {
    super(message);
    this.name = "DbQuotaExceededError";
    this.projectSlot = projectSlot;
    this.retryAfterSeconds = Math.max(15, Math.floor(retryAfterSeconds));
  }
}

interface BreakerEntry {
  openUntilMs: number;
  lastError: string | null;
  lastTrippedAt: string | null;
  tripCount: number;
  lastSuccessAt: string | null;
}

interface CallerStats {
  label: string;
  queries: number;
  errors: number;
  quotaHits: number;
  approxBytes: number;
  lastSeenAt: string;
}

export interface NeonProjectQuotaSnapshot {
  configured: boolean;
  available: boolean;
  fetchedAt: string;
  error?: string | null;
  orgId?: string | null;
  orgName?: string | null;
  plan?: string | null;
  projectsCount?: number;
  projectsLimit?: number;
  project?: {
    id: string;
    name: string;
    regionId: string;
    pgVersion: number;
    activeTimeSeconds: number;
    computeTimeSeconds: number;
    computeCuHours: number;
    dataTransferBytes: number;
    dataTransferGb: number;
    logicalStorageBytes: number | null;
    logicalStorageMb: number | null;
    branchesCount: number | null;
    endpointState: string | null;
    suspendTimeoutSeconds: number | null;
    minCu: number | null;
    maxCu: number | null;
    computeLastActiveAt: string | null;
    consumptionPeriodStart: string | null;
    consumptionPeriodEnd: string | null;
    quotaResetAt: string | null;
  } | null;
  utilization?: {
    networkTransferPct: number;
    computeCuHoursPct: number;
    storagePct: number;
    projectsPct: number;
    branchesPct: number;
    highestConstraint: "EGRESS" | "COMPUTE" | "STORAGE" | "PROJECTS" | "NONE";
  } | null;
}

export interface DbFootprintTableStat {
  tableName: string;
  estRows: number;
  totalBytes: number;
  totalPretty: string;
  seqScan: number;
  idxScan: number;
  deadTuples: number;
}

export interface ProjectSlotSummary {
  slot: DbProjectSlot;
  envVarName: string;
  configured: boolean;
  hostLabel: string | null;
  isLocalPostgres: boolean;
  isSameHostAsProduction: boolean;
  allowedWorkloads: DbWorkloadClass[];
  breakerState: "CLOSED" | "OPEN";
  breakerRetryAfterSeconds: number;
  lastError: string | null;
  complianceNote: string;
}

interface GovernorRuntimeState {
  bootedAt: string;
  breakers: Record<DbProjectSlot, BreakerEntry>;
  totalQueries: number;
  totalErrors: number;
  totalQuotaHits: number;
  totalBlockedByBreaker: number;
  totalApproxBytes: number;
  callers: Map<string, CallerStats>;
  neonCache: { expiresAt: number; data: NeonProjectQuotaSnapshot } | null;
  footprintCache: {
    expiresAt: number;
    data: {
      available: boolean;
      fetchedAt: string;
      databaseBytes: number;
      databasePretty: string;
      activeConnections: number;
      topTables: DbFootprintTableStat[];
      error?: string | null;
    };
  } | null;
  sqlClients: Map<string, any>;
}

const g = globalThis as unknown as { __usmanDbGovernor?: GovernorRuntimeState };

function getState(): GovernorRuntimeState {
  if (!g.__usmanDbGovernor) {
    g.__usmanDbGovernor = {
      bootedAt: new Date().toISOString(),
      breakers: {
        PRODUCTION: { openUntilMs: 0, lastError: null, lastTrippedAt: null, tripCount: 0, lastSuccessAt: null },
        DEV_TEST: { openUntilMs: 0, lastError: null, lastTrippedAt: null, tripCount: 0, lastSuccessAt: null },
        RESEARCH_SANDBOX: { openUntilMs: 0, lastError: null, lastTrippedAt: null, tripCount: 0, lastSuccessAt: null },
      },
      totalQueries: 0,
      totalErrors: 0,
      totalQuotaHits: 0,
      totalBlockedByBreaker: 0,
      totalApproxBytes: 0,
      callers: new Map(),
      neonCache: null,
      footprintCache: null,
      sqlClients: new Map(),
    };
  }
  return g.__usmanDbGovernor;
}

export function sanitizePostgresUrl(rawUrl: string): string {
  return rawUrl.replace("&channel_binding=require", "").replace("channel_binding=require&", "").trim();
}

function safeHostFromUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl.trim());
    return u.hostname || null;
  } catch {
    return null;
  }
}

function readLocalOptionalFile(pathStr: string): string | null {
  if (process.env.VERCEL || process.env.NEXT_PUBLIC_VERCEL_ENV) return null;
  try {
    // Only used in local Node runtimes where file exists; never bundled for browser
    const fs = require("fs");
    if (fs.existsSync(pathStr)) {
      const val = String(fs.readFileSync(pathStr, "utf8") || "").trim();
      return val || null;
    }
  } catch {}
  return null;
}

export function getSlotRawConnectionString(slot: DbProjectSlot): string | null {
  if (slot === "PRODUCTION") {
    let dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
    if (!dbUrl || !dbUrl.includes("postgres")) {
      dbUrl = readLocalOptionalFile("C:/Users/Dell/.config/neon/db_url.txt") || "";
    }
    return dbUrl && dbUrl.includes("postgres") ? sanitizePostgresUrl(dbUrl) : null;
  }
  if (slot === "DEV_TEST") {
    const devUrl = (process.env.DEV_TEST_DATABASE_URL || "").trim();
    return devUrl && devUrl.includes("postgres") ? sanitizePostgresUrl(devUrl) : null;
  }
  const researchUrl = (process.env.RESEARCH_SANDBOX_DATABASE_URL || "").trim();
  return researchUrl && researchUrl.includes("postgres") ? sanitizePostgresUrl(researchUrl) : null;
}

/**
 * Pure compliance guard: maps workload classes to explicitly authorized project slots.
 * Production customer records ALWAYS stay in PRODUCTION.
 * Account-rotation pools across multiple free Gmail accounts are deliberately NOT supported.
 */
export function resolveSlotForWorkload(workload: DbWorkloadClass): {
  slot: DbProjectSlot;
  configured: boolean;
  fallbackUsed: boolean;
  reason: string;
} {
  if (workload === "DEV_TEST") {
    if (getSlotRawConnectionString("DEV_TEST")) {
      return {
        slot: "DEV_TEST",
        configured: true,
        fallbackUsed: false,
        reason: "Routed to dedicated DEV_TEST_DATABASE_URL (isolated from production customer data).",
      };
    }
    return {
      slot: "DEV_TEST",
      configured: false,
      fallbackUsed: false,
      reason: "DEV_TEST_DATABASE_URL not configured. Refusing to send test traffic onto production automatically.",
    };
  }

  if (workload === "RESEARCH_SANDBOX") {
    if (getSlotRawConnectionString("RESEARCH_SANDBOX")) {
      return {
        slot: "RESEARCH_SANDBOX",
        configured: true,
        fallbackUsed: false,
        reason: "Routed to dedicated RESEARCH_SANDBOX_DATABASE_URL for non-customer research workloads.",
      };
    }
    return {
      slot: "RESEARCH_SANDBOX",
      configured: false,
      fallbackUsed: false,
      reason: "RESEARCH_SANDBOX_DATABASE_URL not configured. Configure a separate project in the same Neon org or local Postgres.",
    };
  }

  const prodOk = Boolean(getSlotRawConnectionString("PRODUCTION"));
  return {
    slot: "PRODUCTION",
    configured: prodOk,
    fallbackUsed: false,
    reason: prodOk
      ? "Production data pinned strictly to primary DATABASE_URL project."
      : "Primary DATABASE_URL is not configured.",
  };
}

/**
 * Detects Neon / Postgres HTTP 402 quota-exceeded errors.
 * These MUST NOT be retried in tight loops.
 */
export function isQuotaExceededError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DbQuotaExceededError) return true;
  const anyErr = err as any;
  const msg = String(anyErr?.message || err || "").toLowerCase();
  const status = Number(anyErr?.status || anyErr?.statusCode || anyErr?.sourceError?.status || 0);
  if (status === 402) return true;
  if (msg.includes("http status 402")) return true;
  if (msg.includes("exceeded the quota")) return true;
  if (msg.includes("quota exceeded")) return true;
  if (msg.includes("compute time quota")) return true;
  if (msg.includes("data transfer quota")) return true;
  if (msg.includes("storage quota") || msg.includes("project size limit")) return true;
  if (msg.includes("upgrade your plan to increase limits")) return true;
  return false;
}

export function isBreakerOpen(slot: DbProjectSlot = "PRODUCTION"): {
  open: boolean;
  retryAfterSeconds: number;
  lastError: string | null;
} {
  const b = getState().breakers[slot];
  const now = Date.now();
  if (b.openUntilMs > now) {
    return {
      open: true,
      retryAfterSeconds: Math.max(1, Math.ceil((b.openUntilMs - now) / 1000)),
      lastError: b.lastError,
    };
  }
  return { open: false, retryAfterSeconds: 0, lastError: b.lastError };
}

export function recordQuotaExceeded(slot: DbProjectSlot, err: unknown): DbQuotaExceededError {
  const st = getState();
  const b = st.breakers[slot];
  const rawMsg = String((err as any)?.message || err || "Database quota exceeded.").slice(0, 320);
  b.tripCount += 1;
  b.lastTrippedAt = new Date().toISOString();
  b.lastError = rawMsg;
  // Exponentially widen probe interval on repeated 402s: 2m -> 4m -> 5m max
  const multiplier = Math.min(2.5, Math.pow(1.5, Math.max(0, b.tripCount - 1)));
  const cooldownMs = Math.min(300_000, Math.round(QUOTA_BREAKER_COOLDOWN_MS * multiplier));
  b.openUntilMs = Date.now() + cooldownMs;
  st.totalQuotaHits += 1;
  const retrySec = Math.ceil(cooldownMs / 1000);
  return new DbQuotaExceededError(
    `Database project (${slot}) reached provider quota and is paused cleanly to avoid endless retries. Next automatic probe in ${retrySec}s.`,
    slot,
    retrySec
  );
}

export function recordBlockedByBreaker(slot: DbProjectSlot): DbQuotaExceededError {
  const st = getState();
  st.totalBlockedByBreaker += 1;
  const info = isBreakerOpen(slot);
  return new DbQuotaExceededError(
    `Database project (${slot}) is temporarily paused after quota limit (HTTP 402). Retry after ${info.retryAfterSeconds}s.`,
    slot,
    info.retryAfterSeconds || 120
  );
}

export function recordDbSuccess(slot: DbProjectSlot, callerLabel: string, approxBytes = 0): void {
  const st = getState();
  const b = st.breakers[slot];
  b.openUntilMs = 0;
  b.tripCount = 0;
  b.lastSuccessAt = new Date().toISOString();
  st.totalQueries += 1;
  st.totalApproxBytes += Math.max(0, Math.floor(approxBytes));

  const key = callerLabel.slice(0, 80) || "db";
  let cs = st.callers.get(key);
  if (!cs) {
    if (st.callers.size >= MAX_TOP_CALLERS) {
      const oldest = st.callers.keys().next().value;
      if (oldest) st.callers.delete(oldest);
    }
    cs = { label: key, queries: 0, errors: 0, quotaHits: 0, approxBytes: 0, lastSeenAt: "" };
    st.callers.set(key, cs);
  }
  cs.queries += 1;
  cs.approxBytes += Math.max(0, Math.floor(approxBytes));
  cs.lastSeenAt = b.lastSuccessAt;
}

export function recordDbError(slot: DbProjectSlot, callerLabel: string, isQuota: boolean): void {
  const st = getState();
  st.totalErrors += 1;
  const key = callerLabel.slice(0, 80) || "db";
  let cs = st.callers.get(key);
  if (!cs) {
    if (st.callers.size >= MAX_TOP_CALLERS) {
      const oldest = st.callers.keys().next().value;
      if (oldest) st.callers.delete(oldest);
    }
    cs = { label: key, queries: 0, errors: 0, quotaHits: 0, approxBytes: 0, lastSeenAt: "" };
    st.callers.set(key, cs);
  }
  cs.errors += 1;
  if (isQuota) cs.quotaHits += 1;
  cs.lastSeenAt = new Date().toISOString();
}

export function resetCircuitBreaker(slot: DbProjectSlot = "PRODUCTION"): void {
  const b = getState().breakers[slot];
  b.openUntilMs = 0;
  b.tripCount = 0;
}

export function estimatePayloadBytes(result: unknown): number {
  if (!result) return 0;
  try {
    if (Array.isArray(result)) {
      if (result.length === 0) return 2;
      // Sample first 5 rows and extrapolate safely for large lists to stay O(1)
      const sampleCount = Math.min(5, result.length);
      let sampleBytes = 0;
      for (let i = 0; i < sampleCount; i++) {
        sampleBytes += JSON.stringify(result[i]).length;
      }
      return Math.round((sampleBytes / sampleCount) * result.length);
    }
    return JSON.stringify(result).length;
  } catch {
    return 0;
  }
}

export function getCachedRawNeonClient(sanitizedUrl: string): any {
  const st = getState();
  const existing = st.sqlClients.get(sanitizedUrl);
  if (existing) return existing;
  const client = neon(sanitizedUrl, {
    fetchOptions: { cache: "no-store" },
  });
  st.sqlClients.set(sanitizedUrl, client);
  return client;
}

export function getProjectSlotsSummary(): ProjectSlotSummary[] {
  const st = getState();
  const prodUrl = getSlotRawConnectionString("PRODUCTION");
  const prodHost = safeHostFromUrl(prodUrl);

  const slots: Array<{
    slot: DbProjectSlot;
    envVarName: string;
    allowedWorkloads: DbWorkloadClass[];
    note: string;
  }> = [
    {
      slot: "PRODUCTION",
      envVarName: "DATABASE_URL",
      allowedWorkloads: ["PRODUCTION_CORE", "AUTH_SESSION", "BACKGROUND_NOTIFICATIONS", "LOCAL_AGENT_POLL"],
      note: "Authoritative store for all customers, workspaces, leads, CRM, campaigns, auth & Maps history.",
    },
    {
      slot: "DEV_TEST",
      envVarName: "DEV_TEST_DATABASE_URL",
      allowedWorkloads: ["DEV_TEST"],
      note: "Optional separate project in the SAME Neon org (up to 100 projects) or local Postgres for dev/QA.",
    },
    {
      slot: "RESEARCH_SANDBOX",
      envVarName: "RESEARCH_SANDBOX_DATABASE_URL",
      allowedWorkloads: ["RESEARCH_SANDBOX"],
      note: "Optional separate project in the SAME Neon org or local Postgres for non-customer experiments.",
    },
  ];

  return slots.map((def) => {
    const raw = getSlotRawConnectionString(def.slot);
    const host = safeHostFromUrl(raw);
    const b = st.breakers[def.slot];
    const brInfo = isBreakerOpen(def.slot);
    return {
      slot: def.slot,
      envVarName: def.envVarName,
      configured: Boolean(raw),
      hostLabel: host,
      isLocalPostgres: Boolean(host && (host === "localhost" || host === "127.0.0.1")),
      isSameHostAsProduction: def.slot !== "PRODUCTION" && Boolean(host && prodHost && host === prodHost),
      allowedWorkloads: def.allowedWorkloads,
      breakerState: brInfo.open ? "OPEN" : "CLOSED",
      breakerRetryAfterSeconds: brInfo.retryAfterSeconds,
      lastError: b.lastError,
      complianceNote: def.note,
    };
  });
}

function getOptionalNeonApiKey(): string | null {
  const envKey = (process.env.NEON_API_KEY || "").trim();
  if (envKey) return envKey;
  return readLocalOptionalFile("C:/Users/Dell/.config/neon/api_key.txt");
}

/**
 * Fetches live Neon API v2 consumption & quota metadata (read-only, cached 5 minutes).
 * Uses ONLY server-side NEON_API_KEY — never exposes the key to browsers or logs.
 */
export async function fetchNeonQuotaSnapshot(opts?: { bypassCache?: boolean }): Promise<NeonProjectQuotaSnapshot> {
  const st = getState();
  const now = Date.now();
  if (!opts?.bypassCache && st.neonCache && st.neonCache.expiresAt > now) {
    return st.neonCache.data;
  }

  const apiKey = getOptionalNeonApiKey();
  if (!apiKey) {
    return {
      configured: false,
      available: false,
      fetchedAt: new Date().toISOString(),
      error: "NEON_API_KEY is not configured on this server runtime. Add NEON_API_KEY (read-only) in server env vars for live Neon cloud quota telemetry.",
    };
  }

  const headers = { Authorization: `Bearer ${apiKey}` };
  try {
    const orgsRes = await fetch("https://console.neon.tech/api/v2/users/me/organizations", {
      headers,
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!orgsRes.ok) {
      throw new Error(`Neon API orgs returned HTTP ${orgsRes.status}`);
    }
    const orgsJson = await orgsRes.json();
    const orgList: any[] = Array.isArray(orgsJson?.organizations) ? orgsJson.organizations : [];
    const targetOrgId = (process.env.NEON_ORG_ID || "").trim() || orgList[0]?.id || null;
    const orgMeta = orgList.find((o) => o.id === targetOrgId) || orgList[0] || null;

    const projListUrl = targetOrgId
      ? `https://console.neon.tech/api/v2/projects?org_id=${encodeURIComponent(targetOrgId)}`
      : "https://console.neon.tech/api/v2/projects";
    const listRes = await fetch(projListUrl, {
      headers,
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!listRes.ok) {
      throw new Error(`Neon API projects list returned HTTP ${listRes.status}`);
    }
    const listJson = await listRes.json();
    const projects: any[] = Array.isArray(listJson?.projects) ? listJson.projects : [];

    const envProjId = (process.env.NEON_PROJECT_ID || "").trim();
    const prodHost = safeHostFromUrl(getSlotRawConnectionString("PRODUCTION")) || "";
    const matchedProj =
      projects.find((p) => envProjId && p.id === envProjId) ||
      projects.find((p) => p.name === "usman-ai-gtm") ||
      projects.find((p) => prodHost && prodHost.includes(String(p.id || ""))) ||
      projects[0] ||
      null;

    if (!matchedProj) {
      const emptySnap: NeonProjectQuotaSnapshot = {
        configured: true,
        available: true,
        fetchedAt: new Date().toISOString(),
        orgId: orgMeta?.id || targetOrgId,
        orgName: orgMeta?.name || null,
        plan: orgMeta?.plan || null,
        projectsCount: projects.length,
        projectsLimit: NEON_FREE_PLAN_LIMITS.projectsPerAccount,
        project: null,
        utilization: null,
      };
      st.neonCache = { expiresAt: now + NEON_METRICS_CACHE_MS, data: emptySnap };
      return emptySnap;
    }

    const pid = String(matchedProj.id);
    const [detailRes, epRes, brRes] = await Promise.all([
      fetch(`https://console.neon.tech/api/v2/projects/${encodeURIComponent(pid)}`, {
        headers,
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      }),
      fetch(`https://console.neon.tech/api/v2/projects/${encodeURIComponent(pid)}/endpoints`, {
        headers,
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      }).catch(() => null),
      fetch(`https://console.neon.tech/api/v2/projects/${encodeURIComponent(pid)}/branches`, {
        headers,
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      }).catch(() => null),
    ]);

    const detailJson = detailRes.ok ? await detailRes.json() : { project: matchedProj };
    const p = detailJson?.project || matchedProj;
    const epJson = epRes && epRes.ok ? await epRes.json().catch(() => null) : null;
    const brJson = brRes && brRes.ok ? await brRes.json().catch(() => null) : null;
    const primaryEp = Array.isArray(epJson?.endpoints) ? epJson.endpoints[0] : null;
    const branches: any[] = Array.isArray(brJson?.branches) ? brJson.branches : [];
    const defaultBr = branches.find((b) => b.default) || branches[0] || null;

    const dataTransferBytes = Number(p.data_transfer_bytes || 0);
    const computeTimeSeconds = Number(p.compute_time_seconds || 0);
    const activeTimeSeconds = Number(p.active_time_seconds || 0);
    const logicalBytes = defaultBr?.logical_size != null ? Number(defaultBr.logical_size) : null;
    const computeCuHours = Number((computeTimeSeconds / 3600).toFixed(2));
    const dataTransferGb = Number((dataTransferBytes / (1024 * 1024 * 1024)).toFixed(2));
    const logicalMb = logicalBytes != null ? Number((logicalBytes / (1024 * 1024)).toFixed(1)) : null;

    const isFreePlan = String(orgMeta?.plan || "free").toLowerCase() === "free";
    let utilization: NeonProjectQuotaSnapshot["utilization"] = null;
    if (isFreePlan) {
      const egressPct = Number(((dataTransferBytes / NEON_FREE_PLAN_LIMITS.networkTransferBytesPerProject) * 100).toFixed(1));
      const computePct = Number(((computeCuHours / NEON_FREE_PLAN_LIMITS.computeHoursPerProject) * 100).toFixed(1));
      const storagePct = logicalBytes != null
        ? Number(((logicalBytes / NEON_FREE_PLAN_LIMITS.storageBytesPerProject) * 100).toFixed(1))
        : 0;
      const projectsPct = Number(((projects.length / NEON_FREE_PLAN_LIMITS.projectsPerAccount) * 100).toFixed(1));
      const branchesPct = branches.length
        ? Number(((branches.length / NEON_FREE_PLAN_LIMITS.branchesPerProject) * 100).toFixed(1))
        : 0;

      const ranked: Array<{ k: "EGRESS" | "COMPUTE" | "STORAGE" | "PROJECTS"; pct: number }> = [
        { k: "EGRESS", pct: egressPct },
        { k: "COMPUTE", pct: computePct },
        { k: "STORAGE", pct: storagePct },
        { k: "PROJECTS", pct: projectsPct },
      ];
      ranked.sort((a, b) => b.pct - a.pct);

      utilization = {
        networkTransferPct: egressPct,
        computeCuHoursPct: computePct,
        storagePct,
        projectsPct,
        branchesPct,
        highestConstraint: ranked[0].pct >= 50 ? ranked[0].k : "NONE",
      };
    }

    const snap: NeonProjectQuotaSnapshot = {
      configured: true,
      available: true,
      fetchedAt: new Date().toISOString(),
      orgId: orgMeta?.id || targetOrgId,
      orgName: orgMeta?.name || null,
      plan: orgMeta?.plan || null,
      projectsCount: projects.length,
      projectsLimit: NEON_FREE_PLAN_LIMITS.projectsPerAccount,
      project: {
        id: pid,
        name: String(p.name || pid),
        regionId: String(p.region_id || ""),
        pgVersion: Number(p.pg_version || 0),
        activeTimeSeconds,
        computeTimeSeconds,
        computeCuHours,
        dataTransferBytes,
        dataTransferGb,
        logicalStorageBytes: logicalBytes,
        logicalStorageMb: logicalMb,
        branchesCount: branches.length || null,
        endpointState: primaryEp?.current_state || null,
        suspendTimeoutSeconds: primaryEp?.suspend_timeout_seconds ?? null,
        minCu: primaryEp?.autoscaling_limit_min_cu ?? null,
        maxCu: primaryEp?.autoscaling_limit_max_cu ?? null,
        computeLastActiveAt: p.compute_last_active_at || null,
        consumptionPeriodStart: p.consumption_period_start || null,
        consumptionPeriodEnd: p.consumption_period_end || null,
        quotaResetAt: p.quota_reset_at || p.consumption_period_end || null,
      },
      utilization,
    };

    st.neonCache = { expiresAt: now + NEON_METRICS_CACHE_MS, data: snap };
    return snap;
  } catch (err: any) {
    const failSnap: NeonProjectQuotaSnapshot = {
      configured: true,
      available: false,
      fetchedAt: new Date().toISOString(),
      error: String(err?.message || "Neon API call failed").slice(0, 240),
    };
    st.neonCache = { expiresAt: now + 60_000, data: failSnap };
    return failSnap;
  }
}

export async function fetchDbFootprintReadOnly(
  sql: any,
  opts?: { bypassCache?: boolean }
): Promise<{
  available: boolean;
  fetchedAt: string;
  databaseBytes: number;
  databasePretty: string;
  activeConnections: number;
  topTables: DbFootprintTableStat[];
  error?: string | null;
}> {
  const st = getState();
  const now = Date.now();
  if (!opts?.bypassCache && st.footprintCache && st.footprintCache.expiresAt > now) {
    return st.footprintCache.data;
  }
  const br = isBreakerOpen("PRODUCTION");
  if (br.open) {
    return {
      available: false,
      fetchedAt: new Date().toISOString(),
      databaseBytes: 0,
      databasePretty: "0 bytes",
      activeConnections: 0,
      topTables: [],
      error: `Paused safely due to HTTP 402 quota circuit breaker (next probe in ${br.retryAfterSeconds}s).`,
    };
  }
  if (!sql) {
    return {
      available: false,
      fetchedAt: new Date().toISOString(),
      databaseBytes: 0,
      databasePretty: "0 bytes",
      activeConnections: 0,
      topTables: [],
      error: "Database not configured.",
    };
  }

  try {
    const [dbInfo, tables, conns] = await Promise.all([
      sql.query(
        "SELECT pg_database_size(current_database())::bigint AS db_bytes, pg_size_pretty(pg_database_size(current_database())) AS db_pretty"
      ),
      sql.query(
        `SELECT relname AS table_name,
                n_live_tup::bigint AS est_rows,
                pg_total_relation_size(relid)::bigint AS total_bytes,
                pg_size_pretty(pg_total_relation_size(relid)) AS total_pretty,
                seq_scan::bigint,
                idx_scan::bigint,
                n_dead_tup::bigint AS dead_tup
         FROM pg_stat_user_tables
         ORDER BY pg_total_relation_size(relid) DESC
         LIMIT 20`
      ),
      sql.query("SELECT count(*)::int AS cnt FROM pg_stat_activity WHERE datname = current_database()"),
    ]);

    const data = {
      available: true,
      fetchedAt: new Date().toISOString(),
      databaseBytes: Number(dbInfo?.[0]?.db_bytes || 0),
      databasePretty: String(dbInfo?.[0]?.db_pretty || "0 bytes"),
      activeConnections: Number(conns?.[0]?.cnt || 0),
      topTables: (tables || []).map((t: any) => ({
        tableName: String(t.table_name),
        estRows: Number(t.est_rows || 0),
        totalBytes: Number(t.total_bytes || 0),
        totalPretty: String(t.total_pretty || "0 bytes"),
        seqScan: Number(t.seq_scan || 0),
        idxScan: Number(t.idx_scan || 0),
        deadTuples: Number(t.dead_tup || 0),
      })),
      error: null,
    };
    st.footprintCache = { expiresAt: now + NEON_METRICS_CACHE_MS, data };
    return data;
  } catch (err: any) {
    return {
      available: false,
      fetchedAt: new Date().toISOString(),
      databaseBytes: 0,
      databasePretty: "0 bytes",
      activeConnections: 0,
      topTables: [],
      error: String(err?.message || "Database footprint query failed").slice(0, 240),
    };
  }
}

export function getGovernorState(neonSnap?: NeonProjectQuotaSnapshot | null): {
  state: GovernorState;
  allowNonCriticalBackgroundJobs: boolean;
  reason: string;
  retryAfterSeconds: number;
} {
  const br = isBreakerOpen("PRODUCTION");
  if (br.open) {
    return {
      state: "PAUSED_QUOTA_EXCEEDED",
      allowNonCriticalBackgroundJobs: false,
      reason: br.lastError || "Production database reached Neon quota (HTTP 402). Background jobs paused cleanly.",
      retryAfterSeconds: br.retryAfterSeconds,
    };
  }

  const u = neonSnap?.utilization;
  if (u) {
    const peak = Math.max(u.networkTransferPct, u.computeCuHoursPct, u.storagePct);
    if (peak >= NEON_FREE_PLAN_LIMITS.pauseNonCriticalRatio * 100) {
      return {
        state: "PAUSED_QUOTA_EXCEEDED",
        allowNonCriticalBackgroundJobs: false,
        reason: `Free plan ${u.highestConstraint} at ${peak}% (>= 95% soft guard). Non-critical background jobs paused to protect production auth & CRM.`,
        retryAfterSeconds: 300,
      };
    }
    if (peak >= NEON_FREE_PLAN_LIMITS.warningRatio * 100) {
      return {
        state: "WARNING_HIGH_USAGE",
        allowNonCriticalBackgroundJobs: true,
        reason: `Free plan ${u.highestConstraint} at ${peak}% (>= 80% warning threshold). Reduce polling/exports or prepare Launch upgrade.`,
        retryAfterSeconds: 0,
      };
    }
  }

  return {
    state: "ACTIVE",
    allowNonCriticalBackgroundJobs: true,
    reason: "Within permitted resource thresholds.",
    retryAfterSeconds: 0,
  };
}

export function getRuntimeTelemetrySnapshot() {
  const st = getState();
  const topCallers = Array.from(st.callers.values()).sort(
    (a, b) => b.approxBytes - a.approxBytes || b.queries - a.queries
  );
  return {
    bootedAt: st.bootedAt,
    totalQueries: st.totalQueries,
    totalErrors: st.totalErrors,
    totalQuotaHits: st.totalQuotaHits,
    totalBlockedByBreaker: st.totalBlockedByBreaker,
    totalApproxBytes: st.totalApproxBytes,
    totalApproxMb: Number((st.totalApproxBytes / (1024 * 1024)).toFixed(2)),
    topCallers,
  };
}

export async function pingProjectSlotReadOnly(slot: DbProjectSlot): Promise<{
  slot: DbProjectSlot;
  configured: boolean;
  ok: boolean;
  latencyMs: number;
  status: "CONNECTED" | "UNCONFIGURED" | "QUOTA_EXCEEDED" | "ERROR";
  error?: string | null;
}> {
  const raw = getSlotRawConnectionString(slot);
  if (!raw) {
    return {
      slot,
      configured: false,
      ok: false,
      latencyMs: 0,
      status: "UNCONFIGURED",
      error: `Set ${slot === "PRODUCTION" ? "DATABASE_URL" : `${slot}_DATABASE_URL`} to connect this authorized project.`,
    };
  }

  const started = Date.now();
  try {
    const sql = getCachedRawNeonClient(raw);
    await sql.query("SELECT 1 AS ok");
    recordDbSuccess(slot, `ping:${slot}`, 16);
    return {
      slot,
      configured: true,
      ok: true,
      latencyMs: Date.now() - started,
      status: "CONNECTED",
      error: null,
    };
  } catch (err: any) {
    const quota = isQuotaExceededError(err);
    if (quota) {
      recordQuotaExceeded(slot, err);
    } else {
      recordDbError(slot, `ping:${slot}`, false);
    }
    return {
      slot,
      configured: true,
      ok: false,
      latencyMs: Date.now() - started,
      status: quota ? "QUOTA_EXCEEDED" : "ERROR",
      error: String(err?.message || "Connection test failed").slice(0, 260),
    };
  }
}

export function getCompliancePolicySummary() {
  return {
    freePlanLimits: {
      projectsPerAccount: NEON_FREE_PLAN_LIMITS.projectsPerAccount,
      branchesPerProject: NEON_FREE_PLAN_LIMITS.branchesPerProject,
      computeHoursPerProject: NEON_FREE_PLAN_LIMITS.computeHoursPerProject,
      storageGbPerProject: 1,
      accountStorageGbTotal: 20,
      networkTransferGbPerProject: 5,
    },
    permittedMultiProjectSetup:
      "Up to 100 separate projects within ONE authorized Neon organization are permitted on the Free plan, each with independent compute, storage (1 GB/project, 20 GB account cap), and egress (5 GB/project).",
    prohibitedBehavior:
      "Creating or rotating multiple free Gmail accounts to evade Neon Free tier limits is prohibited and is deliberately NOT implemented.",
    dataSafetyGuarantee:
      "All existing production customer, workspace, lead, CRM, campaign, auth, and Maps records remain strictly inside the primary production DATABASE_URL project.",
  };
}
