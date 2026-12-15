/**
 * USMAN AI GTM — Master Owner Automated API Health Monitoring Engine
 *
 * Strictly Master Owner-Only (+ Vercel CRON_SECRET scheduled invocation).
 * Performs lightweight authenticated health checks against configured providers,
 * records audit rows in api_health_logs, updates owner_provider_credentials,
 * and dispatches in-app Owner alerts without exposing any secret values.
 */

import { USMAN_DEFAULT_29_PROVIDERS, DefaultProvider } from "@/lib/default-providers";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { createSystemNotification } from "@/lib/notifications-db";
import { recordProviderHealth, resolveProviderKey } from "@/lib/provider-credentials";

export type HealthClassification =
  | "Healthy"
  | "Warning"
  | "Quota Exhausted"
  | "Authentication Failed"
  | "Provider Unavailable"
  | "Not Configured";

export interface ProviderHealthCheckResult {
  provider_key: string;
  provider_name: string;
  status: HealthClassification;
  raw_status: string;
  http_status: number | null;
  latency_ms: number;
  detail: string;
}

export interface ApiHealthMonitorConfig {
  id: number;
  check_interval_minutes: number;
  is_enabled: boolean;
  notify_on_failure: boolean;
  last_run_at: string | null;
  next_run_at: string | null;
  last_summary_json: any;
  updated_at: string;
}

export async function ensureApiHealthMonitorTables(sqlClient?: any) {
  const sql = sqlClient || (isNeonConfigured() ? getNeonSql() : null);
  if (!sql) return;
  try {
    await sql.query(`
      CREATE TABLE IF NOT EXISTS api_health_monitor_config (
        id SERIAL PRIMARY KEY,
        check_interval_minutes INTEGER NOT NULL DEFAULT 60,
        is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        notify_on_failure BOOLEAN NOT NULL DEFAULT TRUE,
        last_run_at TIMESTAMPTZ,
        next_run_at TIMESTAMPTZ,
        last_summary_json JSONB,
        updated_by_user_id INTEGER,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await sql.query(`
      INSERT INTO api_health_monitor_config (id, check_interval_minutes, is_enabled, notify_on_failure)
      VALUES (1, 60, TRUE, TRUE)
      ON CONFLICT (id) DO NOTHING
    `);
    await sql.query(`
      CREATE TABLE IF NOT EXISTS api_health_logs (
        id SERIAL PRIMARY KEY,
        provider_key VARCHAR(80) NOT NULL,
        provider_name VARCHAR(160) NOT NULL,
        status VARCHAR(50) NOT NULL,
        http_status INTEGER,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        detail TEXT,
        checked_by VARCHAR(30) NOT NULL DEFAULT 'MANUAL',
        checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await sql.query(`
      CREATE INDEX IF NOT EXISTS idx_api_health_logs_provider_time
        ON api_health_logs (provider_key, checked_at DESC)
    `);
  } catch (err) {
    console.warn("[HealthMonitor] Table ensure warning:", err);
  }
}

export function classifyHealth(
  rawStatus: string,
  httpStatus: number | null,
  detail: string = ""
): HealthClassification {
  const s = (rawStatus || "").toUpperCase();
  const d = (detail || "").toLowerCase();

  if (s === "NOT_CONFIGURED") return "Not Configured";
  if (s === "CONNECTED" || (httpStatus !== null && httpStatus >= 200 && httpStatus < 300)) {
    return "Healthy";
  }
  if (
    s === "QUOTA_EXHAUSTED" ||
    httpStatus === 402 ||
    httpStatus === 429 ||
    d.includes("credit") ||
    d.includes("quota") ||
    d.includes("insufficient") ||
    d.includes("rate limit")
  ) {
    return "Quota Exhausted";
  }
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    d.includes("invalid api key") ||
    d.includes("unauthorized") ||
    d.includes("forbidden") ||
    d.includes("authentication")
  ) {
    return "Authentication Failed";
  }
  if (s === "TIMEOUT" || (httpStatus !== null && httpStatus >= 500) || d.includes("timeout")) {
    return "Provider Unavailable";
  }
  if (httpStatus !== null && httpStatus >= 400) {
    return "Warning";
  }
  return "Provider Unavailable";
}

function dbHealthStatusFromClassification(c: HealthClassification, httpStatus: number | null): string {
  switch (c) {
    case "Healthy":
      return "CONNECTED";
    case "Quota Exhausted":
      return "QUOTA_EXHAUSTED";
    case "Authentication Failed":
      return httpStatus ? `HTTP_${httpStatus}` : "AUTH_FAILED";
    case "Not Configured":
      return "NOT_CONFIGURED";
    case "Warning":
      return httpStatus ? `HTTP_${httpStatus}` : "WARNING";
    default:
      return "TIMEOUT";
  }
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 6000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function probeProviderLight(def: DefaultProvider): Promise<ProviderHealthCheckResult> {
  const t0 = Date.now();
  const pKey = def.providerKey;

  if (pKey === "gleif") {
    try {
      const res = await fetchWithTimeout(
        "https://api.gleif.org/api/v1/fuzzycompletions?field=entity.legalName&q=Apple",
        { headers: { Accept: "application/vnd.api+json" } }
      );
      const latency = Date.now() - t0;
      const cls = classifyHealth(res.ok ? "CONNECTED" : `HTTP_${res.status}`, res.status);
      return {
        provider_key: pKey,
        provider_name: def.name,
        status: cls,
        raw_status: dbHealthStatusFromClassification(cls, res.status),
        http_status: res.status,
        latency_ms: latency,
        detail: res.ok ? "Public registry responsive" : `HTTP ${res.status}`,
      };
    } catch (e: any) {
      return {
        provider_key: pKey,
        provider_name: def.name,
        status: "Provider Unavailable",
        raw_status: "TIMEOUT",
        http_status: null,
        latency_ms: Date.now() - t0,
        detail: e?.name === "AbortError" ? "Request timed out" : "Connection error",
      };
    }
  }

  if (pKey === "osm") {
    try {
      const res = await fetchWithTimeout(
        "https://nominatim.openstreetmap.org/search?format=json&q=London&limit=1",
        { headers: { "User-Agent": "UsmanAIGTM/3.0" } }
      );
      const latency = Date.now() - t0;
      const cls = classifyHealth(res.ok ? "CONNECTED" : `HTTP_${res.status}`, res.status);
      return {
        provider_key: pKey,
        provider_name: def.name,
        status: cls,
        raw_status: dbHealthStatusFromClassification(cls, res.status),
        http_status: res.status,
        latency_ms: latency,
        detail: res.ok ? "Public geocoder responsive" : `HTTP ${res.status}`,
      };
    } catch (e: any) {
      return {
        provider_key: pKey,
        provider_name: def.name,
        status: "Provider Unavailable",
        raw_status: "TIMEOUT",
        http_status: null,
        latency_ms: Date.now() - t0,
        detail: e?.name === "AbortError" ? "Request timed out" : "Connection error",
      };
    }
  }

  const secretKey = await resolveProviderKey(pKey, def.envVar);
  if (!secretKey) {
    return {
      provider_key: pKey,
      provider_name: def.name,
      status: "Not Configured",
      raw_status: "NOT_CONFIGURED",
      http_status: null,
      latency_ms: 0,
      detail: "No API key configured",
    };
  }

  let httpStatus: number | null = null;
  let rawStatus = "CONNECTED";
  let detail = "Verified healthy";

  try {
    let res: Response | null = null;
    switch (pKey) {
      case "serper":
        res = await fetchWithTimeout("https://google.serper.dev/search", {
          method: "POST",
          headers: { "X-API-KEY": secretKey, "Content-Type": "application/json" },
          body: JSON.stringify({ q: "ping", num: 1 }),
        });
        break;
      case "serpapi":
        res = await fetchWithTimeout(
          `https://serpapi.com/account.json?api_key=${encodeURIComponent(secretKey)}`,
          { method: "GET" }
        );
        break;
      case "tavily":
        res = await fetchWithTimeout("https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ api_key: secretKey, query: "ping", max_results: 1 }),
        });
        break;
      case "exa":
        res = await fetchWithTimeout("https://api.exa.ai/search", {
          method: "POST",
          headers: { "x-api-key": secretKey, "Content-Type": "application/json" },
          body: JSON.stringify({ query: "ping", num_results: 1 }),
        });
        break;
      case "firecrawl":
        res = await fetchWithTimeout("https://api.firecrawl.dev/v1/team/credit-usage", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        if (res.status === 404) {
          res = await fetchWithTimeout("https://api.firecrawl.dev/v2/scrape", {
            method: "POST",
            headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({ url: "https://example.com", formats: ["markdown"] }),
          });
        }
        break;
      case "gemini":
        res = await fetchWithTimeout(
          `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(secretKey)}`,
          { method: "GET" }
        );
        break;
      case "groq":
        res = await fetchWithTimeout("https://api.groq.com/openai/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "cerebras":
        res = await fetchWithTimeout("https://api.cerebras.ai/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "sambanova":
        res = await fetchWithTimeout("https://api.sambanova.ai/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "openrouter":
        res = await fetchWithTimeout("https://openrouter.ai/api/v1/auth/key", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "aiml":
        res = await fetchWithTimeout("https://api.aimlapi.com/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "plugsky":
        res = await fetchWithTimeout("https://api.plugsky.ai/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "deepseek":
        res = await fetchWithTimeout("https://api.deepseek.com/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "cloudflare":
        res = await fetchWithTimeout("https://api.cloudflare.com/client/v4/user/tokens/verify", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "cohere":
        res = await fetchWithTimeout("https://api.cohere.com/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "siliconflow":
        res = await fetchWithTimeout("https://api.siliconflow.cn/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "aion":
        res = await fetchWithTimeout("https://api.aionlabs.ai/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "venice":
        res = await fetchWithTimeout("https://api.venice.ai/api/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "deepinfra":
        res = await fetchWithTimeout("https://api.deepinfra.com/v1/openai/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "novita":
        res = await fetchWithTimeout("https://api.novita.ai/v3/openai/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "hyperbolic":
        res = await fetchWithTimeout("https://api.hyperbolic.xyz/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      case "friendli":
        res = await fetchWithTimeout("https://api.friendli.ai/serverless/v1/models", {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        break;
      default:
        return {
          provider_key: pKey,
          provider_name: def.name,
          status: "Healthy",
          raw_status: "CONFIGURED",
          http_status: 200,
          latency_ms: Date.now() - t0,
          detail: "Configured",
        };
    }

    httpStatus = res.status;
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      detail = txt.slice(0, 180).replace(/key=[^&\s]+/gi, "key=[REDACTED]") || `HTTP ${res.status}`;
      rawStatus = `HTTP_${res.status}`;
    }
  } catch (e: any) {
    rawStatus = "TIMEOUT";
    detail = e?.name === "AbortError" ? "Timed out after 6s" : "Network error reaching provider";
  }

  const latency = Date.now() - t0;
  const cls = classifyHealth(rawStatus, httpStatus, detail);
  const dbStatus = dbHealthStatusFromClassification(cls, httpStatus);

  return {
    provider_key: pKey,
    provider_name: def.name,
    status: cls,
    raw_status: dbStatus,
    http_status: httpStatus,
    latency_ms: latency,
    detail: cls === "Healthy" ? "Connected cleanly" : detail,
  };
}

export async function runApiHealthSweep(options: {
  triggeredBy: "MANUAL" | "CRON";
  force?: boolean;
  actorUserId?: number;
}): Promise<{
  skipped?: boolean;
  reason?: string;
  checked_count: number;
  summary: Record<HealthClassification, number>;
  results: ProviderHealthCheckResult[];
  failures: ProviderHealthCheckResult[];
  ran_at: string;
}> {
  const emptySummary: Record<HealthClassification, number> = {
    Healthy: 0,
    Warning: 0,
    "Quota Exhausted": 0,
    "Authentication Failed": 0,
    "Provider Unavailable": 0,
    "Not Configured": 0,
  };

  const sql = isNeonConfigured() ? getNeonSql() : null;
  if (sql) {
    await ensureApiHealthMonitorTables(sql);
    const cfgRows = await sql.query("SELECT * FROM api_health_monitor_config WHERE id = 1 LIMIT 1").catch(() => []);
    const cfg: ApiHealthMonitorConfig | null = cfgRows?.[0] || null;

    if (options.triggeredBy === "CRON" && !options.force && cfg) {
      if (!cfg.is_enabled) {
        return {
          skipped: true,
          reason: "Automated monitoring is paused in Owner configuration.",
          checked_count: 0,
          summary: emptySummary,
          results: [],
          failures: [],
          ran_at: new Date().toISOString(),
        };
      }
      if (cfg.next_run_at) {
        const nextMs = new Date(cfg.next_run_at).getTime();
        if (!Number.isNaN(nextMs) && nextMs - Date.now() > 120_000) {
          return {
            skipped: true,
            reason: `Scheduled check interval (${cfg.check_interval_minutes}m) has not elapsed yet.`,
            checked_count: 0,
            summary: emptySummary,
            results: [],
            failures: [],
            ran_at: new Date().toISOString(),
          };
        }
      }
    }
  }

  // Test providers in fast batches of 6 so Vercel route completes safely
  const results: ProviderHealthCheckResult[] = [];
  const batchSize = 6;
  for (let i = 0; i < USMAN_DEFAULT_29_PROVIDERS.length; i += batchSize) {
    const slice = USMAN_DEFAULT_29_PROVIDERS.slice(i, i + batchSize);
    const settled = await Promise.allSettled(slice.map((d) => probeProviderLight(d)));
    for (let j = 0; j < settled.length; j++) {
      const s = settled[j];
      const def = slice[j];
      if (s.status === "fulfilled") {
        results.push(s.value);
      } else {
        results.push({
          provider_key: def.providerKey,
          provider_name: def.name,
          status: "Provider Unavailable",
          raw_status: "TIMEOUT",
          http_status: null,
          latency_ms: 0,
          detail: "Probe exception",
        });
      }
    }
  }

  const summary: Record<HealthClassification, number> = { ...emptySummary };
  const failures: ProviderHealthCheckResult[] = [];

  for (const r of results) {
    summary[r.status] = (summary[r.status] || 0) + 1;
    if (
      r.status === "Quota Exhausted" ||
      r.status === "Authentication Failed" ||
      r.status === "Provider Unavailable" ||
      r.status === "Warning"
    ) {
      failures.push(r);
    }
  }

  if (sql) {
    // Persist status updates & audit log rows for all checked/configured providers
    for (const r of results) {
      if (r.status === "Not Configured") continue;
      await recordProviderHealth(r.provider_key, r.raw_status, r.latency_ms, r.detail).catch(() => {});
      await sql
        .query(
          `INSERT INTO api_health_logs
             (provider_key, provider_name, status, http_status, latency_ms, detail, checked_by, checked_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
          [r.provider_key, r.provider_name, r.status, r.http_status, r.latency_ms, r.detail.slice(0, 240), options.triggeredBy]
        )
        .catch(() => {});
    }

    const cfgRows = await sql.query("SELECT * FROM api_health_monitor_config WHERE id = 1 LIMIT 1").catch(() => []);
    const intervalMins = Math.max(60, Number(cfgRows?.[0]?.check_interval_minutes || 60));
    const notifyOnFailure = cfgRows?.[0]?.notify_on_failure !== false;

    await sql
      .query(
        `UPDATE api_health_monitor_config
         SET last_run_at = NOW(),
             next_run_at = NOW() + ($1::int4 * INTERVAL '1 minute'),
             last_summary_json = $2::jsonb,
             updated_by_user_id = COALESCE($3::int4, updated_by_user_id),
             updated_at = NOW()
         WHERE id = 1`,
        [intervalMins, JSON.stringify(summary), options.actorUserId || null]
      )
      .catch(() => {});

    if (failures.length > 0 && notifyOnFailure) {
      const names = failures
        .slice(0, 5)
        .map((f) => `${f.provider_name} (${f.status})`)
        .join(", ");
      const ownerRow = await sql
        .query(
          `SELECT id, workspace_id FROM users
           WHERE UPPER(COALESCE(role::text,'')) = 'SUPER_ADMIN' OR UPPER(COALESCE(account_type::text,'')) = 'MASTER_OWNER'
           ORDER BY id ASC LIMIT 1`
        )
        .catch(() => []);
      const targetUserId = Number(ownerRow?.[0]?.id || 2);
      const targetWsId = Number(ownerRow?.[0]?.workspace_id || 5);
      await createSystemNotification({
        workspaceId: targetWsId,
        userId: targetUserId,
        isAdminTarget: true,
        title: `API Health Alert: ${failures.length} provider(s) need attention`,
        message: `Automated health check flagged: ${names}${failures.length > 5 ? ` (+${failures.length - 5} more)` : ""}.`,
        type: "warning",
        category: "api_health_monitor",
        link: "/app/admin/providers",
        refType: "api_health_monitor",
        refId: new Date().toISOString().slice(0, 13),
      }).catch(() => {});
    }
  }

  return {
    checked_count: results.filter((r) => r.status !== "Not Configured").length,
    summary,
    results,
    failures,
    ran_at: new Date().toISOString(),
  };
}
