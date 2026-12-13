import * as XLSX from "xlsx";
import { parseColdEmailCsv } from "@/lib/cold-csv";
import { executeMultiProviderSearch, UnifiedSearchOrganicResult } from "@/lib/search-providers";
import { resolveProviderKey, recordProviderHealth } from "@/lib/provider-credentials";
import { cleanDomain, isSocialOrDirectoryHost } from "@/lib/enrichment-website-researcher";
import { checkDomainMxStatus } from "@/lib/contact-verification";
import { validateEmailSyntax, normalizeEmail } from "@/lib/lead-quality-engine";
import { extractSourceBackedEmailsFromHtml, DISPOSABLE_EMAIL_DOMAINS, STRICT_ROLE_BASED_LOCALS } from "@/lib/strict-email-engine";
import { sanitizeSnippet } from "@/lib/enrichment-intelligence";
import { assertSafeOutboundHttpUrl } from "@/lib/workflow-engine";

export const LINKEDIN_COMPLIANCE_NOTICE =
  "Platform-Compliant Indexing Mode: Queries configured authorized search providers (e.g., site:linkedin.com/in/) and official company websites. Never logs into LinkedIn, bypasses CAPTCHAs, or guesses emails. Search index coverage depends on search engine indexing and API limits.";

const FREE_PERSONAL_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.uk",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "gmx.com",
  "zoho.com",
]);

export interface NormalizedLinkedInUrl {
  valid: boolean;
  rawUrl: string;
  canonicalUrl: string;
  normalizedKey: string;
  slug: string;
  reason?: string;
}

/**
 * Normalizes public LinkedIn personal profile URLs (`linkedin.com/in/<slug>`),
 * stripping regional subdomains, query parameters, and trailing clutter,
 * and rejects non-profile LinkedIn routes (/company/, /jobs/, /posts/, /dir/, etc.).
 */
export function normalizeLinkedInProfileUrl(rawInput: string): NormalizedLinkedInUrl {
  const rawUrl = String(rawInput || "").trim();
  if (!rawUrl) {
    return { valid: false, rawUrl, canonicalUrl: "", normalizedKey: "", slug: "", reason: "Empty URL" };
  }

  let candidate = rawUrl;
  if (!/^https?:\/\//i.test(candidate)) {
    if (candidate.toLowerCase().includes("linkedin.com/")) {
      candidate = `https://${candidate.replace(/^\/+/, "")}`;
    } else {
      return { valid: false, rawUrl, canonicalUrl: "", normalizedKey: "", slug: "", reason: "Not a LinkedIn URL" };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { valid: false, rawUrl, canonicalUrl: "", normalizedKey: "", slug: "", reason: "Malformed URL syntax" };
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== "linkedin.com" && !host.endsWith(".linkedin.com")) {
    return { valid: false, rawUrl, canonicalUrl: "", normalizedKey: "", slug: "", reason: "Host is not linkedin.com" };
  }

  const pathClean = parsed.pathname.replace(/\/+$/, "");
  const parts = pathClean.split("/").filter(Boolean);
  if (parts.length < 2 || parts[0].toLowerCase() !== "in") {
    return {
      valid: false,
      rawUrl,
      canonicalUrl: "",
      normalizedKey: "",
      slug: "",
      reason: "Only individual profile URLs (/in/<slug>) are supported; company/job/directory pages excluded.",
    };
  }

  let slug = decodeURIComponent(parts[1] || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._%-]/g, "");
  if (!slug || slug === "dir" || slug === "pub" || slug.length < 2) {
    return { valid: false, rawUrl, canonicalUrl: "", normalizedKey: "", slug: "", reason: "Invalid LinkedIn profile slug" };
  }

  const canonicalUrl = `https://www.linkedin.com/in/${slug}`;
  const normalizedKey = `linkedin.com/in/${slug}`;
  return {
    valid: true,
    rawUrl,
    canonicalUrl,
    normalizedKey,
    slug,
  };
}

export interface ParsedLinkedInKeywordEntry {
  rowNumber: number;
  keyword: string;
  maxResults: number;
  valid: boolean;
  error?: string;
}

export function parseLinkedInKeywordLines(rawText: string, defaultMaxResults = 15): {
  totalRows: number;
  validRows: ParsedLinkedInKeywordEntry[];
  duplicateRows: ParsedLinkedInKeywordEntry[];
  invalidRows: ParsedLinkedInKeywordEntry[];
} {
  const lines = String(rawText || "").split(/\r?\n/);
  const seen = new Set<string>();
  const validRows: ParsedLinkedInKeywordEntry[] = [];
  const duplicateRows: ParsedLinkedInKeywordEntry[] = [];
  const invalidRows: ParsedLinkedInKeywordEntry[] = [];
  let totalRows = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    totalRows++;
    if (line.length < 2 || line.length > 220 || /[<>]/.test(line)) {
      invalidRows.push({
        rowNumber: i + 1,
        keyword: line.slice(0, 100),
        maxResults: defaultMaxResults,
        valid: false,
        error: line.length < 2 ? "Keyword too short (min 2 chars)" : "Keyword exceeds length or contains invalid characters",
      });
      continue;
    }
    const low = line.toLowerCase().replace(/\s+/g, " ");
    if (seen.has(low)) {
      duplicateRows.push({
        rowNumber: i + 1,
        keyword: line,
        maxResults: defaultMaxResults,
        valid: false,
        error: "Duplicate keyword in batch",
      });
      continue;
    }
    seen.add(low);
    validRows.push({
      rowNumber: i + 1,
      keyword: line.replace(/\s+/g, " "),
      maxResults: Math.max(5, Math.min(50, Number(defaultMaxResults) || 15)),
      valid: true,
    });
  }
  return { totalRows, validRows, duplicateRows, invalidRows };
}

/**
 * Validates CSV / XLSX / TXT keyword files strictly checking the required `Keyword` column header
 * on spreadsheet files (CSV / XLSX), removing duplicates while reporting exact row numbers.
 */
export function parseLinkedInKeywordFileBuffer(params: {
  fileName: string;
  buffer: Buffer | Uint8Array;
  defaultMaxResults?: number;
}): {
  ok: boolean;
  headerError?: string;
  totalRows: number;
  validRows: ParsedLinkedInKeywordEntry[];
  duplicateRows: ParsedLinkedInKeywordEntry[];
  invalidRows: ParsedLinkedInKeywordEntry[];
} {
  const lowerName = String(params.fileName || "").toLowerCase();
  const defMax = Math.max(5, Math.min(50, Number(params.defaultMaxResults || 15)));

  if (lowerName.endsWith(".txt")) {
    const txt = Buffer.from(params.buffer).toString("utf8");
    return { ok: true, ...parseLinkedInKeywordLines(txt, defMax) };
  }

  let matrix: string[][] = [];
  if (lowerName.endsWith(".csv")) {
    matrix = parseColdEmailCsv(Buffer.from(params.buffer).toString("utf8"));
  } else if (lowerName.endsWith(".xlsx") || lowerName.endsWith(".xls")) {
    const wb = XLSX.read(params.buffer, { type: "buffer" });
    const first = wb.SheetNames[0];
    if (!first) {
      return { ok: false, headerError: "Workbook has no sheets.", totalRows: 0, validRows: [], duplicateRows: [], invalidRows: [] };
    }
    matrix = XLSX.utils
      .sheet_to_json<any[]>(wb.Sheets[first], { header: 1, defval: "" })
      .map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? "")) : []));
  } else {
    return {
      ok: false,
      headerError: "Unsupported file type. Upload a .csv, .xlsx, or .txt keyword file.",
      totalRows: 0,
      validRows: [],
      duplicateRows: [],
      invalidRows: [],
    };
  }

  if (matrix.length === 0) {
    return { ok: false, headerError: "Uploaded file is empty.", totalRows: 0, validRows: [], duplicateRows: [], invalidRows: [] };
  }

  const headers = matrix[0].map((h) => String(h || "").trim().toLowerCase());
  const kwIdx = headers.findIndex((h) => h === "keyword" || h === "keywords");
  if (kwIdx === -1) {
    return {
      ok: false,
      headerError: `Missing required "Keyword" column header in row 1. Found columns: [${matrix[0].slice(0, 6).join(", ")}]. Download the official template with the "Keyword" column.`,
      totalRows: 0,
      validRows: [],
      duplicateRows: [],
      invalidRows: [],
    };
  }

  const maxIdx = headers.findIndex((h) => h === "max_results" || h === "max results" || h === "limit");
  const seen = new Set<string>();
  const validRows: ParsedLinkedInKeywordEntry[] = [];
  const duplicateRows: ParsedLinkedInKeywordEntry[] = [];
  const invalidRows: ParsedLinkedInKeywordEntry[] = [];
  let totalRows = 0;

  for (let i = 1; i < matrix.length; i++) {
    const row = matrix[i] || [];
    if (row.every((c) => !String(c || "").trim())) continue;
    totalRows++;
    const rowNum = i + 1;
    const kw = String(row[kwIdx] ?? "").replace(/\s+/g, " ").trim();
    const rowMax = maxIdx !== -1 && row[maxIdx] ? Math.max(5, Math.min(50, Number(row[maxIdx]) || defMax)) : defMax;

    if (!kw || kw.length < 2 || kw.length > 220 || /[<>]/.test(kw)) {
      invalidRows.push({
        rowNumber: rowNum,
        keyword: kw.slice(0, 100),
        maxResults: rowMax,
        valid: false,
        error: !kw ? "Empty Keyword value" : "Keyword invalid or exceeds 220 characters",
      });
      continue;
    }

    const low = kw.toLowerCase();
    if (seen.has(low)) {
      duplicateRows.push({ rowNumber: rowNum, keyword: kw, maxResults: rowMax, valid: false, error: "Duplicate Keyword in file" });
      continue;
    }
    seen.add(low);
    validRows.push({ rowNumber: rowNum, keyword: kw, maxResults: rowMax, valid: true });
  }

  return { ok: true, totalRows, validRows, duplicateRows, invalidRows };
}

export interface ParsedImportedProfileRecord {
  rowNumber: number;
  valid: boolean;
  canonicalUrl: string;
  normalizedKey: string;
  rawUrl: string;
  keyword?: string;
  fullName?: string;
  headline?: string;
  jobTitle?: string;
  companyName?: string;
  industry?: string;
  location?: string;
  aboutSummary?: string;
  companyWebsite?: string;
  publicEmail?: string;
  sourceUrl?: string;
  error?: string;
}

export function parseLinkedInProfileImportBuffer(params: {
  fileName?: string;
  buffer?: Buffer | Uint8Array;
  pastedUrls?: string;
}): {
  totalRows: number;
  validRows: ParsedImportedProfileRecord[];
  duplicateRows: ParsedImportedProfileRecord[];
  invalidRows: ParsedImportedProfileRecord[];
} {
  const validRows: ParsedImportedProfileRecord[] = [];
  const duplicateRows: ParsedImportedProfileRecord[] = [];
  const invalidRows: ParsedImportedProfileRecord[] = [];
  const seen = new Set<string>();
  let totalRows = 0;

  if (params.pastedUrls) {
    const lines = params.pastedUrls.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const val = lines[i].trim();
      if (!val) continue;
      totalRows++;
      const norm = normalizeLinkedInProfileUrl(val);
      if (!norm.valid) {
        invalidRows.push({
          rowNumber: i + 1,
          valid: false,
          canonicalUrl: "",
          normalizedKey: "",
          rawUrl: val,
          error: norm.reason || "Invalid LinkedIn profile URL",
        });
        continue;
      }
      if (seen.has(norm.normalizedKey)) {
        duplicateRows.push({
          rowNumber: i + 1,
          valid: false,
          canonicalUrl: norm.canonicalUrl,
          normalizedKey: norm.normalizedKey,
          rawUrl: val,
          error: "Duplicate profile URL",
        });
        continue;
      }
      seen.add(norm.normalizedKey);
      validRows.push({
        rowNumber: i + 1,
        valid: true,
        canonicalUrl: norm.canonicalUrl,
        normalizedKey: norm.normalizedKey,
        rawUrl: val,
      });
    }
    return { totalRows, validRows, duplicateRows, invalidRows };
  }

  if (!params.buffer || !params.fileName) {
    return { totalRows: 0, validRows: [], duplicateRows: [], invalidRows: [] };
  }

  const lower = params.fileName.toLowerCase();
  let matrix: string[][] = [];
  if (lower.endsWith(".csv")) {
    matrix = parseColdEmailCsv(Buffer.from(params.buffer).toString("utf8"));
  } else if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    const wb = XLSX.read(params.buffer, { type: "buffer" });
    const first = wb.SheetNames[0];
    if (first) {
      matrix = XLSX.utils
        .sheet_to_json<any[]>(wb.Sheets[first], { header: 1, defval: "" })
        .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? "")) : []));
    }
  } else {
    return parseLinkedInProfileImportBuffer({ pastedUrls: Buffer.from(params.buffer).toString("utf8") });
  }

  if (matrix.length === 0) return { totalRows: 0, validRows: [], duplicateRows: [], invalidRows: [] };

  const headers = matrix[0].map((h) => String(h || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_"));
  const findCol = (names: string[]) => headers.findIndex((h) => names.some((n) => h === n || h.includes(n)));

  let urlCol = findCol(["linkedin_url", "linkedin_profile_url", "profile_url", "canonical_url", "url", "linkedin"]);
  const hasHeaderRow = urlCol !== -1 || headers.some((h) => ["full_name", "name", "email", "company", "keyword"].includes(h));
  const startRow = hasHeaderRow ? 1 : 0;
  if (urlCol === -1) urlCol = 0;

  const colKeyword = findCol(["keyword", "original_keyword"]);
  const colName = findCol(["full_name", "parsed_name", "name"]);
  const colHeadline = findCol(["headline", "parsed_headline"]);
  const colTitle = findCol(["job_title", "title", "role"]);
  const colCompany = findCol(["company", "company_name", "parsed_company"]);
  const colIndustry = findCol(["industry"]);
  const colLocation = findCol(["location", "parsed_location"]);
  const colAbout = findCol(["about", "about_summary", "summary"]);
  const colWebsite = findCol(["website", "company_website"]);
  const colEmail = findCol(["email", "public_email", "business_email"]);
  const colSource = findCol(["source_url", "email_source_url", "profile_source_url"]);

  for (let i = startRow; i < matrix.length; i++) {
    const row = matrix[i] || [];
    if (row.every((c) => !String(c || "").trim())) continue;
    totalRows++;
    const rawUrl = String(row[urlCol] || "").trim();
    const norm = normalizeLinkedInProfileUrl(rawUrl);
    if (!norm.valid) {
      invalidRows.push({
        rowNumber: i + 1,
        valid: false,
        canonicalUrl: "",
        normalizedKey: "",
        rawUrl,
        error: norm.reason || "Invalid LinkedIn /in/ profile URL",
      });
      continue;
    }
    if (seen.has(norm.normalizedKey)) {
      duplicateRows.push({
        rowNumber: i + 1,
        valid: false,
        canonicalUrl: norm.canonicalUrl,
        normalizedKey: norm.normalizedKey,
        rawUrl,
        error: "Duplicate profile URL",
      });
      continue;
    }
    seen.add(norm.normalizedKey);
    const getVal = (idx: number) => (idx !== -1 && row[idx] ? String(row[idx]).trim() : undefined);
    validRows.push({
      rowNumber: i + 1,
      valid: true,
      canonicalUrl: norm.canonicalUrl,
      normalizedKey: norm.normalizedKey,
      rawUrl,
      keyword: getVal(colKeyword),
      fullName: getVal(colName),
      headline: getVal(colHeadline),
      jobTitle: getVal(colTitle),
      companyName: getVal(colCompany),
      industry: getVal(colIndustry),
      location: getVal(colLocation),
      aboutSummary: getVal(colAbout),
      companyWebsite: getVal(colWebsite),
      publicEmail: getVal(colEmail),
      sourceUrl: getVal(colSource),
    });
  }

  return { totalRows, validRows, duplicateRows, invalidRows };
}

const KNOWN_GEO_TERMS = [
  "new york",
  "los angeles",
  "san francisco",
  "chicago",
  "houston",
  "miami",
  "austin",
  "dallas",
  "seattle",
  "boston",
  "california",
  "texas",
  "florida",
  "united states",
  "usa",
  "london",
  "manchester",
  "birmingham",
  "leeds",
  "united kingdom",
  "uk",
  "toronto",
  "vancouver",
  "montreal",
  "canada",
  "dubai",
  "abu dhabi",
  "uae",
  "sydney",
  "melbourne",
  "australia",
  "berlin",
  "munich",
  "germany",
  "singapore",
  "karachi",
  "lahore",
  "islamabad",
  "pakistan",
  "riyadh",
  "saudi arabia",
];

/**
 * Generates clean `site:linkedin.com/in/` search queries with optional title/location/industry variations.
 */
export function generateLinkedInSearchQueries(
  rawKeyword: string,
  options?: { includeVariations?: boolean; maxVariations?: number }
): string[] {
  const kw = String(rawKeyword || "").replace(/\s+/g, " ").trim();
  const low = kw.toLowerCase();
  const includeVariations = options?.includeVariations !== false;
  const maxVars = Math.max(1, Math.min(3, Number(options?.maxVariations || 2)));

  let detectedGeo = "";
  for (const geo of KNOWN_GEO_TERMS) {
    if (low.includes(geo)) {
      detectedGeo = kw.slice(low.indexOf(geo), low.indexOf(geo) + geo.length).trim();
      break;
    }
  }

  const queries: string[] = [];
  if (detectedGeo) {
    const rolePart = kw.replace(new RegExp(`\\b(?:in\\s+)?${detectedGeo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"), "").trim();
    if (rolePart.length >= 2) {
      queries.push(`site:linkedin.com/in/ "${rolePart}" "${detectedGeo}"`);
    } else {
      queries.push(`site:linkedin.com/in/ "${kw}"`);
    }
  } else {
    queries.push(`site:linkedin.com/in/ "${kw}"`);
  }

  if (includeVariations && queries.length < maxVars) {
    queries.push(`site:linkedin.com/in/ ${kw}`);
  }
  if (includeVariations && queries.length < maxVars && detectedGeo) {
    const rolePart = kw.replace(new RegExp(`\\b(?:in\\s+)?${detectedGeo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"), "").trim();
    if (rolePart.length >= 2) {
      queries.push(`site:linkedin.com/in/ "${rolePart}" (${detectedGeo}) ("founder" OR "owner" OR "director" OR "managing")`);
    }
  }

  return Array.from(new Set(queries)).slice(0, maxVars);
}

/**
 * Parses publicly indexed search title & snippet fields ONLY from actual search result text.
 * Never fabricates missing values.
 */
export function parseIndexedLinkedInSnippet(res: UnifiedSearchOrganicResult): {
  parsedName: string | null;
  parsedHeadline: string | null;
  parsedJobTitle: string | null;
  parsedCompany: string | null;
  parsedLocation: string | null;
  aboutSummary: string | null;
  mentionedEmails: string[];
  mentionedDomains: string[];
} {
  const titleClean = sanitizeSnippet(String(res.title || ""))
    .replace(/\s*\|\s*LinkedIn\s*$/i, "")
    .replace(/\s*-\s*LinkedIn\s*$/i, "")
    .trim();
  const snippetClean = sanitizeSnippet(String(res.snippet || ""));

  // Common Google index title formats:
  // "John Smith - Founder & CEO - Acme Dental Group"
  // "Sarah Lee - Real Estate Broker at Prime Dubai Realty"
  const segments = titleClean.split(/\s+[-–—|]\s+/).map((s) => s.trim()).filter(Boolean);
  const parsedName = segments[0] && segments[0].length <= 80 ? segments[0] : null;
  let parsedHeadline: string | null = segments.length > 1 ? segments.slice(1).join(" — ") : null;
  let parsedJobTitle: string | null = segments[1] || null;
  let parsedCompany: string | null = segments[2] || null;

  if (parsedJobTitle && !parsedCompany) {
    const atMatch = parsedJobTitle.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
    if (atMatch) {
      parsedJobTitle = atMatch[1].trim();
      parsedCompany = atMatch[2].trim();
    }
  }

  // Extract Location if commonly formatted at start/middle of indexed LinkedIn snippet ("New York, New York, United States · ...")
  let parsedLocation: string | null = null;
  const locMatch =
    snippetClean.match(/^([A-Z][A-Za-z .'-]+,\s*[A-Za-z .'-]+(?:,\s*[A-Za-z .'-]+)?)\s*[·•|]/i) ||
    snippetClean.match(/Location:\s*([^·•|\n]{3,70})/i);
  if (locMatch?.[1]) {
    const locCand = locMatch[1].trim();
    if (locCand.length >= 3 && locCand.length <= 75 && !/experience|connections|followers/i.test(locCand)) {
      parsedLocation = locCand;
    }
  }

  // Only extract verbatim emails if actually indexed in snippet
  const emailMatches = Array.from(snippetClean.matchAll(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g))
    .map((m) => normalizeEmail(m[0]))
    .filter((em) => Boolean(em) && validateEmailSyntax(em));

  // Extract explicit company website domains if mentioned in snippet
  const urlMatches = Array.from(snippetClean.matchAll(/\b(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+\.[a-z]{2,}(?:\.[a-z]{2,})?)/gi))
    .map((m) => String(m[1] || "").toLowerCase())
    .filter((dom) => dom && !dom.includes("linkedin.com") && !isSocialOrDirectoryHost(dom));

  return {
    parsedName,
    parsedHeadline: parsedHeadline || (parsedJobTitle && parsedCompany ? `${parsedJobTitle} at ${parsedCompany}` : parsedJobTitle),
    parsedJobTitle,
    parsedCompany,
    parsedLocation,
    aboutSummary: snippetClean || null,
    mentionedEmails: Array.from(new Set(emailMatches)),
    mentionedDomains: Array.from(new Set(urlMatches)),
  };
}

/**
 * Executes a single LinkedIn query via configured search providers, supporting optional preferred provider override.
 */
export async function executeLinkedInSearchQuery(
  query: string,
  options?: { numResults?: number; preferredProvider?: string }
) {
  const pref = String(options?.preferredProvider || "AUTO").toLowerCase();
  const num = Math.max(5, Math.min(20, Number(options?.numResults || 15)));

  // Use multi-provider router with health & credit tracking
  // Note: If owner explicitly selected a specific provider AND key exists, try it first, else executeMultiProviderSearch handles full fallback.
  if (pref === "serpapi" || pref === "serper" || pref === "tavily" || pref === "exa") {
    const keyMap: Record<string, string> = {
      serper: "SERPER_API_KEY",
      serpapi: "SERPAPI_API_KEY",
      tavily: "TAVILY_API_KEY",
      exa: "EXA_API_KEY",
    };
    const key = await resolveProviderKey(pref, keyMap[pref]);
    if (key) {
      const t0 = Date.now();
      try {
        if (pref === "serper") {
          const r = await fetch("https://google.serper.dev/search", {
            method: "POST",
            headers: { "X-API-KEY": key, "Content-Type": "application/json" },
            body: JSON.stringify({ q: query, num }),
            signal: AbortSignal.timeout(12000),
          });
          if (r.ok) {
            const d = await r.json();
            const results: UnifiedSearchOrganicResult[] = (d?.organic || []).map((it: any, idx: number) => ({
              title: String(it.title || ""),
              link: String(it.link || ""),
              snippet: String(it.snippet || ""),
              position: idx + 1,
            }));
            await recordProviderHealth("serper", "CONNECTED", Date.now() - t0);
            if (results.length > 0) return { providerUsed: "Serper" as const, results };
          }
        } else if (pref === "serpapi") {
          const params = new URLSearchParams({ engine: "google", q: query, api_key: key, num: String(num) });
          const r = await fetch(`https://serpapi.com/search.json?${params.toString()}`, { signal: AbortSignal.timeout(12000) });
          if (r.ok) {
            const d = await r.json();
            const results: UnifiedSearchOrganicResult[] = (d?.organic_results || []).map((it: any, idx: number) => ({
              title: String(it.title || ""),
              link: String(it.link || ""),
              snippet: String(it.snippet || ""),
              position: idx + 1,
            }));
            await recordProviderHealth("serpapi", "CONNECTED", Date.now() - t0);
            if (results.length > 0) return { providerUsed: "SerpAPI" as const, results };
          }
        }
      } catch {}
    }
  }

  return executeMultiProviderSearch(query, { numResults: num });
}

export type LinkedInEmailVerificationStatus = "Valid" | "Invalid" | "Risky" | "Unknown" | "Not Found";

/**
 * Honest Multi-Layer Email Verification:
 * Syntax -> Disposable/Role check -> DNS/MX record check -> Optional configured external verification API (ZeroBounce / Hunter).
 * Never treats syntax-only as mailbox proof ("Unknown" when MX passes without external verifier).
 */
export async function verifyLinkedInEmailTruthfully(rawEmail?: string | null): Promise<{
  email: string | null;
  emailType: "BUSINESS" | "PERSONAL" | "UNKNOWN";
  verificationStatus: LinkedInEmailVerificationStatus;
  syntaxValid: boolean;
  mxValid: boolean;
  mxChecked: boolean;
  providerChecked: string | null;
  honestNote: string;
}> {
  if (!rawEmail || !String(rawEmail).trim()) {
    return {
      email: null,
      emailType: "UNKNOWN",
      verificationStatus: "Not Found",
      syntaxValid: false,
      mxValid: false,
      mxChecked: false,
      providerChecked: null,
      honestNote: "No genuinely published email found in authorized sources.",
    };
  }

  const normalized = normalizeEmail(rawEmail);
  const syntaxOk = Boolean(normalized) && validateEmailSyntax(normalized);
  if (!syntaxOk) {
    return {
      email: normalized,
      emailType: "UNKNOWN",
      verificationStatus: "Invalid",
      syntaxValid: false,
      mxValid: false,
      mxChecked: false,
      providerChecked: null,
      honestNote: "Invalid email syntax",
    };
  }

  const [localPart, dom] = normalized.split("@");
  const isPersonal = FREE_PERSONAL_EMAIL_DOMAINS.has(dom);
  const emailType: "BUSINESS" | "PERSONAL" = isPersonal ? "PERSONAL" : "BUSINESS";

  if (DISPOSABLE_EMAIL_DOMAINS.has(dom)) {
    return {
      email: normalized,
      emailType,
      verificationStatus: "Invalid",
      syntaxValid: true,
      mxValid: false,
      mxChecked: false,
      providerChecked: null,
      honestNote: "Disposable email domain",
    };
  }

  const mxStatus = await checkDomainMxStatus(dom, 2000).catch(() => "TIMEOUT" as const);
  const mxChecked = mxStatus !== "TIMEOUT";
  const mxValid = mxStatus === "FOUND";

  if (mxStatus === "MISSING") {
    return {
      email: normalized,
      emailType,
      verificationStatus: "Invalid",
      syntaxValid: true,
      mxValid: false,
      mxChecked: true,
      providerChecked: "DNS_MX",
      honestNote: "Domain has no MX mail server records.",
    };
  }

  // Optional live mailbox verification API when owner has ZeroBounce or Hunter configured
  const zbKey = await resolveProviderKey("zerobounce", "ZEROBOUNCE_API_KEY").catch(() => "");
  if (zbKey) {
    try {
      const r = await fetch(
        `https://api.zerobounce.net/v2/validate?api_key=${encodeURIComponent(zbKey)}&email=${encodeURIComponent(normalized)}`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (r.ok) {
        const d = await r.json();
        const st = String(d?.status || "").toLowerCase();
        const mapped: LinkedInEmailVerificationStatus =
          st === "valid"
            ? "Valid"
            : st === "invalid"
            ? "Invalid"
            : st === "catch-all" || st === "spamtrap" || st === "abuse"
            ? "Risky"
            : "Unknown";
        return {
          email: normalized,
          emailType,
          verificationStatus: mapped,
          syntaxValid: true,
          mxValid: true,
          mxChecked: true,
          providerChecked: "ZeroBounce",
          honestNote: `ZeroBounce API status: ${st || "unknown"}`,
        };
      }
    } catch {}
  }

  const hunterKey = await resolveProviderKey("hunter", "HUNTER_API_KEY").catch(() => "");
  if (hunterKey) {
    try {
      const r = await fetch(
        `https://api.hunter.io/v2/email-verifier?email=${encodeURIComponent(normalized)}&api_key=${encodeURIComponent(hunterKey)}`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (r.ok) {
        const d = await r.json();
        const result = String(d?.data?.result || d?.data?.status || "").toLowerCase();
        const mapped: LinkedInEmailVerificationStatus =
          result === "deliverable" || result === "valid"
            ? "Valid"
            : result === "undeliverable" || result === "invalid"
            ? "Invalid"
            : result === "risky" || result === "accept_all"
            ? "Risky"
            : "Unknown";
        return {
          email: normalized,
          emailType,
          verificationStatus: mapped,
          syntaxValid: true,
          mxValid: true,
          mxChecked: true,
          providerChecked: "Hunter",
          honestNote: `Hunter API status: ${result || "unknown"}`,
        };
      }
    } catch {}
  }

  const isRoleBased = STRICT_ROLE_BASED_LOCALS.has(localPart.toLowerCase());
  if (mxStatus === "TIMEOUT") {
    return {
      email: normalized,
      emailType,
      verificationStatus: "Unknown",
      syntaxValid: true,
      mxValid: false,
      mxChecked: false,
      providerChecked: "DNS_MX_TIMEOUT",
      honestNote: "Syntax valid; DNS MX check timed out — mailbox unverified.",
    };
  }

  if (isRoleBased) {
    return {
      email: normalized,
      emailType,
      verificationStatus: "Risky",
      syntaxValid: true,
      mxValid: true,
      mxChecked: true,
      providerChecked: "DNS_MX",
      honestNote: "Syntax + MX checked; role-based inbox (Risky without direct verifier confirmation).",
    };
  }

  return {
    email: normalized,
    emailType,
    verificationStatus: "Unknown",
    syntaxValid: true,
    mxValid: true,
    mxChecked: true,
    providerChecked: "DNS_MX",
    honestNote: "Syntax & MX valid; external mailbox verification provider not configured (mailbox existence Unknown).",
  };
}

export interface LinkedInEnrichmentResult {
  jobStatus: "COMPLETED" | "FAILED";
  enrichmentLevel: "FULL" | "PARTIAL" | "FAILED";
  fullName: string | null;
  headline: string | null;
  jobTitle: string | null;
  companyName: string | null;
  industry: string | null;
  location: string | null;
  aboutSummary: string | null;
  companyWebsite: string | null;
  companyDomain: string | null;
  email: string | null;
  emailType: "BUSINESS" | "PERSONAL" | "UNKNOWN";
  emailVerificationStatus: LinkedInEmailVerificationStatus;
  emailSyntaxValid: boolean;
  emailMxValid: boolean;
  emailMxChecked: boolean;
  emailProviderChecked: string | null;
  emailIsLinkedInPublic: boolean;
  profileSource: string;
  profileSourceUrl: string | null;
  emailSourceUrl: string | null;
  providerUsed: string;
  confidenceLevel: "HIGH" | "MEDIUM" | "LOW";
  sourcesJson: Record<string, any>;
  error?: string;
}

/**
 * Authorized Module B Profile Enrichment:
 * Resolves profile & public business contact fields strictly from:
 * 1) Already indexed search metadata / imported authorized fields
 * 2) Authorized web search for the public LinkedIn slug/title & official company website (if missing)
 * 3) Safe public HTTP inspection of the official company website for verbatim business emails
 * NEVER accesses linkedin.com directly via scraping/login bypass and NEVER guesses personal emails.
 */
export async function enrichLinkedInProfileFromAuthorizedSources(item: any): Promise<LinkedInEnrichmentResult> {
  const existingSources = typeof item.enrichment_sources_json === "object" && item.enrichment_sources_json
    ? { ...item.enrichment_sources_json }
    : {};

  let fullName: string | null = item.full_name || null;
  let headline: string | null = item.headline || null;
  let jobTitle: string | null = item.job_title || null;
  let companyName: string | null = item.company_name || null;
  let industry: string | null = item.industry || null;
  let location: string | null = item.location || null;
  let aboutSummary: string | null = item.about_summary || null;
  let companyWebsite: string | null = item.company_website || null;
  let companyDomain: string | null = item.company_domain || (companyWebsite ? cleanDomain(companyWebsite) : null);

  let foundEmail: string | null = item.email || null;
  let emailSourceUrl: string | null = item.email_source_url || null;
  let emailIsLinkedInPublic = Boolean(item.email_is_linkedin_public);
  let profileSource: string = item.profile_source || "INDEXED_SEARCH_METADATA";
  let profileSourceUrl: string | null = item.profile_source_url || item.linkedin_url || null;
  const providersUsed: string[] = item.provider_used ? [String(item.provider_used)] : [];

  // Step 1: If key metadata is missing (e.g. uploaded raw URL list), run compliant search index query
  const norm = normalizeLinkedInProfileUrl(item.linkedin_url);
  if ((!fullName || !headline || !companyName) && norm.valid) {
    const slugWords = norm.slug.replace(/-[0-9a-f]{6,}$/i, "").replace(/[-_]+/g, " ").trim();
    const q = `site:linkedin.com/in/${norm.slug} OR ("${norm.canonicalUrl}")`;
    const searchRes = await executeMultiProviderSearch(q, { numResults: 5 }).catch(() => ({
      providerUsed: "Fallback" as const,
      results: [],
      error: "Search provider error",
    }));
    if (searchRes.providerUsed && searchRes.providerUsed !== "Fallback") {
      providersUsed.push(searchRes.providerUsed);
    }
    const matching = (searchRes.results || []).find(
      (r) => normalizeLinkedInProfileUrl(r.link).normalizedKey === norm.normalizedKey
    ) || (searchRes.results || [])[0];

    if (matching && matching.link.includes("linkedin.com/in")) {
      const parsed = parseIndexedLinkedInSnippet(matching);
      if (!fullName && parsed.parsedName) fullName = parsed.parsedName;
      if (!headline && parsed.parsedHeadline) headline = parsed.parsedHeadline;
      if (!jobTitle && parsed.parsedJobTitle) jobTitle = parsed.parsedJobTitle;
      if (!companyName && parsed.parsedCompany) companyName = parsed.parsedCompany;
      if (!location && parsed.parsedLocation) location = parsed.parsedLocation;
      if (!aboutSummary && parsed.aboutSummary) aboutSummary = parsed.aboutSummary;
      profileSource = `${searchRes.providerUsed} Public Search Index`;
      profileSourceUrl = matching.link;
      existingSources.indexed_profile_search = {
        provider: searchRes.providerUsed,
        query: q,
        result_url: matching.link,
      };
      if (!foundEmail && parsed.mentionedEmails.length > 0) {
        foundEmail = parsed.mentionedEmails[0];
        emailSourceUrl = matching.link;
        emailIsLinkedInPublic = true;
        existingSources.email_evidence = "Verbatim in publicly indexed LinkedIn snippet";
      }
      if (!companyWebsite && parsed.mentionedDomains.length > 0) {
        companyDomain = parsed.mentionedDomains[0];
        companyWebsite = `https://${companyDomain}`;
      }
    } else if (!fullName && slugWords.length >= 3) {
      // Do NOT invent profile fields from slug — keep null cleanly and record what happened
      existingSources.indexed_profile_note = "Profile URL not returned by search engine index query.";
    }
  }

  // Step 2: Discover Official Company Website via authorized Web Search if company name exists without URL
  if (companyName && !companyWebsite) {
    const cleanBiz = companyName.replace(/[^\w\s&.-]/g, " ").trim();
    if (cleanBiz.length >= 2) {
      const bizQuery = `"${cleanBiz}" ${location ? location.split(",")[0] : ""} official website -site:linkedin.com -site:facebook.com -site:instagram.com`;
      const webSearch = await executeMultiProviderSearch(bizQuery, { numResults: 5 }).catch(() => ({
        providerUsed: "Fallback" as const,
        results: [],
      }));
      if (webSearch.providerUsed && webSearch.providerUsed !== "Fallback") {
        providersUsed.push(`${webSearch.providerUsed}:CompanySite`);
      }
      for (const cand of webSearch.results || []) {
        const dom = cleanDomain(cand.link);
        if (dom && !isSocialOrDirectoryHost(dom)) {
          companyDomain = dom;
          companyWebsite = `https://${dom}`;
          existingSources.company_website_discovery = {
            provider: webSearch.providerUsed,
            query: bizQuery,
            discovered_url: cand.link,
          };
          break;
        }
      }
    }
  }

  // Step 3: Safe public HTTP extraction of genuinely published business emails on the Official Company Website
  if (companyWebsite && !foundEmail) {
    try {
      const safeSite = await assertSafeOutboundHttpUrl(companyWebsite);
      const bizDom = cleanDomain(safeSite.toString());
      const fetchHtmlSafe = async (u: string, timeoutMs = 4500) => {
        const r = await fetch(u, {
          redirect: "follow",
          headers: { "User-Agent": "UsmanAIGTM-ComplianceBot/1.0 (+https://lead-scraper-mxs5.vercel.app)" },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!r.ok) return { ok: false, url: u, html: "" };
        return { ok: true, url: r.url || u, html: (await r.text()).slice(0, 180000) };
      };

      const home = await fetchHtmlSafe(safeSite.toString(), 4500);
      if (home.ok) {
        providersUsed.push("OfficialWebsiteCrawl");
        const cands = extractSourceBackedEmailsFromHtml(home.html, home.url, bizDom);
        if (cands.length === 0) {
          const linkMatch = home.html.match(/<a\b[^>]*href=["']([^"'#]*(?:contact|about|team)[^"']*)["']/i);
          if (linkMatch?.[1]) {
            const subUrl = await assertSafeOutboundHttpUrl(new URL(linkMatch[1], home.url).toString()).catch(() => null);
            if (subUrl && cleanDomain(subUrl.toString()) === bizDom) {
              const sub = await fetchHtmlSafe(subUrl.toString(), 3500);
              if (sub.ok) {
                cands.push(...extractSourceBackedEmailsFromHtml(sub.html, sub.url, bizDom));
              }
            }
          }
        }
        if (cands.length > 0) {
          // Strictly prefer business domain email over role-based or personal email when both published verbatim
          const sorted = [...cands].sort((a, b) => {
            const aDom = a.email.split("@")[1] === bizDom ? 0 : 1;
            const bDom = b.email.split("@")[1] === bizDom ? 0 : 1;
            return aDom - bDom;
          });
          foundEmail = sorted[0].email;
          emailSourceUrl = sorted[0].sourceUrl;
          emailIsLinkedInPublic = false;
          existingSources.company_email_extraction = {
            source_url: sorted[0].sourceUrl,
            page_type: sorted[0].sourcePageType,
            found_count: sorted.length,
          };
        }
      }
    } catch {}
  }

  // Step 4: Verify Email Honestly
  const emailVerify = await verifyLinkedInEmailTruthfully(foundEmail);

  // Determine honest enrichment completeness level
  const populatedCoreCount = [fullName, jobTitle || headline, companyName, location, companyWebsite].filter(Boolean).length;
  const hasAnyUsefulProfile = populatedCoreCount > 0 || Boolean(emailVerify.email);
  const enrichmentLevel: "FULL" | "PARTIAL" | "FAILED" = !hasAnyUsefulProfile
    ? "FAILED"
    : populatedCoreCount >= 3 && (Boolean(emailVerify.email) || Boolean(companyWebsite))
    ? "FULL"
    : "PARTIAL";

  const confidenceLevel: "HIGH" | "MEDIUM" | "LOW" =
    enrichmentLevel === "FULL" && emailVerify.email && emailVerify.mxValid
      ? "HIGH"
      : enrichmentLevel === "FULL" || (enrichmentLevel === "PARTIAL" && populatedCoreCount >= 2)
      ? "MEDIUM"
      : "LOW";

  return {
    jobStatus: hasAnyUsefulProfile ? "COMPLETED" : "FAILED",
    enrichmentLevel,
    fullName,
    headline,
    jobTitle,
    companyName,
    industry,
    location,
    aboutSummary,
    companyWebsite,
    companyDomain,
    email: emailVerify.email,
    emailType: emailVerify.emailType,
    emailVerificationStatus: emailVerify.verificationStatus,
    emailSyntaxValid: emailVerify.syntaxValid,
    emailMxValid: emailVerify.mxValid,
    emailMxChecked: emailVerify.mxChecked,
    emailProviderChecked: emailVerify.providerChecked,
    emailIsLinkedInPublic,
    profileSource,
    profileSourceUrl,
    emailSourceUrl: emailVerify.email ? emailSourceUrl : null,
    providerUsed: Array.from(new Set(providersUsed)).join(" -> ") || "SearchIndexOnly",
    confidenceLevel,
    sourcesJson: { ...existingSources, email_verification_note: emailVerify.honestNote },
    error: hasAnyUsefulProfile
      ? undefined
      : "No publicly indexed metadata or official company information found from configured providers.",
  };
}
