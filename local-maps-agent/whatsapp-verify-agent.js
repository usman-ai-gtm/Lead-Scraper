/**
 * USMAN AI GTM — Master Owner Local WhatsApp Verification Worker
 *
 * Runs cleanly on Master Owner's Windows machine. Requires USMAN_API_BASE + USMAN_WA_TOKEN.
 * - Never scrapes WhatsApp Web or automates unauthorized sessions.
 * - Never sends WhatsApp messages or OTPs.
 * - Inspects public business websites (if enabled & safe) for declared wa.me/ links,
 *   coordinates batch claiming, checkpoints, retries with backoff, pause/resume/stop,
 *   and stale lock recovery via the production Master Owner API.
 */
require("dns").setDefaultResultOrder("ipv4first");

const API_BASE = (process.env.USMAN_API_BASE || "http://localhost:3000").replace(/\/+$/, "");
const WA_TOKEN = (process.env.USMAN_WA_TOKEN || "").trim();
const BATCH_FILTER = (process.env.USMAN_WA_BATCH_ID || "").trim();
const CHECK_WEBSITE_SIGNALS = String(process.env.CHECK_WEBSITE_SIGNALS || "true").toLowerCase() === "true";
const WORKER_ID = `win-wa-${process.pid}-${Math.random().toString(36).slice(2, 7)}`;

if (!WA_TOKEN) {
  console.error("ERROR: USMAN_WA_TOKEN environment variable is required.");
  console.error("Copy the Launch Command from Master Owner Dashboard -> Research Tools -> WhatsApp Number Verification Studio.");
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let activeBatchForShutdown = null;
let shuttingDown = false;

async function apiFetch(route, options = {}) {
  const url = `${API_BASE}${route}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${WA_TOKEN}`,
        ...(options.headers || {}),
      },
    });
    clearTimeout(timer);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    clearTimeout(timer);
    return { ok: false, status: 0, data: { detail: err?.message || "Network error" } };
  }
}

function isUnsafeHost(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (!["http:", "https:"].includes(u.protocol)) return true;
    const h = u.hostname.toLowerCase();
    if (
      h === "localhost" ||
      h === "127.0.0.1" ||
      h === "::1" ||
      h.endsWith(".local") ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^169\.254\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

async function checkPublicWebsiteSignalLocal(websiteUrl, normalizedPhone) {
  const raw = String(websiteUrl || "").trim();
  if (!raw || !CHECK_WEBSITE_SIGNALS) return null;
  const target = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  if (isUnsafeHost(target)) return null;

  const digits = String(normalizedPhone || "").replace(/\D/g, "");
  try {
    const res = await fetch(target, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; UsmanAIGTM-LocalWorker/1.0)",
        Accept: "text/html,application/xhtml+xml",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      return { found: false, matchingNumber: false, sourceUrl: target, note: `HTTP ${res.status}` };
    }
    const html = (await res.text()).slice(0, 180000);
    const matches = html.match(/https?:\/\/(?:wa\.me|api\.whatsapp\.com\/send)[^\s"'<>)]{1,140}/gi) || [];
    const uniqueLinks = Array.from(new Set(matches.map((m) => m.trim()))).slice(0, 6);
    const matchingNumber = uniqueLinks.some((l) => {
      const ld = l.replace(/\D/g, "");
      return digits && (ld.includes(digits) || digits.endsWith(ld.slice(-9)));
    });
    return {
      found: uniqueLinks.length > 0,
      matchingNumber,
      detectedWaLinks: uniqueLinks,
      sourceUrl: res.url || target,
      checked: true,
      note:
        uniqueLinks.length > 0
          ? matchingNumber
            ? "Official website publishes matching wa.me link"
            : "Website publishes a different WhatsApp link"
          : "No wa.me link found on homepage",
    };
  } catch (err) {
    return { found: false, matchingNumber: false, sourceUrl: target, checked: false, note: err?.message || "Unreachable" };
  }
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

async function gracefulShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("\n[WA Worker] Releasing in-flight locks and disconnecting cleanly...");
  try {
    if (activeBatchForShutdown) {
      await apiFetch("/api/admin/whatsapp-verification/worker", {
        method: "POST",
        body: JSON.stringify({ action: "release", worker_id: WORKER_ID, batch_id: activeBatchForShutdown }),
      });
    }
    await apiFetch("/api/admin/whatsapp-verification/worker", {
      method: "POST",
      body: JSON.stringify({ action: "heartbeat", worker_id: WORKER_ID, worker_status: "DISCONNECTED", active_concurrency: 0 }),
    });
  } catch {}
  process.exit(0);
}

process.on("SIGINT", gracefulShutdown);
process.on("SIGTERM", gracefulShutdown);

async function main() {
  console.log(`USMAN AI GTM — WhatsApp Verification Worker (${WORKER_ID})`);
  console.log(`Target Server: ${API_BASE}`);

  const hello = await apiFetch(`/api/admin/whatsapp-verification/worker?worker_id=${encodeURIComponent(WORKER_ID)}&worker_status=IDLE`);
  if (!hello.ok) {
    console.error(`Authentication/connection failed (HTTP ${hello.status}):`, hello.data?.detail || "Unknown error");
    process.exit(1);
  }
  console.log("Connected to Master Owner studio. Waiting for Start / Verify actions...");

  let errorBackoffMs = 2000;

  while (!shuttingDown) {
    try {
      const qs = new URLSearchParams({
        worker_id: WORKER_ID,
        worker_status: "IDLE",
        active_concurrency: "0",
        ...(BATCH_FILTER ? { batch_id: BATCH_FILTER } : {}),
      });
      const poll = await apiFetch(`/api/admin/whatsapp-verification/worker?${qs.toString()}`);

      if (!poll.ok) {
        if (poll.status === 401 || poll.status === 403) {
          console.error("Worker authorization revoked or expired:", poll.data?.detail);
          process.exit(1);
        }
        const isQuota = poll.status === 402 || poll.data?.code === "DB_QUOTA_EXCEEDED" || String(poll.data?.detail || "").toLowerCase().includes("quota");
        const retrySec = Number(poll.data?.retry_after_seconds || 0);
        const waitMs = isQuota
          ? Math.max(60000, Math.min(300000, (retrySec > 0 ? retrySec : 120) * 1000))
          : errorBackoffMs;
        console.warn(`Poll error (HTTP ${poll.status}${isQuota ? " DB_QUOTA_EXCEEDED" : ""}): ${poll.data?.detail || "retrying"} — waiting ${Math.round(waitMs / 1000)}s`);
        await sleep(waitMs);
        errorBackoffMs = Math.min(300000, errorBackoffMs * 2);
        continue;
      }
      errorBackoffMs = 5000;

      if (!poll.data?.active || !poll.data?.batch) {
        activeBatchForShutdown = null;
        await sleep(15000);
        continue;
      }

      const batch = poll.data.batch;
      activeBatchForShutdown = batch.id;
      const concurrency = Math.max(1, Math.min(5, Number(batch.concurrency_limit || 2)));
      const batchSize = Math.max(1, Math.min(20, Number(batch.batch_size || 10)));
      const delayMs = Math.max(150, Math.min(10000, Number(batch.request_delay_ms || 600)));

      await apiFetch("/api/admin/whatsapp-verification/worker", {
        method: "POST",
        body: JSON.stringify({
          action: "heartbeat",
          worker_id: WORKER_ID,
          worker_status: "PROCESSING",
          batch_id: batch.id,
          active_concurrency: concurrency,
        }),
      });

      const claimRes = await apiFetch("/api/admin/whatsapp-verification/worker", {
        method: "POST",
        body: JSON.stringify({
          action: "claim",
          worker_id: WORKER_ID,
          batch_id: batch.id,
          limit: batchSize,
        }),
      });

      const claimed = claimRes.data?.claimed || [];
      if (!claimRes.ok || claimRes.data?.stopped || claimed.length === 0) {
        await sleep(2500);
        continue;
      }

      console.log(`[Batch ${batch.id}] Processing ${claimed.length} item(s) | provider=${batch.verification_provider} | conc=${concurrency}`);

      // Inspect public business website signals locally (for non-duplicates with websites) cleanly before server verification
      const enrichedPayload = await runPool(claimed, concurrency, async (rec) => {
        let websiteSignal = null;
        if (!rec.is_duplicate && rec.website) {
          websiteSignal = await checkPublicWebsiteSignalLocal(rec.website, rec.normalized_phone);
        }
        await sleep(Math.max(80, Math.round(delayMs / concurrency)));
        return {
          record_id: Number(rec.id),
          website_signal: websiteSignal,
        };
      });

      const saveRes = await apiFetch("/api/admin/whatsapp-verification/worker", {
        method: "POST",
        body: JSON.stringify({
          action: "verify_and_save",
          worker_id: WORKER_ID,
          batch_id: batch.id,
          items: enrichedPayload,
        }),
      });

      if (!saveRes.ok) {
        console.warn(`[Batch ${batch.id}] Save chunk warning:`, saveRes.data?.detail || saveRes.status);
        await apiFetch("/api/admin/whatsapp-verification/worker", {
          method: "POST",
          body: JSON.stringify({
            action: "heartbeat",
            worker_id: WORKER_ID,
            worker_status: "PROCESSING",
            batch_id: batch.id,
            error: saveRes.data?.detail || `HTTP ${saveRes.status}`,
          }),
        });
        await sleep(3000);
      } else {
        const bStats = saveRes.data?.batch;
        console.log(
          `[Batch ${batch.id}] Saved chunk (${(saveRes.data?.processed || []).length}) -> processed=${bStats?.processed_count || 0}/${bStats?.total_records || 0}, pending=${bStats?.pending_count || 0}`
        );
      }
    } catch (err) {
      console.error("[WA Worker] Unexpected loop error:", err?.message || err);
      await sleep(errorBackoffMs);
      errorBackoffMs = Math.min(30000, errorBackoffMs * 2);
    }
  }
}

main();
