/**
 * USMAN AI GTM — Shared Website Research, Contact Extraction, Verification & Phone/Address Helpers
 *
 * Used identically by:
 * - local-maps-agent/enrichment-agent.js (Standalone Windows Local Chrome + Node Worker)
 * - Next.js server routes & automated QA suite (via lib/enrichment-website-researcher.ts)
 *
 * Strict accuracy & compliance guarantees:
 * - Zero fabricated/guessed emails, phones, websites, or addresses.
 * - Checks robots.txt politely before crawling subpages; stops immediately on 403/429/CAPTCHA.
 * - Real DNS MX + domain resolution verification without ever sending emails or SMTP probes.
 * - Source URL recorded for every extracted email, phone, and website.
 */
const dns = require("dns").promises;

const mxCache = new Map();
const MX_TTL_MS = 10 * 60 * 1000;
const robotsCache = new Map();
const ROBOTS_TTL_MS = 15 * 60 * 1000;

const BLOCKED_EMAIL_DOMAINS = new Set([
  "example.com", "example.org", "example.net", "domain.com", "yourdomain.com", "yoursite.com",
  "company.com", "mycompany.com", "site.com", "website.com", "email.com", "test.com", "sample.com",
  "sentry.io", "ingest.sentry.io", "wixpress.com", "wix.com", "squarespace.com", "shopify.com",
  "myshopify.com", "godaddy.com", "wordpress.org", "wordpress.com", "googleapis.com", "google.com",
  "gstatic.com", "googleusercontent.com", "googletagmanager.com", "cloudflare.com", "schema.org",
  "w3.org", "localhost", "127.0.0.1", "facebook.com", "instagram.com", "twitter.com", "x.com",
  "linkedin.com", "youtube.com", "tiktok.com", "yelp.com", "yellowpages.com", "bbb.org",
]);

const PLATFORM_OR_DIRECTORY_HOSTS = [
  "facebook.com", "instagram.com", "linkedin.com", "twitter.com", "x.com", "youtube.com",
  "tiktok.com", "pinterest.com", "yelp.com", "yellowpages.com", "bbb.org", "tripadvisor.com",
  "mapquest.com", "trustpilot.com", "google.com", "goo.gl", "maps.app.goo.gl", "linktr.ee",
  "wixsite.com", "business.site",
];

const DUMMY_EMAIL_LOCALS = new Set([
  "yourname", "username", "name", "email", "user", "test", "demo", "sample", "flast",
  "first.last", "first_last", "firstname.lastname", "fname.lname", "someone", "nobody",
  "noreply", "no-reply", "donotreply", "do-not-reply", "mailer-daemon", "postmaster",
]);

const INVALID_EMAIL_EXTENSIONS = [
  ".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif", ".ico", ".bmp",
  ".css", ".js", ".json", ".woff", ".woff2", ".ttf", ".eot", ".pdf", ".mp4", ".mp3", ".zip",
];

const PRIORITY_BUSINESS_LOCALS = [
  "info", "contact", "hello", "sales", "support", "office", "inquiries", "enquiries",
  "appointments", "booking", "bookings", "admin", "team", "service", "reception",
];

const COUNTRY_CALLING_CODES = {
  "united states": "1", "usa": "1", "us": "1",
  "canada": "1", "ca": "1",
  "united kingdom": "44", "uk": "44", "gb": "44", "great britain": "44",
  "pakistan": "92", "pk": "92",
  "australia": "61", "au": "61",
  "united arab emirates": "971", "uae": "971", "ae": "971",
  "saudi arabia": "966", "sa": "966", "ksa": "966",
  "india": "91", "in": "91",
  "germany": "49", "de": "49",
  "france": "33", "fr": "33",
  "spain": "34", "es": "34",
  "italy": "39", "it": "39",
  "netherlands": "31", "nl": "31",
  "turkey": "90", "tr": "90",
  "qatar": "974", "qa": "974",
  "kuwait": "965", "kw": "965",
  "singapore": "65", "sg": "65",
  "malaysia": "60", "my": "60",
  "new zealand": "64", "nz": "64",
  "ireland": "353", "ie": "353",
};

function unwrapRedirectUrl(rawUrl) {
  const val = String(rawUrl || "").trim();
  if (!val) return "";
  try {
    const u = new URL(val);
    if (u.hostname.includes("google.") && u.pathname === "/url") {
      const target = u.searchParams.get("q") || u.searchParams.get("url");
      if (target && /^https?:\/\//i.test(target)) return target.trim();
    }
    return u.toString();
  } catch {
    return val;
  }
}

function cleanDomain(rawUrl) {
  const unwrapped = unwrapRedirectUrl(rawUrl);
  if (!unwrapped) return "";
  try {
    const u = new URL(unwrapped.startsWith("http") ? unwrapped : `https://${unwrapped}`);
    return u.hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

function isSocialOrDirectoryHost(domain) {
  const d = String(domain || "").toLowerCase();
  if (!d) return false;
  return PLATFORM_OR_DIRECTORY_HOSTS.some((p) => d === p || d.endsWith("." + p));
}

function validateEmailSyntax(rawEmail) {
  if (!rawEmail || typeof rawEmail !== "string") return false;
  const clean = rawEmail.trim().toLowerCase();
  if (clean.length < 5 || clean.length > 254) return false;
  const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
  if (!emailRegex.test(clean)) return false;

  const [localPart, domainPart] = clean.split("@");
  if (!localPart || !domainPart) return false;
  if (INVALID_EMAIL_EXTENSIONS.some((ext) => clean.endsWith(ext) || domainPart.endsWith(ext))) return false;
  if (BLOCKED_EMAIL_DOMAINS.has(domainPart)) return false;
  for (const blocked of BLOCKED_EMAIL_DOMAINS) {
    if (domainPart.endsWith("." + blocked)) return false;
  }
  if (DUMMY_EMAIL_LOCALS.has(localPart)) return false;
  // Reject obvious hex-hash sentry/build IDs (e.g. a1b2c3d4e5f6a7b8c9d0@...)
  if (/^[a-f0-9]{16,}$/i.test(localPart)) return false;
  const tld = domainPart.split(".").pop();
  if (!tld || tld.length < 2 || tld.length > 16 || /\d/.test(tld)) return false;
  return true;
}

async function checkDomainMxHonest(domain, timeoutMs = 4000) {
  const clean = String(domain || "").trim().toLowerCase();
  if (!clean || !clean.includes(".")) {
    return { checked: true, domainResolvable: false, mxValid: false, mxHosts: [], state: "MISSING" };
  }
  const cached = mxCache.get(clean);
  if (cached && Date.now() - cached.ts < MX_TTL_MS) {
    return cached.data;
  }

  let data = { checked: false, domainResolvable: false, mxValid: false, mxHosts: [], state: "TIMEOUT" };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const mxPromise = dns.resolveMx(clean);
      const records = await Promise.race([
        mxPromise,
        new Promise((_, rej) => setTimeout(() => rej(new Error("MX_TIMEOUT")), timeoutMs)),
      ]);
      const hosts = Array.isArray(records)
        ? records.filter((r) => r && r.exchange).map((r) => String(r.exchange).toLowerCase())
        : [];
      data = {
        checked: true,
        domainResolvable: hosts.length > 0,
        mxValid: hosts.length > 0,
        mxHosts: hosts.slice(0, 3),
        state: hosts.length > 0 ? "FOUND" : "MISSING",
      };
      break;
    } catch (err) {
      const code = String(err?.code || "").toUpperCase();
      if (err?.message === "MX_TIMEOUT" || code === "ETIMEOUT" || code === "EAI_AGAIN") {
        data = { checked: false, domainResolvable: false, mxValid: false, mxHosts: [], state: "TIMEOUT" };
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 200));
          continue;
        }
      } else {
        // Check if domain at least has an A record (domain available, no MX configured)
        let hasA = false;
        try {
          const aRes = await Promise.race([
            dns.resolve4(clean),
            new Promise((_, rej) => setTimeout(() => rej(new Error("A_TIMEOUT")), 1500)),
          ]);
          hasA = Array.isArray(aRes) && aRes.length > 0;
        } catch {}
        data = { checked: true, domainResolvable: hasA, mxValid: false, mxHosts: [], state: "MISSING" };
        break;
      }
    }
  }

  // Cache definitive results or brief negative cache on timeout
  if (data.checked) {
    if (mxCache.size > 1000) {
      mxCache.delete(mxCache.keys().next().value);
    }
    mxCache.set(clean, { data, ts: Date.now() });
  }
  return data;
}

async function verifyBusinessEmailHonest(rawEmail, sourceUrl = "", options = { resolveMx: true }) {
  const email = String(rawEmail || "").replace(/^mailto:/i, "").split("?")[0].trim().toLowerCase();
  if (!email) {
    return {
      email: "",
      status: "Missing",
      syntaxValid: false,
      domain: "",
      domainResolvable: false,
      mxChecked: false,
      mxValid: false,
      mxHosts: [],
    };
  }

  if (!validateEmailSyntax(email)) {
    return {
      email: "",
      status: "Invalid",
      syntaxValid: false,
      domain: email.split("@")[1] || "",
      domainResolvable: false,
      mxChecked: false,
      mxValid: false,
      mxHosts: [],
    };
  }

  const domain = email.split("@")[1];
  if (options?.resolveMx === false) {
    return {
      email,
      status: sourceUrl ? "Source-confirmed" : "Syntax-valid",
      syntaxValid: true,
      domain,
      domainResolvable: false,
      mxChecked: false,
      mxValid: false,
      mxHosts: [],
    };
  }

  const mx = await checkDomainMxHonest(domain);
  let status = "Unverified";
  if (mx.mxValid) {
    status = "Domain/MX-checked";
  } else if (!mx.checked) {
    status = sourceUrl ? "Source-confirmed" : "Syntax-valid";
  } else {
    status = "Unverified";
  }

  return {
    email,
    status,
    syntaxValid: true,
    domain,
    domainResolvable: mx.domainResolvable || mx.mxValid,
    mxChecked: mx.checked,
    mxValid: mx.mxValid,
    mxHosts: mx.mxHosts,
  };
}

/**
 * Normalizes a genuinely discovered phone number into international format ONLY when
 * an explicit `+` / `00` country prefix OR a confirmed country hint is known.
 * Never fabricates a wrong default country code when country is unknown.
 */
function normalizeBusinessPhoneHonest(rawPhone, countryHint = "", sourceUrl = "") {
  const raw = String(rawPhone || "").replace(/^(?:Phone|Tel|Call(?:\s+phone\s+number)?)\s*:\s*/i, "").split(/[\r\n]+/)[0].trim();
  if (!raw || ["not found", "not listed", "none", "n/a"].includes(raw.toLowerCase())) {
    return { raw: "", normalized: "", status: "Missing", sourceUrl: "" };
  }

  const cleaned = raw.replace(/[^0-9+]/g, "");
  const rawDigits = raw.replace(/\D/g, "");
  if (rawDigits.length < 7 || rawDigits.length > 15) {
    return { raw, normalized: "", status: "Unverified", sourceUrl };
  }

  let normalized = "";
  let code = "";
  if (countryHint) {
    const low = String(countryHint).trim().toLowerCase();
    code = COUNTRY_CALLING_CODES[low] || "";
    if (!code) {
      for (const [k, v] of Object.entries(COUNTRY_CALLING_CODES)) {
        if (low === k || low.endsWith(" " + k) || low.includes(", " + k)) {
          code = v;
          break;
        }
      }
    }
  }

  if (cleaned.startsWith("+")) {
    normalized = `+${cleaned.slice(1).replace(/\D/g, "")}`;
  } else if (cleaned.startsWith("00")) {
    normalized = `+${cleaned.slice(2).replace(/\D/g, "")}`;
  } else if (code) {
    if (rawDigits.startsWith(code) && rawDigits.length >= 10) {
      normalized = `+${rawDigits}`;
    } else if (rawDigits.startsWith("0") && rawDigits.length >= 10 && rawDigits.length <= 12) {
      normalized = `+${code}${rawDigits.slice(1)}`;
    } else if (rawDigits.length === 10 && (code === "1" || code === "92" || code === "91" || code === "61" || code === "44")) {
      normalized = `+${code}${rawDigits}`;
    } else if (rawDigits.length === 9 && (code === "971" || code === "966" || code === "61")) {
      normalized = `+${code}${rawDigits}`;
    }
  }

  const normDigits = normalized.replace(/\D/g, "");
  if (normDigits.length < 8 || normDigits.length > 15) {
    normalized = "";
  }

  const status = sourceUrl
    ? normalized ? "Source-confirmed" : "Found"
    : normalized ? "Format Valid" : "Found";

  return { raw, normalized, status, sourceUrl };
}

/**
 * Parses Google Maps or website formatted address into city / state / country ONLY when clearly present.
 */
function parseStructuredAddress(rawAddress) {
  const addr = String(rawAddress || "").replace(/^Address\s*:\s*/i, "").trim();
  if (!addr) return { address: "", city: "", state_region: "", country: "" };

  const parts = addr.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) {
    return { address: addr, city: "", state_region: "", country: "" };
  }

  let country = "";
  let state_region = "";
  let city = "";

  const last = parts[parts.length - 1];
  // Country is usually last comma-separated segment if it contains letters (not purely ZIP code)
  if (/[a-zA-Z]{2,}/.test(last) && !/^\d+$/.test(last)) {
    country = last;
  }

  if (parts.length >= 3) {
    const regionSeg = parts[parts.length - 2];
    const usCaMatch = regionSeg.match(/^([A-Z]{2})(?:\s+[A-Z0-9-]{3,10})?$/);
    if (usCaMatch) {
      state_region = usCaMatch[1];
      city = parts[parts.length - 3].replace(/\d{4,}/g, "").trim();
    } else {
      // UK style "London W1B 2EL, UK" or "Lahore 54000, Pakistan"
      const cityPostal = regionSeg.replace(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/gi, "").replace(/\b\d{4,6}\b/g, "").trim();
      if (parts.length >= 4 && cityPostal.length <= 28) {
        state_region = cityPostal;
        city = parts[parts.length - 3].replace(/\b\d{4,6}\b/g, "").trim();
      } else {
        city = cityPostal;
      }
    }
  } else if (parts.length === 2 && country) {
    city = parts[0].replace(/\b\d{4,6}\b/g, "").trim();
  }

  return { address: addr, city, state_region, country };
}

function decodeHtmlEntities(s) {
  return String(s || "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#64;|&commat;|&#x40;/gi, "@")
    .replace(/&#43;/gi, "+")
    .replace(/&nbsp;/gi, " ");
}

function stripNonVisibleHtml(html) {
  return decodeHtmlEntities(html)
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ");
}

function collectJsonLdEntities(node, out) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdEntities(item, out);
    return;
  }
  if (node.email && typeof node.email === "string") {
    out.emails.push(node.email.trim());
  }
  if (node.telephone && typeof node.telephone === "string") {
    out.phones.push(node.telephone.trim());
  }
  if (!out.businessName && typeof node.name === "string" && node["@type"] && String(node["@type"]).match(/Organization|LocalBusiness|Store|Clinic|Agency|Service/i)) {
    out.businessName = node.name.trim();
  }
  if (!out.addressObj && node.address && typeof node.address === "object") {
    out.addressObj = node.address;
  }
  for (const val of Object.values(node)) {
    if (val && typeof val === "object") collectJsonLdEntities(val, out);
  }
}

function extractContactsFromHtmlPage(html, pageUrl, countryHint = "") {
  const emails = new Map(); // email -> priority score
  const phones = new Map(); // rawPhone -> { raw, normalized, status }
  let jsonLdName = "";
  let jsonLdAddress = "";

  const addEmail = (raw, scoreBonus = 0) => {
    const clean = String(raw || "").replace(/^mailto:/i, "").split("?")[0].trim().toLowerCase();
    if (!validateEmailSyntax(clean)) return;
    const [local] = clean.split("@");
    let score = 10 + scoreBonus;
    if (PRIORITY_BUSINESS_LOCALS.includes(local)) score += 15;
    const prev = emails.get(clean) || 0;
    if (score > prev) emails.set(clean, score);
  };

  // 1. JSON-LD structured data
  const jsonLdBlocks = html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (const block of jsonLdBlocks) {
    const inner = block.replace(/^<script[^>]*>/i, "").replace(/<\/script>$/i, "").trim();
    try {
      const parsed = JSON.parse(inner);
      const col = { emails: [], phones: [], businessName: "", addressObj: null };
      collectJsonLdEntities(parsed, col);
      for (const em of col.emails) addEmail(em, 25);
      for (const ph of col.phones) {
        const norm = normalizeBusinessPhoneHonest(ph, countryHint, pageUrl);
        if (norm.raw && norm.status !== "Missing" && norm.status !== "Unverified") {
          phones.set(norm.normalized || norm.raw, norm);
        }
      }
      if (!jsonLdName && col.businessName) jsonLdName = col.businessName;
      if (!jsonLdAddress && col.addressObj) {
        const a = col.addressObj;
        const joined = [a.streetAddress, a.addressLocality, a.addressRegion, a.postalCode, typeof a.addressCountry === "string" ? a.addressCountry : a.addressCountry?.name]
          .filter(Boolean)
          .join(", ");
        if (joined) jsonLdAddress = joined;
      }
    } catch {}
  }

  // 2. Explicit mailto: links
  const mailtos = html.match(/href=["']mailto:([^"'>\s]+)/gi) || [];
  for (const m of mailtos) {
    const target = decodeURIComponent(m.replace(/^href=["']mailto:/i, ""));
    addEmail(target, 30);
  }

  // 3. Explicit tel: links
  const tels = html.match(/href=["']tel:([^"'>\s]+)/gi) || [];
  for (const t of tels) {
    const rawTel = decodeURIComponent(t.replace(/^href=["']tel:/i, ""));
    const norm = normalizeBusinessPhoneHonest(rawTel, countryHint, pageUrl);
    if (norm.raw && norm.status !== "Missing" && norm.status !== "Unverified") {
      phones.set(norm.normalized || norm.raw, norm);
    }
  }

  // 4. Visible text scan (scripts/styles stripped first so asset/JS tokens never leak)
  const visibleHtml = stripNonVisibleHtml(html);
  const plainText = visibleHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const textEmails = plainText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,16}/g) || [];
  for (const em of textEmails) addEmail(em, 5);

  const phoneRegex = /(?:\+\d{1,3}[-.\s]?|\(\d{2,4}\)[-.\s]?)\d{2,4}[-.\s]?\d{3,4}(?:[-.\s]?\d{2,4})?|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/g;
  const textPhones = plainText.match(phoneRegex) || [];
  for (const tp of textPhones) {
    if (/^(19|20)\d{2}[-.\s]/.test(tp.trim())) continue;
    const norm = normalizeBusinessPhoneHonest(tp, countryHint, pageUrl);
    if (norm.raw && norm.status !== "Missing" && norm.status !== "Unverified") {
      if (!phones.has(norm.normalized || norm.raw)) {
        phones.set(norm.normalized || norm.raw, norm);
      }
    }
  }

  return {
    emails: Array.from(emails.entries()).map(([email, score]) => ({ email, score, sourceUrl: pageUrl })),
    phones: Array.from(phones.values()),
    jsonLdName,
    jsonLdAddress,
  };
}

function discoverRelevantWebsiteLinks(html, baseUrl, ownedDomain) {
  const found = [];
  const seen = new Set();
  const linkRegex = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = linkRegex.exec(html)) !== null) {
    const rawHref = decodeHtmlEntities(match[1]).trim();
    const anchorText = match[2].replace(/<[^>]+>/g, " ").toLowerCase().trim();
    if (!rawHref || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:") || rawHref.startsWith("javascript:")) continue;
    let abs;
    try {
      abs = new URL(rawHref, baseUrl);
    } catch {
      continue;
    }
    if (abs.protocol !== "http:" && abs.protocol !== "https:") continue;
    const host = abs.hostname.replace(/^www\./i, "").toLowerCase();
    if (host !== ownedDomain) continue;

    const pathLower = abs.pathname.toLowerCase();
    const combined = `${pathLower} ${anchorText}`;
    let priority = 0;
    if (/\b(contact|contact-us|contactus|get-in-touch|reach-us|kontakt|impressum)\b/.test(combined)) {
      priority = 100;
    } else if (/\b(about|about-us|company|who-we-are|team|offices|locations)\b/.test(combined)) {
      priority = 60;
    } else if (/\b(support|help|sales)\b/.test(combined)) {
      priority = 40;
    }
    if (priority > 0) {
      abs.hash = "";
      const urlStr = abs.toString();
      if (!seen.has(urlStr)) {
        seen.add(urlStr);
        found.push({ url: urlStr, priority, isContact: priority >= 100 });
      }
    }
  }
  found.sort((a, b) => b.priority - a.priority);
  return found;
}

async function fetchRobotsPolicy(origin) {
  const cached = robotsCache.get(origin);
  if (cached && Date.now() - cached.ts < ROBOTS_TTL_MS) return cached.rules;

  const rules = { disallowAll: false, disallows: [] };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    const res = await fetch(`${origin}/robots.txt`, {
      signal: controller.signal,
      headers: { "User-Agent": "UsmanAIGTM-BusinessResearch/1.0" },
    });
    clearTimeout(timer);
    if (res.ok) {
      const txt = (await res.text()).slice(0, 65000);
      let inWildcard = false;
      for (const rawLine of txt.split(/\r?\n/)) {
        const line = rawLine.split("#")[0].trim();
        if (!line) continue;
        const lower = line.toLowerCase();
        if (lower.startsWith("user-agent:")) {
          const ua = line.slice(11).trim();
          inWildcard = ua === "*";
        } else if (inWildcard && lower.startsWith("disallow:")) {
          const p = line.slice(9).trim();
          if (p === "/") rules.disallowAll = true;
          else if (p) rules.disallows.push(p);
        }
      }
    }
  } catch {}

  if (robotsCache.size > 500) robotsCache.delete(robotsCache.keys().next().value);
  robotsCache.set(origin, { rules, ts: Date.now() });
  return rules;
}

function isPathDisallowedByRobots(urlStr, rules) {
  if (!rules) return false;
  if (rules.disallowAll) return true;
  try {
    const u = new URL(urlStr);
    return rules.disallows.some((d) => u.pathname.startsWith(d));
  } catch {
    return false;
  }
}

function detectAntiBotOrCaptchaHtml(status, html, finalUrl) {
  if (status === 403 || status === 429) {
    return `HTTP ${status} access restriction / rate-limit`;
  }
  const low = String(html || "").slice(0, 20000).toLowerCase();
  const uLow = String(finalUrl || "").toLowerCase();
  if (uLow.includes("/sorry/") || uLow.includes("cdn-cgi/challenge")) {
    return "Anti-bot challenge detected";
  }
  if (
    (status === 503 && low.includes("cloudflare")) ||
    low.includes("cf-browser-verification") ||
    low.includes("challenges.cloudflare.com") ||
    (low.includes("just a moment...") && low.includes("cloudflare")) ||
    low.includes("verify you are human")
  ) {
    return "CAPTCHA or Cloudflare human verification required";
  }
  return null;
}

async function fetchPublicPageHtml(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; UsmanAIGTM-BusinessEnrichment/1.0; +https://lead-scraper-mxs5.vercel.app)",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    clearTimeout(timer);
    const contentType = String(res.headers.get("content-type") || "").toLowerCase();
    const rawHtml = contentType.includes("text/") || contentType.includes("xhtml") || contentType === ""
      ? (await res.text()).slice(0, 350000)
      : "";
    const blockReason = detectAntiBotOrCaptchaHtml(res.status, rawHtml, res.url || url);
    if (blockReason) {
      return { ok: false, blocked: true, status: res.status, blockReason, finalUrl: res.url || url };
    }
    if (!res.ok) {
      return { ok: false, blocked: false, status: res.status, finalUrl: res.url || url };
    }
    return { ok: true, blocked: false, status: res.status, finalUrl: res.url || url, html: rawHtml };
  } catch (err) {
    clearTimeout(timer);
    return { ok: false, blocked: false, error: err?.name === "AbortError" ? "Request timeout" : (err?.message || "Fetch error") };
  }
}

/**
 * Researches a business's official website legitimately:
 * - Respects robots.txt and stops immediately on HTTP 403/429/CAPTCHA.
 * - Visits homepage + discovered Contact / About / Footer links.
 * - Ranks same-domain business emails above third-party free domains, never inventing emails.
 * - Performs real DNS MX check on the best discovered emails.
 */
async function researchOfficialWebsite(rawWebsiteUrl, options = {}) {
  const unwrapped = unwrapRedirectUrl(rawWebsiteUrl);
  const ownedDomain = cleanDomain(unwrapped);
  if (!unwrapped || !ownedDomain) {
    return { stageStatus: "NO_WEBSITE", emails: [], phones: [], contactPageUrl: "", businessName: "", address: "" };
  }

  if (isSocialOrDirectoryHost(ownedDomain)) {
    return {
      stageStatus: "SKIPPED_PLATFORM",
      note: `Website URL belongs to external platform "${ownedDomain}". Skipped subpage crawl.`,
      emails: [],
      phones: [],
      contactPageUrl: "",
      businessName: "",
      address: "",
    };
  }

  let startUrl = unwrapped;
  if (!/^https?:\/\//i.test(startUrl)) startUrl = `https://${startUrl}`;
  let origin;
  try {
    origin = new URL(startUrl).origin;
  } catch {
    return { stageStatus: "FAILED", note: "Invalid website URL", emails: [], phones: [], contactPageUrl: "", businessName: "", address: "" };
  }

  // Respect robots.txt
  const robots = await fetchRobotsPolicy(origin);
  if (robots.disallowAll) {
    return {
      stageStatus: "BLOCKED",
      blocked: true,
      note: "Website robots.txt disallows automated crawling (Disallow: /)",
      emails: [],
      phones: [],
      contactPageUrl: "",
      businessName: "",
      address: "",
    };
  }

  const visited = new Set();
  const allEmailMap = new Map(); // email -> { email, score, sourceUrl }
  const allPhoneMap = new Map(); // key -> { raw, normalized, status, sourceUrl }
  let contactPageUrl = "";
  let websiteBusinessName = "";
  let websiteAddress = "";
  let blockedReason = "";
  let anySuccess = false;
  let lastError = "";

  const mergePageResult = (pageRes, pageUrl) => {
    const ext = extractContactsFromHtmlPage(pageRes.html, pageUrl, options.countryHint || "");
    for (const em of ext.emails) {
      const dom = em.email.split("@")[1];
      const domainBonus = dom === ownedDomain || dom.endsWith("." + ownedDomain) ? 50 : 0;
      const contactPageBonus = /contact|reach|get-in-touch/i.test(pageUrl) ? 15 : 0;
      const total = em.score + domainBonus + contactPageBonus;
      const existing = allEmailMap.get(em.email);
      if (!existing || total > existing.score) {
        allEmailMap.set(em.email, { email: em.email, score: total, sourceUrl: pageUrl });
      }
    }
    for (const ph of ext.phones) {
      const key = ph.normalized || ph.raw;
      if (!allPhoneMap.has(key)) allPhoneMap.set(key, ph);
    }
    if (!websiteBusinessName && ext.jsonLdName) websiteBusinessName = ext.jsonLdName;
    if (!websiteAddress && ext.jsonLdAddress) websiteAddress = ext.jsonLdAddress;
  };

  // 1. Homepage (and start URL if deeper path)
  const firstTargets = [startUrl];
  if (startUrl !== origin && startUrl !== `${origin}/`) firstTargets.push(`${origin}/`);

  let discoveredLinks = [];
  for (const target of firstTargets) {
    if (visited.has(target) || isPathDisallowedByRobots(target, robots)) continue;
    visited.add(target);
    const page = await fetchPublicPageHtml(target, options.timeoutMs || 8000);
    if (page.blocked) {
      blockedReason = page.blockReason || "Access blocked";
      break;
    }
    if (page.ok) {
      anySuccess = true;
      const finalUrl = page.finalUrl || target;
      mergePageResult(page, finalUrl);
      const links = discoverRelevantWebsiteLinks(page.html, finalUrl, ownedDomain);
      discoveredLinks.push(...links);
    } else if (page.error) {
      lastError = page.error;
    }
  }

  if (blockedReason) {
    return {
      stageStatus: "BLOCKED",
      blocked: true,
      note: blockedReason,
      emails: [],
      phones: Array.from(allPhoneMap.values()),
      contactPageUrl,
      businessName: websiteBusinessName,
      address: websiteAddress,
    };
  }

  // 2. Prioritize discovered Contact / About links + common Contact paths
  const candidateSubpages = [];
  for (const l of discoveredLinks) {
    if (!contactPageUrl && l.isContact) contactPageUrl = l.url;
    if (!visited.has(l.url)) candidateSubpages.push(l.url);
  }
  for (const slug of ["/contact", "/contact-us", "/about", "/about-us", "/pages/contact-us"]) {
    const u = `${origin}${slug}`;
    if (!visited.has(u) && !candidateSubpages.includes(u)) candidateSubpages.push(u);
  }

  const maxSubpages = Number(options.maxSubpages || 4);
  let checkedSubpages = 0;
  for (const subUrl of candidateSubpages) {
    if (checkedSubpages >= maxSubpages) break;
    if (visited.has(subUrl) || isPathDisallowedByRobots(subUrl, robots)) continue;
    visited.add(subUrl);
    checkedSubpages++;
    const page = await fetchPublicPageHtml(subUrl, options.timeoutMs || 7000);
    if (page.blocked) {
      blockedReason = page.blockReason || "Access blocked on subpage";
      break; // Stop immediately on rate limit / CAPTCHA
    }
    if (page.ok) {
      anySuccess = true;
      const finalUrl = page.finalUrl || subUrl;
      if (!contactPageUrl && /contact|reach|get-in-touch/i.test(finalUrl)) {
        contactPageUrl = finalUrl;
      }
      mergePageResult(page, finalUrl);
    }
    // Gentle delay between same-host subpages
    await new Promise((r) => setTimeout(r, 250));
  }

  // Verify ranked discovered emails with real DNS MX lookup
  const rankedRaw = Array.from(allEmailMap.values()).sort((a, b) => b.score - a.score);
  const verifiedEmails = [];
  for (const item of rankedRaw.slice(0, 6)) {
    const v = await verifyBusinessEmailHonest(item.email, item.sourceUrl, {
      resolveMx: options.resolveMx !== false,
    });
    if (v.email && v.syntaxValid) {
      verifiedEmails.push({
        email: v.email,
        status: v.status,
        syntaxValid: v.syntaxValid,
        domain: v.domain,
        domainResolvable: v.domainResolvable,
        mxChecked: v.mxChecked,
        mxValid: v.mxValid,
        sourceUrl: item.sourceUrl,
      });
    }
  }

  return {
    stageStatus: blockedReason && !anySuccess ? "BLOCKED" : anySuccess ? "DONE" : "FAILED",
    blocked: Boolean(blockedReason && !anySuccess),
    note: blockedReason || lastError || "",
    emails: verifiedEmails,
    phones: Array.from(allPhoneMap.values()),
    contactPageUrl,
    businessName: websiteBusinessName,
    address: websiteAddress,
  };
}

module.exports = {
  unwrapRedirectUrl,
  cleanDomain,
  isSocialOrDirectoryHost,
  validateEmailSyntax,
  checkDomainMxHonest,
  verifyBusinessEmailHonest,
  normalizeBusinessPhoneHonest,
  parseStructuredAddress,
  extractContactsFromHtmlPage,
  discoverRelevantWebsiteLinks,
  researchOfficialWebsite,
};
