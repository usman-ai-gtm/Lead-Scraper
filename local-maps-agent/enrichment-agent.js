/**
 * USMAN AI GTM — Master Owner Local Enrichment Agent
 * Visits individual Google Maps listing URLs cleanly via local Chrome,
 * researches each business's official website + linked contact pages,
 * verifies emails via syntax + real DNS MX lookup, normalizes phones,
 * and saves every completed record immediately to Neon DB checkpoints.
 */
require("dns").setDefaultResultOrder("ipv4first");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");
const {
  unwrapRedirectUrl,
  cleanDomain,
  normalizeBusinessPhoneHonest,
  parseStructuredAddress,
  researchOfficialWebsite,
} = require("./enrichment-core");
const {
  analyzeGoogleMapsReviewsHonest,
  generatePersonalizedColdEmail,
} = require("./enrichment-intelligence");

const API_BASE = (process.env.USMAN_API_BASE || "http://localhost:3000").replace(/\/+$/, "");
const ENRICH_TOKEN = (process.env.USMAN_ENRICH_TOKEN || "").trim();
const BATCH_FILTER = (process.env.USMAN_BATCH_ID || "").trim();
const HEADLESS = String(process.env.HEADLESS || "false").toLowerCase() === "true";
const WORKER_ID = `win-enrich-${process.pid}-${Math.random().toString(36).slice(2, 7)}`;

if (!ENRICH_TOKEN) {
  console.error("ERROR: USMAN_ENRICH_TOKEN environment variable is required.");
  console.error("Copy the Launch Command from Business Contact Enrichment Studio -> Local Enrichment Worker panel.");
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ENRICH_TOKEN}`,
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

async function extractGoogleMapsListing(page, mapsUrl) {
  await page.goto(mapsUrl, { waitUntil: "domcontentloaded", timeout: 45000 });

  // Wait cleanly for business side-panel heading or consent banner
  await page.waitForSelector('div[role="main"] h1, form[action*="consent"], #sorry', { timeout: 12000 }).catch(() => {});
  await sleep(1400);

  const curUrl = page.url();
  const pageTitle = await page.title().catch(() => "");
  const bodySnippet = await page.evaluate(() => (document.body?.innerText || "").slice(0, 1200)).catch(() => "");
  const lowBody = bodySnippet.toLowerCase();

  if (
    curUrl.includes("/sorry/") ||
    lowBody.includes("unusual traffic from your computer") ||
    lowBody.includes("our systems have detected unusual traffic") ||
    pageTitle.toLowerCase().includes("unusual traffic")
  ) {
    return {
      captchaBlocked: true,
      error: "Google CAPTCHA / unusual traffic check detected. Resolve verification in Chrome window and resume.",
    };
  }

  // Wait briefly if phone/website buttons are still hydrating
  await page.waitForSelector('div[role="main"] button[data-item-id], div[role="main"] a[data-item-id="authority"]', {
    timeout: 4500,
  }).catch(() => {});
  await sleep(600);

  const raw = await page.evaluate(() => {
    const main = document.querySelector('div[role="main"]') || document.body;
    const headingEl =
      main.querySelector("h1.DUwDvf") ||
      main.querySelector("h1");
    let businessName = headingEl ? (headingEl.innerText || "").trim() : "";
    if (["results", "google maps", ""].includes(businessName.toLowerCase())) {
      const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute("content") || "";
      if (ogTitle && !ogTitle.toLowerCase().includes("google maps")) {
        businessName = ogTitle.split("·")[0].trim();
      } else {
        businessName = "";
      }
    }

    // Phone
    let phone = "";
    const phoneBtn =
      main.querySelector('button[data-item-id^="phone:tel:"]') ||
      main.querySelector('a[data-item-id^="phone:tel:"]') ||
      main.querySelector('[aria-label^="Phone:"]');
    if (phoneBtn) {
      const inner = phoneBtn.querySelector(".Io6YTe")?.innerText?.trim();
      const aria = phoneBtn.getAttribute("aria-label") || "";
      phone = inner || aria.replace(/^Phone\s*:\s*/i, "").trim();
      if (!phone && phoneBtn.tagName === "A") {
        const href = phoneBtn.getAttribute("href") || "";
        if (href.startsWith("tel:")) phone = href.replace(/^tel:/i, "").trim();
      }
    }

    // Website
    let website = "";
    const authLink =
      main.querySelector('a[data-item-id="authority"]') ||
      main.querySelector('button[data-item-id="authority"]');
    if (authLink) {
      website = authLink.getAttribute("href") || "";
      if (!website) {
        const aria = authLink.getAttribute("aria-label") || "";
        const txt = authLink.querySelector(".Io6YTe")?.innerText?.trim() || "";
        const cand = txt || aria.replace(/^Website\s*:\s*/i, "").trim();
        if (cand && cand.includes(".")) {
          website = cand.startsWith("http") ? cand : `https://${cand}`;
        }
      }
    }

    // Address
    let address = "";
    const addrBtn =
      main.querySelector('button[data-item-id="address"]') ||
      main.querySelector('[aria-label^="Address:"]');
    if (addrBtn) {
      const inner = addrBtn.querySelector(".Io6YTe")?.innerText?.trim();
      const aria = addrBtn.getAttribute("aria-label") || "";
      address = inner || aria.replace(/^Address\s*:\s*/i, "").trim();
    }

    // Category
    let category = "";
    const catBtn =
      main.querySelector('button[jsaction*="pane.rating.category"]') ||
      main.querySelector('button[jsaction*="category"]') ||
      main.querySelector("span.DkEaL");
    if (catBtn) {
      category = (catBtn.innerText || "").trim();
    }

    // Public Star Rating & Review Count
    let rating = null;
    let reviewCount = null;
    const ratingEl =
      main.querySelector('div.F7nice span[aria-hidden="true"]') ||
      main.querySelector('span.ceNzKf[role="img"]') ||
      main.querySelector('span[aria-label*="stars" i]');
    if (ratingEl) {
      const rTxt = (ratingEl.innerText || ratingEl.getAttribute("aria-label") || "").trim();
      const rm = rTxt.match(/(\d+(?:[.,]\d+)?)/);
      if (rm) {
        const parsed = parseFloat(rm[1].replace(",", "."));
        if (!Number.isNaN(parsed) && parsed > 0 && parsed <= 5) rating = parsed;
      }
    }
    const revCountEl =
      main.querySelector('div.F7nice span[aria-label*="review" i]') ||
      main.querySelector('button[jsaction*="pane.rating.moreReviews"]');
    if (revCountEl) {
      const cTxt = (revCountEl.getAttribute("aria-label") || revCountEl.innerText || "").trim();
      const cm = cTxt.replace(/,/g, "").match(/(\d+)/);
      if (cm) {
        const parsedCnt = parseInt(cm[1], 10);
        if (!Number.isNaN(parsedCnt) && parsedCnt >= 0) reviewCount = parsedCnt;
      }
    }

    // Public Listing Hero Photo URL (when rendered by Google Maps)
    let photoUrl = "";
    const photoImg =
      main.querySelector('button[jsaction*="heroHeaderImage"] img') ||
      main.querySelector('div.ZKCDEc img') ||
      main.querySelector('img[src*="googleusercontent.com"], img[src*="ggpht.com"]');
    if (photoImg) {
      const src = photoImg.getAttribute("src") || "";
      if (src.startsWith("http")) photoUrl = src;
    }

    return {
      businessName,
      phone,
      website,
      address,
      category,
      rating,
      reviewCount,
      photoUrl,
      finalUrl: window.location.href,
    };
  });

  const cleanWebsite = unwrapRedirectUrl(raw.website || "");
  const parsedAddr = parseStructuredAddress(raw.address || "");

  // Phase 5: Permitted Google Maps Reviews Tab Inspection (anonymous ratings + text only; zero reviewer PII)
  let rawReviews = [];
  let reviewsAccessible = false;
  let reviewErrorNote = "No public Reviews tab visible on listing.";
  let reviewSourceUrl = raw.finalUrl || mapsUrl;

  try {
    const revTabBtn = page
      .locator('div[role="main"] button[role="tab"]')
      .filter({ hasText: /reviews/i })
      .first();

    if ((await revTabBtn.count()) > 0) {
      await revTabBtn.click({ timeout: 3500 }).catch(() => {});
      await sleep(1100);
      reviewSourceUrl = page.url() || reviewSourceUrl;
      await page.waitForSelector('div[role="main"] [data-review-id], div[role="main"] .jftiEf', {
        timeout: 3500,
      }).catch(() => {});

      // Attempt polite "Lowest rating" sort when visible so low-rated feedback surfaces accurately
      const sortBtn = page
        .locator('div[role="main"] button[aria-label*="Sort"], div[role="main"] button:has-text("Sort")')
        .first();
      if ((await sortBtn.count()) > 0) {
        await sortBtn.click({ timeout: 2000 }).catch(() => {});
        await sleep(500);
        const lowestOption = page.locator('[role="menuitemradio"]:has-text("Lowest"), li:has-text("Lowest")').first();
        if ((await lowestOption.count()) > 0) {
          await lowestOption.click({ timeout: 2000 }).catch(() => {});
          await sleep(900);
        }
      }

      // Expand visible truncated review snippets gently (up to 6 buttons)
      await page
        .evaluate(() => {
          const btns = Array.from(document.querySelectorAll('div[role="main"] button.w8nwRe'));
          for (const b of btns.slice(0, 6)) {
            if (b instanceof HTMLElement) b.click();
          }
        })
        .catch(() => {});
      await sleep(250);

      rawReviews = await page.evaluate(() => {
        const cards = Array.from(
          document.querySelectorAll('div[role="main"] [data-review-id], div[role="main"] .jftiEf')
        ).slice(0, 15);
        const out = [];
        for (const card of cards) {
          const starEl =
            card.querySelector('[role="img"][aria-label*="star"]') ||
            card.querySelector('[aria-label*="stars"]');
          const starAria = starEl ? starEl.getAttribute("aria-label") || "" : "";
          const starMatch = starAria.match(/([1-5](?:\.\d+)?)/);
          const rating = starMatch ? Number(starMatch[1]) : null;
          const textEl = card.querySelector(".wiI7pd") || card.querySelector("span.wiI7pd");
          const text = textEl ? (textEl.innerText || "").trim() : "";
          const dateEl = card.querySelector(".rsqaWe");
          const dateText = dateEl ? (dateEl.innerText || "").trim() : "";
          if (rating !== null || text) {
            out.push({ rating, text, dateText });
          }
        }
        return out;
      });
      reviewsAccessible = true;
      reviewErrorNote = "";
    }
  } catch (revErr) {
    reviewsAccessible = false;
    reviewErrorNote = "Reviews tab could not be loaded cleanly (" + (revErr?.message || "timeout").slice(0, 120) + ").";
  }

  return {
    captchaBlocked: false,
    businessName: raw.businessName || "",
    phone: raw.phone || "",
    website: cleanWebsite || "",
    address: parsedAddr.address || raw.address || "",
    city: parsedAddr.city || "",
    state_region: parsedAddr.state_region || "",
    country: parsedAddr.country || "",
    business_category: raw.category || "",
    rating: raw.rating ?? null,
    reviewCount: raw.reviewCount ?? null,
    photoUrl: raw.photoUrl || "",
    finalUrl: raw.finalUrl || mapsUrl,
    rawReviews,
    reviewsAccessible,
    reviewErrorNote,
    reviewSourceUrl,
  };
}

let lastMapsGateAt = 0;
async function waitForMapsRateGate(delayMs) {
  const gap = Math.max(500, Number(delayMs || 1500));
  const now = Date.now();
  const wait = lastMapsGateAt + gap - now;
  if (wait > 0) {
    lastMapsGateAt = now + wait;
    await sleep(wait);
  } else {
    lastMapsGateAt = now;
  }
}

async function processSingleItem(page, item, batchConfig) {
  const mapsUrl = item.google_maps_url;
  const maxRetries = Math.max(0, Number(batchConfig.max_retries ?? 2));
  const attempt = Number(item.attempt_count || 1);

  try {
    await waitForMapsRateGate(batchConfig.delay_ms || 1500);
    const mapsRes = await extractGoogleMapsListing(page, mapsUrl);

    if (mapsRes.captchaBlocked) {
      return {
        captchaPause: true,
        payload: {
          action: "save_result",
          batch_id: item.batch_id,
          item_id: item.id,
          google_maps_url: mapsUrl,
          job_status: "BLOCKED_CAPTCHA",
          maps_stage_status: "CAPTCHA_BLOCKED",
          website_stage_status: "PENDING",
          extraction_status: "Blocked / Verification Required",
          last_error: mapsRes.error,
        },
      };
    }

    const businessName = mapsRes.businessName || item.source_business_name || "";
    const website = mapsRes.website || item.website || "";
    const websiteDomain = cleanDomain(website);
    const countryHint = mapsRes.country || "";

    // Gather Maps phone cleanly (never fabricate!)
    const allPhones = [];
    let primaryPhone = "";
    let normPhone = "";
    let phoneStatus = "Missing";
    let phoneSourceUrl = "";

    if (mapsRes.phone) {
      const pNorm = normalizeBusinessPhoneHonest(mapsRes.phone, countryHint, mapsUrl);
      if (pNorm.raw && pNorm.status !== "Missing") {
        primaryPhone = pNorm.raw;
        normPhone = pNorm.normalized;
        phoneStatus = pNorm.status;
        phoneSourceUrl = mapsUrl;
        allPhones.push({
          raw: pNorm.raw,
          normalized: pNorm.normalized,
          status: pNorm.status,
          source_url: mapsUrl,
          source_label: "Google Maps",
        });
      }
    }

    // Official Website Research + Verification
    let webRes = {
      stageStatus: "NO_WEBSITE",
      blocked: false,
      note: "",
      emails: [],
      phones: [],
      contactPageUrl: "",
      businessName: "",
      address: "",
    };

    if (website) {
      webRes = await researchOfficialWebsite(website, {
        countryHint,
        maxSubpages: 4,
        timeoutMs: 8000,
        resolveMx: true,
      });
    }

    // Merge website phone if Maps lacked one or add as extra traceable phone reference
    for (const wp of webRes.phones || []) {
      const exists = allPhones.some((p) => (p.normalized || p.raw) === (wp.normalized || wp.raw));
      if (!exists) {
        allPhones.push({
          raw: wp.raw,
          normalized: wp.normalized,
          status: wp.status,
          source_url: wp.sourceUrl,
          source_label: "Official Website",
        });
      }
      if (!primaryPhone) {
        primaryPhone = wp.raw;
        normPhone = wp.normalized;
        phoneStatus = wp.status;
        phoneSourceUrl = wp.sourceUrl;
      }
    }

    // Structured address fallback from website JSON-LD only if Google Maps had none
    let finalAddress = mapsRes.address;
    let finalCity = mapsRes.city;
    let finalState = mapsRes.state_region;
    let finalCountry = mapsRes.country;
    if (!finalAddress && webRes.address) {
      const parsed = parseStructuredAddress(webRes.address);
      finalAddress = parsed.address;
      finalCity = parsed.city;
      finalState = parsed.state_region;
      finalCountry = parsed.country;
    }

    const bestEmail = (webRes.emails && webRes.emails[0]) || null;
    const extraEmails = (webRes.emails || []).slice(1).map((e) => ({
      email: e.email,
      status: e.status,
      mx_valid: e.mxValid,
      source_url: e.sourceUrl,
    }));

    let extractionStatus = "Maps Only (No Website)";
    if (bestEmail) {
      extractionStatus = "Enriched";
    } else if (webRes.blocked) {
      extractionStatus = "Blocked / Verification Required";
    } else if (website) {
      extractionStatus = "Maps + Website (No Email)";
    }

    const sourceRefs = {
      maps_listing_url: mapsUrl,
      ...(website ? { website_source_url: mapsRes.website ? mapsUrl : "Uploaded File" } : {}),
      ...(phoneSourceUrl ? { phone_source_url: phoneSourceUrl } : {}),
      ...(bestEmail?.sourceUrl ? { email_source_url: bestEmail.sourceUrl } : {}),
      ...(webRes.contactPageUrl ? { contact_page_url: webRes.contactPageUrl } : {}),
    };

    const reviewAnalysis = analyzeGoogleMapsReviewsHonest(mapsRes.rawReviews || [], {
      sourceUrl: mapsRes.reviewSourceUrl || mapsUrl,
      businessName: businessName || webRes.businessName || "",
      category: mapsRes.business_category || "",
      accessible: mapsRes.reviewsAccessible !== false,
      errorNote: mapsRes.reviewErrorNote || undefined,
    });

    const emailDraft = generatePersonalizedColdEmail({
      businessName: businessName || webRes.businessName || "",
      category: mapsRes.business_category || "",
      city: finalCity,
      stateRegion: finalState,
      country: finalCountry,
      website,
      websiteDomain,
      originalKeyword: item.original_keyword || "",
      reviewNegativeCount: reviewAnalysis.review_negative_count,
      reviewThemes: reviewAnalysis.review_themes,
      opportunityAnalysis: reviewAnalysis.opportunity_analysis,
    });

    const throttleTriggered = Boolean(
      webRes.blocked ||
      (webRes.note && /429|rate|too many requests|timed out|timeout/i.test(String(webRes.note)))
    );

    return {
      captchaPause: false,
      throttleTriggered,
      payload: {
        action: "save_result",
        batch_id: item.batch_id,
        item_id: item.id,
        google_maps_url: mapsUrl,
        job_status: "COMPLETED",
        maps_stage_status: "DONE",
        website_stage_status: webRes.stageStatus,
        business_name: businessName || webRes.businessName || "",
        phone: primaryPhone,
        normalized_phone: normPhone,
        phone_status: phoneStatus,
        phone_source_url: phoneSourceUrl,
        all_phones: allPhones,
        website,
        website_domain: websiteDomain,
        website_source_url: website ? (mapsRes.website ? mapsUrl : "Uploaded File") : "",
        address: finalAddress,
        city: finalCity,
        state_region: finalState,
        country: finalCountry,
        business_category: mapsRes.business_category || "",
        rating: mapsRes.rating ?? null,
        review_count: mapsRes.reviewCount ?? null,
        photo_url: mapsRes.photoUrl || "",
        email: bestEmail ? bestEmail.email : "",
        additional_emails: extraEmails,
        email_verification_status: bestEmail ? bestEmail.status : "Missing",
        email_syntax_valid: Boolean(bestEmail?.syntaxValid),
        email_domain: bestEmail ? bestEmail.domain : "",
        email_mx_checked: Boolean(bestEmail?.mxChecked),
        email_mx_valid: Boolean(bestEmail?.mxValid),
        email_source_url: bestEmail ? bestEmail.sourceUrl : "",
        contact_page_url: webRes.contactPageUrl || "",
        source_references: sourceRefs,
        extraction_status: extractionStatus,
        last_error: webRes.note || null,
        review_total_examined: reviewAnalysis.review_total_examined,
        review_negative_count: reviewAnalysis.review_negative_count,
        review_themes: reviewAnalysis.review_themes,
        review_problems: reviewAnalysis.review_problems,
        review_summary: reviewAnalysis.review_summary,
        review_confidence: reviewAnalysis.review_confidence,
        review_status: reviewAnalysis.review_status,
        review_evidence: reviewAnalysis.review_evidence,
        review_source_url: reviewAnalysis.review_source_url,
        opportunity_analysis: reviewAnalysis.opportunity_analysis,
        recommended_modules: reviewAnalysis.recommended_modules,
        personalized_subject: emailDraft.personalized_subject,
        personalized_body: emailDraft.personalized_body,
        personalization_confidence: emailDraft.personalization_confidence,
        email_uniqueness_hash: emailDraft.email_uniqueness_hash,
        subject_uniqueness_hash: emailDraft.subject_uniqueness_hash,
        subject_similarity_score: emailDraft.subject_similarity_score,
        body_similarity_score: emailDraft.body_similarity_score,
        uniqueness_status: emailDraft.uniqueness_status,
        generation_attempts: emailDraft.generation_attempts || 1,
      },
    };
  } catch (err) {
    const errMsg = err?.message || String(err);
    const shouldRetryLater = attempt <= maxRetries;
    return {
      captchaPause: false,
      payload: {
        action: "save_result",
        batch_id: item.batch_id,
        item_id: item.id,
        google_maps_url: mapsUrl,
        job_status: shouldRetryLater ? "PENDING" : "FAILED",
        maps_stage_status: "FAILED",
        website_stage_status: "PENDING",
        extraction_status: shouldRetryLater ? "Pending" : "Failed",
        last_error: errMsg.slice(0, 450),
      },
    };
  }
}

async function runEnrichmentAgent() {
  const chromeExe = findLocalChrome();
  if (!chromeExe) {
    console.error("ERROR: Could not find Chrome or Edge on this computer. Set CHROME_PATH env var.");
    process.exit(1);
  }

  const profileDir = path.join(__dirname, "chrome-profile-enrich");
  console.log(`[Enrichment Agent] Launching Chrome: ${chromeExe} (headless=${HEADLESS})`);
  console.log(`[Enrichment Agent] Studio API: ${API_BASE}`);

  const context = await chromium.launchPersistentContext(profileDir, {
    executablePath: chromeExe,
    headless: HEADLESS,
    viewport: { width: 1280, height: 860 },
    args: ["--disable-blink-features=AutomationControlled"],
  });

  const mainPage = context.pages()[0] || (await context.newPage());
  let running = true;

  context.on("close", () => {
    running = false;
    console.log("[Enrichment Agent] Chrome browser closed. Shutting down safely (all saved checkpoints intact in Neon).");
    process.exit(0);
  });

  await mainPage.goto("https://www.google.com/maps", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  console.log("[Enrichment Agent] Browser ready. Sending initial heartbeat...");

  let loggedConnected = false;
  let activeWorkersCount = 0;
  let currentBatchId = null;
  let adaptiveConcurrencyCap = 5;
  let consecutiveCleanBatches = 0;
  let extraBackoffMs = 0;

  // Periodic keepalive heartbeat every 60s ONLY while actively processing so idle Neon computes can auto-suspend
  const keepaliveTimer = setInterval(() => {
    if (!running || activeWorkersCount <= 0) return;
    void apiFetch("/api/admin/enrichment/agent", {
      method: "POST",
      body: JSON.stringify({
        action: "heartbeat",
        batch_id: currentBatchId || undefined,
        worker_status: "RUNNING",
        browser_ready: true,
        active_workers: activeWorkersCount,
      }),
    }).catch(() => {});
  }, 60000);

  const shutdownGracefully = async (reason) => {
    if (!running) return;
    running = false;
    clearInterval(keepaliveTimer);
    console.log(`[Enrichment Agent] ${reason}. Sending DISCONNECTED heartbeat...`);
    await apiFetch("/api/admin/enrichment/agent", {
      method: "POST",
      body: JSON.stringify({
        action: "heartbeat",
        batch_id: currentBatchId || undefined,
        worker_status: "DISCONNECTED",
        browser_ready: false,
        active_workers: 0,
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
      const qs = new URLSearchParams({
        worker_status: activeWorkersCount > 0 ? "RUNNING" : "CONNECTED",
        browser_ready: "true",
        active_workers: String(activeWorkersCount),
      });
      if (BATCH_FILTER) qs.set("batch_id", BATCH_FILTER);

      const poll = await apiFetch(`/api/admin/enrichment/agent?${qs.toString()}`);
      if (!poll.ok) {
        loggedConnected = false;
        errorStreak++;
        const isQuota = poll.status === 402 || poll.data?.code === "DB_QUOTA_EXCEEDED" || String(poll.data?.detail || "").toLowerCase().includes("quota");
        const retrySec = Number(poll.data?.retry_after_seconds || 0);
        const backoffMs = isQuota
          ? Math.max(60000, Math.min(300000, (retrySec > 0 ? retrySec : 120) * 1000))
          : Math.min(120000, 5000 * Math.pow(2, Math.min(5, errorStreak - 1)));
        console.error(`[Enrichment Agent] HTTP ${poll.status}${isQuota ? " (DB_QUOTA_EXCEEDED — pausing safely)" : ""}:`, poll.data?.detail || "", `Next retry in ${Math.round(backoffMs / 1000)}s`);
        if (poll.status === 401 || poll.status === 403) {
          console.error("[Enrichment Agent] Worker token rejected or revoked. Copy fresh Launch Command from Business Contact Enrichment Studio.");
        }
        await sleep(backoffMs);
        continue;
      }
      errorStreak = 0;

      if (!loggedConnected) {
        console.log("[Enrichment Agent] CONNECTED cleanly to Business Contact Enrichment Studio! Waiting for RUNNING batch...");
        loggedConnected = true;
      }

      if (!poll.data?.active || !poll.data?.batch) {
        await sleep(15000);
        continue;
      }

      const batch = poll.data.batch;
      currentBatchId = batch.id;
      const requestedConcurrency = Math.max(1, Math.min(5, Number(batch.concurrency_limit || 3)));
      const effectiveConcurrency = Math.max(1, Math.min(requestedConcurrency, adaptiveConcurrencyCap));
      const effectiveBatchConfig = {
        ...batch,
        delay_ms: Number(batch.delay_ms || 1500) + extraBackoffMs,
      };

      // Claim next chunk cleanly via FOR UPDATE SKIP LOCKED
      const claimRes = await apiFetch("/api/admin/enrichment/agent", {
        method: "POST",
        body: JSON.stringify({
          action: "claim_batch",
          batch_id: batch.id,
          worker_id: WORKER_ID,
          limit: effectiveConcurrency,
        }),
      });

      const items = claimRes.data?.items || [];
      if (!claimRes.ok || !claimRes.data?.active || items.length === 0) {
        await sleep(3000);
        continue;
      }

      // Ensure we have enough Chrome tabs for configured concurrency (up to 5 tabs max: Slow=1, Balanced=3, Fast=5)
      const pages = [mainPage];
      while (pages.length < Math.min(items.length, effectiveConcurrency)) {
        pages.push(await context.newPage());
      }

      activeWorkersCount = items.length;
      let captchaDetected = false;
      let batchThrottleHits = 0;

      await Promise.all(
        items.map(async (item, idx) => {
          const tab = pages[idx % pages.length];
          const out = await processSingleItem(tab, item, effectiveBatchConfig);
          if (out.captchaPause) {
            captchaDetected = true;
          }
          if (out.throttleTriggered) {
            batchThrottleHits++;
          }
          const saveRes = await apiFetch("/api/admin/enrichment/agent", {
            method: "POST",
            body: JSON.stringify(out.payload),
          });
          const p = out.payload;
          console.log(
            `  [Item #${item.id}] ${p.business_name || "(No Name)"} | Email: ${p.email || "-"} (${p.email_verification_status || "-"}) | Reviews: ${p.review_negative_count ?? 0}/${p.review_total_examined ?? 0} | [${p.extraction_status}]`
          );
          if (saveRes.data?.batch_status && saveRes.data.batch_status !== "RUNNING") {
            console.log(`[Enrichment Agent] Batch status changed to ${saveRes.data.batch_status}.`);
          }
        })
      );

      // Adaptive concurrency & backoff regulation (Step down toward 1 on throttling; recover gently when clean)
      if (batchThrottleHits >= 2) {
        consecutiveCleanBatches = 0;
        const prevCap = adaptiveConcurrencyCap;
        adaptiveConcurrencyCap = Math.max(1, adaptiveConcurrencyCap - 1);
        extraBackoffMs = Math.min(4000, extraBackoffMs + 800);
        if (adaptiveConcurrencyCap < prevCap) {
          console.warn(
            `[Enrichment Agent] Throttling detected (${batchThrottleHits} hits). Reducing effective concurrency ${prevCap} -> ${adaptiveConcurrencyCap} (+${extraBackoffMs}ms polite backoff).`
          );
          await apiFetch("/api/admin/enrichment/agent", {
            method: "POST",
            body: JSON.stringify({
              action: "heartbeat",
              batch_id: batch.id,
              worker_status: "RUNNING",
              browser_ready: true,
              active_workers: 0,
              effective_concurrency: adaptiveConcurrencyCap,
              auto_throttle_increment: 1,
            }),
          }).catch(() => {});
        }
      } else {
        consecutiveCleanBatches++;
        if (consecutiveCleanBatches >= 4 && (adaptiveConcurrencyCap < requestedConcurrency || extraBackoffMs > 0)) {
          adaptiveConcurrencyCap = Math.min(5, adaptiveConcurrencyCap + 1);
          extraBackoffMs = Math.max(0, extraBackoffMs - 400);
          consecutiveCleanBatches = 0;
          await apiFetch("/api/admin/enrichment/agent", {
            method: "POST",
            body: JSON.stringify({
              action: "heartbeat",
              batch_id: batch.id,
              worker_status: "RUNNING",
              browser_ready: true,
              active_workers: 0,
              effective_concurrency: Math.min(requestedConcurrency, adaptiveConcurrencyCap),
            }),
          }).catch(() => {});
        }
      }

      activeWorkersCount = 0;

      // Close extra worker tabs gently to keep memory crisp over 30,003+ URLs
      for (let i = 1; i < pages.length; i++) {
        await pages[i].close().catch(() => {});
      }

      if (captchaDetected) {
        console.warn("[Enrichment Agent] Google verification screen detected. Auto-pausing batch cleanly for manual check.");
        await apiFetch("/api/admin/enrichment/agent", {
          method: "POST",
          body: JSON.stringify({
            action: "heartbeat",
            batch_id: batch.id,
            worker_status: "CAPTCHA_PAUSED",
            browser_ready: true,
            active_workers: 0,
            error: "Google verification / CAPTCHA screen detected in Chrome. Batch paused safely.",
          }),
        });
        await sleep(10000);
      }
    } catch (e) {
      activeWorkersCount = 0;
      console.error("[Enrichment Agent] Loop error:", e?.message || e);
      await sleep(4000);
    }
  }
}

runEnrichmentAgent().catch((e) => {
  console.error("Fatal enrichment agent error:", e);
  process.exit(1);
});
