/**
 * USMAN AI GTM — Standalone Persistent Cloud Automation Worker
 *
 * Designed for continuous long-running execution outside Vercel serverless limits
 * (e.g. VPS, Railway, Render, Docker, or local Node daemon).
 *
 * Truthful Scope Notice:
 * - Processes CLOUD_WORKER jobs (`KEYWORD_DISCOVERY`, `CONTACT_ENRICHMENT` via HTTP web crawl,
 *   `WEBSITE_ANALYSIS`, `AI_PERSONALIZATION`, `CRM_SYNC`, `CAMPAIGN_STAGE`, `EMAIL_FOLLOWUP`).
 * - Leaves `requires_local_chrome = TRUE` interactive Google Maps Chrome jobs for the
 *   Windows Local Chrome Agent (`local-maps-agent/`).
 * - Reports heartbeats to Neon `automation_worker_heartbeats`, recovers stale locks,
 *   drains cleanly on SIGINT/SIGTERM, and delegates batch execution cleanly.
 */
import dns from "node:dns";
dns.setDefaultResultOrder("ipv4first");

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { neon } from "@neondatabase/serverless";

function readDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return "";
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const l of lines) {
    if (l.startsWith("DATABASE_URL=")) {
      return l.slice("DATABASE_URL=".length).trim().replace(/^['"]|['"]$/g, "");
    }
  }
  return "";
}

const API_BASE = (process.env.USMAN_API_BASE || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
const WORKER_SECRET = (process.env.AUTOMATION_WORKER_SECRET || process.env.CRON_SECRET || process.env.SECRET_KEY || "").trim();
const WORKER_ID = `cloud-worker-${os.hostname()}-${process.pid}`;
const POLL_MS = Math.max(5000, Number(process.env.AUTOMATION_POLL_MS || 15000));
const BATCH_SIZE = Math.max(1, Math.min(5, Number(process.env.AUTOMATION_WORKER_BATCH || 3)));
const ONCE_MODE = process.argv.includes("--once");

const dbUrl = readDatabaseUrl();
const sql = dbUrl ? neon(dbUrl) : null;

let shuttingDown = false;
let processedTotal = 0;
let failedTotal = 0;
let quotaPausedUntilMs = 0;

function isQuotaErrorLike(msgOrStatus, errText = "") {
  const s = String(errText || "").toLowerCase();
  return (
    Number(msgOrStatus) === 402 ||
    s.includes("db_quota_exceeded") ||
    s.includes("exceeded the quota") ||
    s.includes("http status 402") ||
    s.includes("upgrade your plan to increase limits")
  );
}

process.on("SIGINT", () => {
  console.log(`[${WORKER_ID}] SIGINT received, draining cleanly...`);
  shuttingDown = true;
});
process.on("SIGTERM", () => {
  console.log(`[${WORKER_ID}] SIGTERM received, draining cleanly...`);
  shuttingDown = true;
});

async function recordHeartbeat(status, currentJobId = null, lastError = null) {
  if (!sql || Date.now() < quotaPausedUntilMs) return;
  await sql
    .query(
      `INSERT INTO automation_worker_heartbeats (
        worker_id, worker_kind, hostname, status, current_job_id,
        concurrency, processed_count, failed_count, capabilities_json,
        last_error, last_heartbeat_at, updated_at
      ) VALUES ($1,'CLOUD_WORKER',$2,$3,$4,$5,$6,$7,$8::jsonb,$9,NOW(),NOW())
      ON CONFLICT (worker_id) DO UPDATE SET
        status = EXCLUDED.status,
        current_job_id = EXCLUDED.current_job_id,
        concurrency = EXCLUDED.concurrency,
        processed_count = EXCLUDED.processed_count,
        failed_count = EXCLUDED.failed_count,
        last_error = EXCLUDED.last_error,
        last_heartbeat_at = NOW(),
        updated_at = NOW()`,
      [
        WORKER_ID,
        os.hostname(),
        status,
        currentJobId,
        BATCH_SIZE,
        processedTotal,
        failedTotal,
        JSON.stringify({ cloud_stages: true, local_chrome: false }),
        lastError ? String(lastError).slice(0, 300) : null,
      ]
    )
    .catch(() => {});
}

async function runTick() {
  if (!WORKER_SECRET) {
    console.error(`[${WORKER_ID}] Missing AUTOMATION_WORKER_SECRET / CRON_SECRET / SECRET_KEY env var.`);
    return { processed: 0, error: "MISSING_SECRET" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 55000);
  try {
    const res = await fetch(`${API_BASE}/api/automation/worker/tick`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "x-worker-id": WORKER_ID,
        Authorization: `Bearer ${WORKER_SECRET}`,
      },
      body: JSON.stringify({ max_jobs: BATCH_SIZE, worker_id: WORKER_ID }),
    });
    clearTimeout(timer);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = data?.detail || `HTTP ${res.status}`;
      if (isQuotaErrorLike(res.status, `${data?.code || ""} ${detail}`)) {
        const retrySec = Math.max(60, Math.min(300, Number(data?.retry_after_seconds || 180)));
        quotaPausedUntilMs = Date.now() + retrySec * 1000;
        clearTimeout(timer);
        return { processed: 0, error: detail, quotaExceeded: true, retryAfterMs: retrySec * 1000 };
      }
      throw new Error(detail);
    }
    quotaPausedUntilMs = 0;
    const done = Number(data?.completed_count || 0);
    const fail = Number(data?.failed_count || 0);
    processedTotal += done;
    failedTotal += fail;
    await recordHeartbeat(done > 0 ? "PROCESSING" : "IDLE", null, null);
    return data;
  } catch (err) {
    clearTimeout(timer);
    const msg = err?.message || "Tick request failed";
    if (isQuotaErrorLike(0, msg)) {
      quotaPausedUntilMs = Date.now() + 180000;
      return { processed: 0, error: msg, quotaExceeded: true, retryAfterMs: 180000 };
    }
    await recordHeartbeat("IDLE", null, msg);
    return { processed: 0, error: msg };
  }
}

async function main() {
  console.log(`[${WORKER_ID}] Starting USMAN AI GTM Cloud Automation Worker -> ${API_BASE}`);
  await recordHeartbeat("ONLINE", null, null);

  let errorStreak = 0;
  while (!shuttingDown) {
    const out = await runTick();
    if (out?.error) {
      errorStreak++;
      const backoffMs = out.quotaExceeded
        ? out.retryAfterMs || 180000
        : Math.min(300000, POLL_MS * Math.pow(2, Math.min(5, errorStreak)));
      console.warn(`[${WORKER_ID}] ${out.quotaExceeded ? "DB quota reached — pausing safely" : "Tick error"} (${out.error}); backoff ${Math.round(backoffMs / 1000)}s`);
      if (ONCE_MODE) break;
      await new Promise((r) => setTimeout(r, backoffMs));
    } else {
      errorStreak = 0;
      const worked = Number(out?.claimed_count || 0);
      if (ONCE_MODE) break;
      await new Promise((r) => setTimeout(r, worked > 0 ? 1500 : POLL_MS));
    }
  }

  await recordHeartbeat("OFFLINE", null, null);
  console.log(`[${WORKER_ID}] Stopped cleanly. Total processed=${processedTotal}, failed=${failedTotal}.`);
}

main().catch((e) => {
  console.error(`[${WORKER_ID}] Fatal error:`, e);
  process.exit(1);
});
