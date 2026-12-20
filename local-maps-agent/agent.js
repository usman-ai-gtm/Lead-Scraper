/**
 * USMAN AI GTM — Free Local Chrome Agent for Owner-Only Google Maps Research Studio
 * Connects the user's visible local Chrome browser to the Master Owner research queue.
 */
require("dns").setDefaultResultOrder("ipv4first");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const API_BASE = (process.env.USMAN_API_BASE || "http://localhost:3000").replace(/\/+$/, "");
const AGENT_TOKEN = (process.env.USMAN_AGENT_TOKEN || "").trim();
const SESSION_FILTER = (process.env.USMAN_SESSION_ID || "").trim();

if (!AGENT_TOKEN) {
  console.error("ERROR: USMAN_AGENT_TOKEN environment variable is required.");
  console.error("Copy it from Google Maps Research Studio -> Local Chrome Agent Connection panel.");
  process.exit(1);
}

function findLocalChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function apiFetch(route, options = {}) {
  const url = `${API_BASE}${route}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${AGENT_TOKEN}`,
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function runAgent() {
  const chromeExe = findLocalChrome();
  if (!chromeExe) {
    console.error("ERROR: Could not find Chrome or Edge on this computer. Set CHROME_PATH env var.");
    process.exit(1);
  }

  const profileDir = path.join(__dirname, "chrome-profile");
  console.log(`[Maps Agent] Launching visible Chrome: ${chromeExe}`);
  console.log(`[Maps Agent] Connecting to: ${API_BASE}`);

  const context = await chromium.launchPersistentContext(profileDir, {
    executablePath: chromeExe,
    headless: false,
    viewport: { width: 1280, height: 860 },
    args: ["--disable-blink-features=AutomationControlled"],
  });

  const page = context.pages()[0] || (await context.newPage());
  let running = true;

  context.on("close", async () => {
    running = false;
    console.log("[Maps Agent] Chrome window closed. Reporting disconnection checkpoint...");
    process.exit(0);
  });

  // Open Google Maps home once so user sees the visible browser session ready
  await page.goto("https://www.google.com/maps", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  console.log("[Maps Agent] Chrome opened visibly. Sending initial heartbeat to Studio...");
  let loggedConnected = false;
  let activeSessionId = SESSION_FILTER || null;

  const keepaliveTimer = setInterval(() => {
    if (!running || !activeSessionId) return;
    void apiFetch("/api/admin/maps-research/agent", {
      method: "POST",
      body: JSON.stringify({
        action: "heartbeat",
        session_id: activeSessionId,
        browser_status: "CONNECTED",
      }),
    }).catch(() => {});
  }, 60000);

  const shutdownGracefully = async (reason) => {
    if (!running) return;
    running = false;
    clearInterval(keepaliveTimer);
    console.log(`[Maps Agent] ${reason}. Reporting DISCONNECTED heartbeat...`);
    await apiFetch("/api/admin/maps-research/agent", {
      method: "POST",
      body: JSON.stringify({
        action: "heartbeat",
        session_id: activeSessionId || undefined,
        browser_status: "DISCONNECTED",
      }),
    }).catch(() => {});
    await context.close().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdownGracefully("SIGINT received"));
  process.on("SIGTERM", () => void shutdownGracefully("SIGTERM received"));

  let errorStreak = 0;
  while (running) {
    try {
      const qs = new URLSearchParams({ browser_status: "CONNECTED", skip_keys: "1" });
      if (SESSION_FILTER) qs.set("session_id", SESSION_FILTER);
      const poll = await apiFetch(`/api/admin/maps-research/agent?${qs.toString()}`);

      if (!poll.ok) {
        loggedConnected = false;
        errorStreak++;
        const isQuota = poll.status === 402 || poll.data?.code === "DB_QUOTA_EXCEEDED" || String(poll.data?.detail || "").toLowerCase().includes("quota");
        const retrySec = Number(poll.data?.retry_after_seconds || 0);
        const backoffMs = isQuota
          ? Math.max(60000, Math.min(300000, (retrySec > 0 ? retrySec : 120) * 1000))
          : Math.min(120000, 5000 * Math.pow(2, Math.min(5, errorStreak - 1)));
        console.error(`[Maps Agent] Auth/Poll HTTP ${poll.status}${isQuota ? " (DB_QUOTA_EXCEEDED — pausing safely)" : ""}:`, poll.data?.detail || "", `Next retry in ${Math.round(backoffMs / 1000)}s`);
        if (poll.status === 401 || poll.status === 403) {
          console.error("[Maps Agent] Token rejected or revoked. Copy a fresh Launch Command from Google Maps Research Studio.");
        }
        await sleep(backoffMs);
        continue;
      }
      errorStreak = 0;

      if (!loggedConnected) {
        console.log("[Maps Agent] CONNECTED cleanly to Studio! Waiting for START RESEARCH...");
        loggedConnected = true;
      }

      if (!poll.data?.active || !poll.data?.next_keyword) {
        await sleep(15000);
        continue;
      }

      const sess = poll.data.session;
      activeSessionId = sess.id;
      const kwItem = poll.data.next_keyword;
      // Search Google Maps using the exact original keyword without appending extra location/country
      const queryText = String(kwItem.keyword || "").trim();
      const mapsSearchUrl = `https://www.google.com/maps/search/${encodeURIComponent(queryText)}?hl=en`;
      const hasLimit = Number(kwItem.max_results) > 0;

      console.log(`\n[Maps Agent] Processing Keyword #${kwItem.sort_order}: "${queryText}" (Already saved: ${kwItem.collected_count})`);
      await page.goto(mapsSearchUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
      await sleep(3500);

      // Check for CAPTCHA / automated traffic block — NEVER bypass! Pause honestly.
      const currentUrl = page.url();
      const pageTitle = await page.title().catch(() => "");
      if (currentUrl.includes("/sorry/") || pageTitle.toLowerCase().includes("unusual traffic")) {
        console.warn("[Maps Agent] Google verification/CAPTCHA screen detected. Pausing safely for owner inspection in Chrome.");
        await apiFetch("/api/admin/maps-research/agent", {
          method: "POST",
          body: JSON.stringify({
            action: "heartbeat",
            session_id: sess.id,
            browser_status: "CAPTCHA_PAUSED",
            error: "Google verification page detected in Chrome; awaiting manual owner resolution.",
          }),
        });
        await sleep(15000);
        continue;
      }

      let savedForThisKw = Number(kwItem.collected_count || 0);
      let idleScrolls = 0;
      const processedHrefs = new Set();

      while (running && (!hasLimit || savedForThisKw < kwItem.max_results) && idleScrolls < 8) {
        // Re-check control state (PAUSE / STOP / CANCEL) frequently
        const hb = await apiFetch("/api/admin/maps-research/agent", {
          method: "POST",
          body: JSON.stringify({ action: "heartbeat", session_id: sess.id, browser_status: "CONNECTED" }),
        });
        if (hb.data?.session_status !== "RUNNING") {
          console.log(`[Maps Agent] Session status changed to ${hb.data?.session_status}. Stopping current keyword loop safely.`);
          break;
        }

        // Handle direct single-result redirect (when search opens a single business /maps/place/... directly)
        if (page.url().includes("/maps/place/")) {
          const directUrl = page.url();
          if (!processedHrefs.has(directUrl)) {
            processedHrefs.add(directUrl);
            const saveRes = await apiFetch("/api/admin/maps-research/agent", {
              method: "POST",
              body: JSON.stringify({
                action: "save_url",
                session_id: sess.id,
                keyword_item_id: kwItem.id,
                keyword: kwItem.keyword,
                location: "",
                country: "",
                full_maps_url: directUrl,
                original_url: directUrl,
              }),
            });
            if (saveRes.data?.saved) savedForThisKw++;
            break;
          }
        }

        // Collect all visible listing anchor links (/maps/place/) in the results feed
        const links = await page.evaluate(() => {
          const anchors = Array.from(document.querySelectorAll('a[href*="/maps/place/"]'));
          return anchors.map((a) => ({
            href: a.href || "",
          }));
        });

        let newInPass = 0;
        for (const item of links) {
          if (hasLimit && savedForThisKw >= kwItem.max_results) break;
          if (!item.href || processedHrefs.has(item.href)) continue;
          processedHrefs.add(item.href);
          newInPass++;

          const saveRes = await apiFetch("/api/admin/maps-research/agent", {
            method: "POST",
            body: JSON.stringify({
              action: "save_url",
              session_id: sess.id,
              keyword_item_id: kwItem.id,
              keyword: kwItem.keyword,
              location: "",
              country: "",
              full_maps_url: item.href,
              original_url: item.href,
            }),
          });
          if (saveRes.data?.saved) {
            savedForThisKw++;
            console.log(`  [${savedForThisKw}] Saved: ${item.href.slice(0, 85)}...`);
          }
          if (saveRes.data?.session_status && saveRes.data.session_status !== "RUNNING") {
            break;
          }
        }

        const reachedEnd = await page.evaluate(() => {
          const txt = document.body?.innerText || "";
          return txt.includes("You've reached the end of the list");
        }).catch(() => false);
        if (reachedEnd && newInPass === 0) break;

        if (newInPass === 0) idleScrolls++;
        else idleScrolls = 0;

        // Scroll the Google Maps results feed panel gently
        await page.evaluate(() => {
          const feed = document.querySelector('div[role="feed"]');
          if (feed) feed.scrollBy(0, 1200);
        });
        await sleep(1800);
      }

      // Check final session state before marking keyword complete
      const endCheck = await apiFetch("/api/admin/maps-research/agent", {
        method: "POST",
        body: JSON.stringify({ action: "heartbeat", session_id: sess.id, browser_status: "CONNECTED" }),
      });

      if (endCheck.data?.session_status === "RUNNING") {
        await apiFetch("/api/admin/maps-research/agent", {
          method: "POST",
          body: JSON.stringify({
            action: "complete_keyword",
            session_id: sess.id,
            keyword_item_id: kwItem.id,
            status: "COMPLETED",
          }),
        });
        console.log(`[Maps Agent] Completed keyword "${kwItem.keyword}" (${savedForThisKw} URLs saved).`);
      }
    } catch (e) {
      console.error("[Maps Agent] Loop error:", e?.message || e);
      await sleep(4000);
    }
  }
}

runAgent().catch((e) => {
  console.error("Fatal agent error:", e);
  process.exit(1);
});
