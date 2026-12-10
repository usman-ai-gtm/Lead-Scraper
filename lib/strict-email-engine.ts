/**
 * USMAN AI GTM — Strict Source-Backed Email Extraction & 10-State Verification Engine
 *
 * Core Non-Negotiable Rules:
 * 1. NEVER invent, guess, predict, or pattern-synthesize an email address from a name, company, or domain.
 * 2. Only extract emails that genuinely appear verbatim on approved company-controlled pages or Maps listings.
 * 3. Missing email -> store NULL, verification_status = 'NOT_FOUND', eligibility_status = 'EMAIL_NOT_ELIGIBLE'.
 * 4. Separate source evidence from DNS/MX checks; never claim 100% mailbox verification from syntax or MX alone.
 * 5. Exclude role-based addresses (info@, sales@, admin@, support@, etc.) by default unless explicitly enabled by Owner policy.
 */

import dns from "node:dns/promises";
import { validateEmailSyntax, normalizeEmail } from "@/lib/lead-quality-engine";
import { cleanDomain, isSocialOrDirectoryHost } from "@/lib/enrichment-website-researcher";

export type StrictEmailVerificationStatus =
  | "SOURCE_CONFIRMED"
  | "SYNTAX_VALID"
  | "DOMAIN_MX_VALID"
  | "MAILBOX_UNCONFIRMED"
  | "CATCH_ALL_OR_UNKNOWN"
  | "INVALID"
  | "DISPOSABLE"
  | "ROLE_BASED"
  | "NOT_FOUND"
  | "MANUAL_REVIEW";

export type ApprovedEmailSourceType =
  | "GOOGLE_MAPS_LISTING"
  | "HOMEPAGE"
  | "CONTACT_PAGE"
  | "ABOUT_PAGE"
  | "COMPANY_PAGE"
  | "NONE";

export interface EmailEvidenceRecord {
  email: string | null;
  emailDomain: string | null;
  sourceUrl: string | null;
  sourcePageType: ApprovedEmailSourceType;
  evidenceText: string | null;
  extractedAt: string;
  verificationStatus: StrictEmailVerificationStatus;
  syntaxValid: boolean;
  mxValid: boolean;
  mxHosts: string[];
  isDisposable: boolean;
  isRoleBased: boolean;
  isCatchAll: boolean;
  isGuessedRejected: boolean;
  sendingEligible: boolean;
  eligibilityStatus: "ELIGIBLE" | "EMAIL_NOT_ELIGIBLE";
  eligibilityReason: string;
  lastVerifiedAt: string;
  honestNote: string;
}

export const STRICT_ROLE_BASED_LOCALS = new Set([
  "info",
  "contact",
  "sales",
  "admin",
  "administrator",
  "support",
  "hello",
  "office",
  "help",
  "billing",
  "enquiries",
  "inquiries",
  "inquiry",
  "jobs",
  "careers",
  "press",
  "media",
  "team",
  "service",
  "services",
  "reception",
  "marketing",
  "hr",
  "accounts",
  "accounting",
  "orders",
  "feedback",
  "general",
  "mail",
  "webmaster",
  "postmaster",
  "hostmaster",
  "noreply",
  "no-reply",
  "donotreply",
  "do-not-reply",
]);

export const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com",
  "10minutemail.com",
  "guerrillamail.com",
  "guerrillamailblock.com",
  "tempmail.com",
  "temp-mail.org",
  "yopmail.com",
  "trashmail.com",
  "throwawaymail.com",
  "getnada.com",
  "sharklasers.com",
  "dispostable.com",
  "maildrop.cc",
  "mintemail.com",
  "fakeinbox.com",
  "emailondeck.com",
  "mohmal.com",
  "tempail.com",
  "burnermail.io",
  "discard.email",
]);

const FREE_WEBMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "icloud.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
]);

const PLACEHOLDER_LOCALS = new Set([
  "example",
  "sample",
  "test",
  "demo",
  "user",
  "username",
  "yourname",
  "name",
  "first.last",
  "first_last",
  "firstname.lastname",
  "fname.lname",
  "flast",
  "someone",
  "nobody",
  "email",
  "john.doe",
  "jane.doe",
]);

const PLACEHOLDER_DOMAINS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "test.com",
  "sample.com",
  "domain.com",
  "yourdomain.com",
  "yoursite.com",
  "company.com",
  "mycompany.com",
  "website.com",
  "email.com",
  "sentry.io",
  "wixpress.com",
  "localhost",
]);

const mxCache = new Map<string, { state: "FOUND" | "MISSING" | "TIMEOUT"; hosts: string[]; ts: number }>();

export function classifySourcePageType(url?: string | null, explicitType?: ApprovedEmailSourceType): ApprovedEmailSourceType {
  if (explicitType && explicitType !== "NONE") return explicitType;
  const raw = String(url || "").toLowerCase();
  if (!raw) return "NONE";
  if (raw.includes("google.com/maps") || raw.includes("maps.app.goo.gl")) return "GOOGLE_MAPS_LISTING";
  try {
    const u = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
    const p = u.pathname.toLowerCase();
    if (p === "" || p === "/") return "HOMEPAGE";
    if (/\/(contact|contact-us|contactus|reach-us|get-in-touch|kontakt|impressum)/.test(p)) return "CONTACT_PAGE";
    if (/\/(about|about-us|company|who-we-are|team|leadership|our-story)/.test(p)) return "ABOUT_PAGE";
    return "COMPANY_PAGE";
  } catch {
    return "COMPANY_PAGE";
  }
}

export async function lookupMxReal(
  domain: string,
  timeoutMs = 2200
): Promise<{ state: "FOUND" | "MISSING" | "TIMEOUT"; hosts: string[] }> {
  const clean = String(domain || "").trim().toLowerCase();
  if (!clean || !clean.includes(".")) return { state: "MISSING", hosts: [] };

  const cached = mxCache.get(clean);
  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
    return { state: cached.state, hosts: cached.hosts };
  }

  try {
    const records = await Promise.race([
      dns.resolveMx(clean),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("MX_TIMEOUT")), timeoutMs)),
    ]);
    const hosts = Array.isArray(records)
      ? records.filter((r) => r?.exchange).map((r) => String(r.exchange).toLowerCase())
      : [];
    const result = {
      state: (hosts.length > 0 ? "FOUND" : "MISSING") as "FOUND" | "MISSING" | "TIMEOUT",
      hosts: hosts.slice(0, 5),
    };
    mxCache.set(clean, { ...result, ts: Date.now() });
    return result;
  } catch (err: any) {
    const code = String(err?.code || "").toUpperCase();
    const isTimeout = err?.message === "MX_TIMEOUT" || code === "ETIMEOUT" || code === "EAI_AGAIN";
    const result = {
      state: (isTimeout ? "TIMEOUT" : "MISSING") as "FOUND" | "MISSING" | "TIMEOUT",
      hosts: [] as string[],
    };
    if (!isTimeout) {
      mxCache.set(clean, { ...result, ts: Date.now() });
    }
    return result;
  }
}

export function detectMxProvider(mxHosts: string[]): "GOOGLE" | "MICROSOFT" | "OTHER" | "UNKNOWN" {
  const joined = (mxHosts || []).join(" ").toLowerCase();
  if (!joined) return "UNKNOWN";
  if (joined.includes("google.com") || joined.includes("googlemail.com") || joined.includes("aspmx")) {
    return "GOOGLE";
  }
  if (joined.includes("outlook.com") || joined.includes("protection.outlook.com") || joined.includes("office365")) {
    return "MICROSOFT";
  }
  return "OTHER";
}

export function isDomainControlledMatch(
  emailDomain: string,
  expectedBusinessDomain?: string | null,
  sourceUrl?: string | null
): boolean {
  const eDom = String(emailDomain || "").trim().toLowerCase();
  const bizDom = cleanDomain(expectedBusinessDomain || "");
  const srcDom = cleanDomain(sourceUrl || "");

  if (!eDom) return false;
  if (FREE_WEBMAIL_DOMAINS.has(eDom)) {
    // Allow webmail ONLY if explicitly published on Google Maps listing or on the business's own official site
    return Boolean(sourceUrl && (classifySourcePageType(sourceUrl) === "GOOGLE_MAPS_LISTING" || (bizDom && srcDom === bizDom)));
  }
  if (!bizDom && !srcDom) return true;
  if (bizDom && (eDom === bizDom || eDom.endsWith(`.${bizDom}`) || bizDom.endsWith(`.${eDom}`))) {
    return true;
  }
  if (srcDom && !isSocialOrDirectoryHost(srcDom) && (eDom === srcDom || eDom.endsWith(`.${srcDom}`))) {
    return true;
  }
  return false;
}

export async function verifyStrictSourceBackedEmail(params: {
  rawEmail?: string | null;
  sourceUrl?: string | null;
  sourcePageType?: ApprovedEmailSourceType;
  evidenceText?: string | null;
  expectedBusinessDomain?: string | null;
  aiProposedOrGuessed?: boolean;
  isCatchAll?: boolean;
  allowRoleBasedEmails?: boolean;
  resolveMx?: boolean;
  mxResolverOverride?: (domain: string) => Promise<{ state: "FOUND" | "MISSING" | "TIMEOUT"; hosts: string[] }>;
}): Promise<EmailEvidenceRecord> {
  const nowIso = new Date().toISOString();
  const raw = normalizeEmail(params.rawEmail);

  // Rule 1: Absolute block on missing or guessed/AI-invented emails
  if (!raw || raw === "not found" || raw === "none" || raw === "n/a") {
    return {
      email: null,
      emailDomain: null,
      sourceUrl: params.sourceUrl || null,
      sourcePageType: params.sourcePageType || "NONE",
      evidenceText: null,
      extractedAt: nowIso,
      verificationStatus: "NOT_FOUND",
      syntaxValid: false,
      mxValid: false,
      mxHosts: [],
      isDisposable: false,
      isRoleBased: false,
      isCatchAll: false,
      isGuessedRejected: false,
      sendingEligible: false,
      eligibilityStatus: "EMAIL_NOT_ELIGIBLE",
      eligibilityReason: "No genuine public email address found on approved sources.",
      lastVerifiedAt: nowIso,
      honestNote: "Stored as NULL (NOT_FOUND). Email was not fabricated.",
    };
  }

  if (params.aiProposedOrGuessed) {
    return {
      email: null,
      emailDomain: null,
      sourceUrl: null,
      sourcePageType: "NONE",
      evidenceText: null,
      extractedAt: nowIso,
      verificationStatus: "NOT_FOUND",
      syntaxValid: false,
      mxValid: false,
      mxHosts: [],
      isDisposable: false,
      isRoleBased: false,
      isCatchAll: false,
      isGuessedRejected: true,
      sendingEligible: false,
      eligibilityStatus: "EMAIL_NOT_ELIGIBLE",
      eligibilityReason: "Rejected AI-guessed or pattern-generated email address.",
      lastVerifiedAt: nowIso,
      honestNote: "Strict non-fabrication policy rejected guessed email; stored NULL.",
    };
  }

  // Require real approved source URL & evidence before trusting any extracted email
  const srcUrl = String(params.sourceUrl || "").trim();
  const srcType = classifySourcePageType(srcUrl, params.sourcePageType);
  if (!srcUrl || srcType === "NONE") {
    return {
      email: null,
      emailDomain: null,
      sourceUrl: null,
      sourcePageType: "NONE",
      evidenceText: null,
      extractedAt: nowIso,
      verificationStatus: "NOT_FOUND",
      syntaxValid: false,
      mxValid: false,
      mxHosts: [],
      isDisposable: false,
      isRoleBased: false,
      isCatchAll: false,
      isGuessedRejected: true,
      sendingEligible: false,
      eligibilityStatus: "EMAIL_NOT_ELIGIBLE",
      eligibilityReason: "Rejected unattributed email without approved public source URL.",
      lastVerifiedAt: nowIso,
      honestNote: "Emails without verifiable source_url cannot be used in outbound sending.",
    };
  }

  const syntaxValid = validateEmailSyntax(raw);
  const [localPart = "", domainPart = ""] = raw.split("@");

  if (!syntaxValid || !localPart || !domainPart || PLACEHOLDER_LOCALS.has(localPart) || PLACEHOLDER_DOMAINS.has(domainPart)) {
    return {
      email: raw,
      emailDomain: domainPart || null,
      sourceUrl: srcUrl,
      sourcePageType: srcType,
      evidenceText: params.evidenceText ? params.evidenceText.slice(0, 240) : null,
      extractedAt: nowIso,
      verificationStatus: "INVALID",
      syntaxValid: false,
      mxValid: false,
      mxHosts: [],
      isDisposable: false,
      isRoleBased: false,
      isCatchAll: false,
      isGuessedRejected: false,
      sendingEligible: false,
      eligibilityStatus: "EMAIL_NOT_ELIGIBLE",
      eligibilityReason: "Invalid or placeholder email syntax.",
      lastVerifiedAt: nowIso,
      honestNote: "Failed RFC/placeholder validation.",
    };
  }

  // Check unrelated external domain vs expected business domain
  if (
    params.expectedBusinessDomain &&
    !isDomainControlledMatch(domainPart, params.expectedBusinessDomain, srcUrl)
  ) {
    return {
      email: raw,
      emailDomain: domainPart,
      sourceUrl: srcUrl,
      sourcePageType: srcType,
      evidenceText: params.evidenceText ? params.evidenceText.slice(0, 240) : null,
      extractedAt: nowIso,
      verificationStatus: "MANUAL_REVIEW",
      syntaxValid: true,
      mxValid: false,
      mxHosts: [],
      isDisposable: false,
      isRoleBased: STRICT_ROLE_BASED_LOCALS.has(localPart),
      isCatchAll: false,
      isGuessedRejected: false,
      sendingEligible: false,
      eligibilityStatus: "EMAIL_NOT_ELIGIBLE",
      eligibilityReason: `Email domain "${domainPart}" does not match business domain "${cleanDomain(params.expectedBusinessDomain)}". Requires manual review.`,
      lastVerifiedAt: nowIso,
      honestNote: "Domain mismatch flagged for manual review to prevent emailing an unrelated company.",
    };
  }

  // Check disposable provider
  if (DISPOSABLE_EMAIL_DOMAINS.has(domainPart)) {
    return {
      email: raw,
      emailDomain: domainPart,
      sourceUrl: srcUrl,
      sourcePageType: srcType,
      evidenceText: params.evidenceText ? params.evidenceText.slice(0, 240) : null,
      extractedAt: nowIso,
      verificationStatus: "DISPOSABLE",
      syntaxValid: true,
      mxValid: false,
      mxHosts: [],
      isDisposable: true,
      isRoleBased: false,
      isCatchAll: false,
      isGuessedRejected: false,
      sendingEligible: false,
      eligibilityStatus: "EMAIL_NOT_ELIGIBLE",
      eligibilityReason: "Disposable/temporary email domain blocked.",
      lastVerifiedAt: nowIso,
      honestNote: "Disposable provider rejected by deliverability policy.",
    };
  }

  const isRoleBased = STRICT_ROLE_BASED_LOCALS.has(localPart);
  const isCatchAll = Boolean(params.isCatchAll);
  const mxFn = params.mxResolverOverride || lookupMxReal;
  const mx = params.resolveMx === false ? { state: "TIMEOUT" as const, hosts: [] as string[] } : await mxFn(domainPart);

  // Never mark invalid/missing MX as valid
  if (params.resolveMx !== false && mx.state === "MISSING") {
    return {
      email: raw,
      emailDomain: domainPart,
      sourceUrl: srcUrl,
      sourcePageType: srcType,
      evidenceText: params.evidenceText ? params.evidenceText.slice(0, 240) : null,
      extractedAt: nowIso,
      verificationStatus: "INVALID",
      syntaxValid: true,
      mxValid: false,
      mxHosts: [],
      isDisposable: false,
      isRoleBased,
      isCatchAll: false,
      isGuessedRejected: false,
      sendingEligible: false,
      eligibilityStatus: "EMAIL_NOT_ELIGIBLE",
      eligibilityReason: "Domain has no valid DNS MX records.",
      lastVerifiedAt: nowIso,
      honestNote: "DNS MX lookup returned no mail exchanger records.",
    };
  }

  if (isCatchAll) {
    return {
      email: raw,
      emailDomain: domainPart,
      sourceUrl: srcUrl,
      sourcePageType: srcType,
      evidenceText: params.evidenceText ? params.evidenceText.slice(0, 240) : null,
      extractedAt: nowIso,
      verificationStatus: "CATCH_ALL_OR_UNKNOWN",
      syntaxValid: true,
      mxValid: mx.state === "FOUND",
      mxHosts: mx.hosts,
      isDisposable: false,
      isRoleBased,
      isCatchAll: true,
      isGuessedRejected: false,
      sendingEligible: false,
      eligibilityStatus: "EMAIL_NOT_ELIGIBLE",
      eligibilityReason: "Catch-all/accept-all server uncertainty; blocked to protect sender bounce rate.",
      lastVerifiedAt: nowIso,
      honestNote: "Domain may accept all addresses without confirming individual mailbox existence.",
    };
  }

  if (isRoleBased && !params.allowRoleBasedEmails) {
    return {
      email: raw,
      emailDomain: domainPart,
      sourceUrl: srcUrl,
      sourcePageType: srcType,
      evidenceText: params.evidenceText ? params.evidenceText.slice(0, 240) : null,
      extractedAt: nowIso,
      verificationStatus: "ROLE_BASED",
      syntaxValid: true,
      mxValid: mx.state === "FOUND",
      mxHosts: mx.hosts,
      isDisposable: false,
      isRoleBased: true,
      isCatchAll: false,
      isGuessedRejected: false,
      sendingEligible: false,
      eligibilityStatus: "EMAIL_NOT_ELIGIBLE",
      eligibilityReason: `Role-based inbox (${localPart}@) excluded by strict outbound mode. Enable in Owner policy if intended.`,
      lastVerifiedAt: nowIso,
      honestNote: "Public role-based inbox found; excluded from strict cold outreach by default.",
    };
  }

  if (mx.state === "FOUND") {
    return {
      email: raw,
      emailDomain: domainPart,
      sourceUrl: srcUrl,
      sourcePageType: srcType,
      evidenceText: params.evidenceText ? params.evidenceText.slice(0, 240) : null,
      extractedAt: nowIso,
      verificationStatus: "DOMAIN_MX_VALID",
      syntaxValid: true,
      mxValid: true,
      mxHosts: mx.hosts,
      isDisposable: false,
      isRoleBased,
      isCatchAll: false,
      isGuessedRejected: false,
      sendingEligible: true,
      eligibilityStatus: "ELIGIBLE",
      eligibilityReason: isRoleBased
        ? "Source-confirmed role-based address enabled by Owner policy with valid DNS MX (mailbox unconfirmed)."
        : "Source-confirmed with valid syntax & DNS MX (mailbox existence is not guaranteed without delivery).",
      lastVerifiedAt: nowIso,
      honestNote: "SOURCE_CONFIRMED + SYNTAX_VALID + DOMAIN_MX_VALID (mailbox existence not claimed 100%).",
    };
  }

  // MX check timed out or skipped -> honest unverified/pending state, NOT marked eligible
  const status: StrictEmailVerificationStatus = srcUrl ? "SOURCE_CONFIRMED" : "SYNTAX_VALID";
  return {
    email: raw,
    emailDomain: domainPart,
    sourceUrl: srcUrl,
    sourcePageType: srcType,
    evidenceText: params.evidenceText ? params.evidenceText.slice(0, 240) : null,
    extractedAt: nowIso,
    verificationStatus: status,
    syntaxValid: true,
    mxValid: false,
    mxHosts: [],
    isDisposable: false,
    isRoleBased,
    isCatchAll: false,
    isGuessedRejected: false,
    sendingEligible: false,
    eligibilityStatus: "EMAIL_NOT_ELIGIBLE",
    eligibilityReason: "DNS MX verification unresolved or timed out.",
    lastVerifiedAt: nowIso,
    honestNote: "Source-confirmed syntax valid, but DNS MX verification is not confirmed yet.",
  };
}

/**
 * Extracts strictly source-backed emails directly from HTML text & mailto links without pattern guessing.
 */
export function extractSourceBackedEmailsFromHtml(
  html: string,
  pageUrl: string,
  expectedBusinessDomain?: string | null
): Array<{ email: string; sourceUrl: string; sourcePageType: ApprovedEmailSourceType; evidenceText: string }> {
  const results = new Map<string, { email: string; sourceUrl: string; sourcePageType: ApprovedEmailSourceType; evidenceText: string }>();
  const sourcePageType = classifySourcePageType(pageUrl);
  const rawHtml = String(html || "");

  // 1. Explicit mailto: links with context
  const mailtoRe = /<a\b[^>]*href=["']mailto:([^"'>\s?]+)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = mailtoRe.exec(rawHtml)) !== null) {
    const candidate = normalizeEmail(decodeURIComponent(m[1] || ""));
    if (!candidate || !validateEmailSyntax(candidate)) continue;
    const dom = candidate.split("@")[1] || "";
    if (PLACEHOLDER_DOMAINS.has(dom)) continue;
    if (expectedBusinessDomain && !isDomainControlledMatch(dom, expectedBusinessDomain, pageUrl)) continue;
    const anchor = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    results.set(candidate, {
      email: candidate,
      sourceUrl: pageUrl,
      sourcePageType,
      evidenceText: `mailto:${candidate}${anchor ? ` ("${anchor.slice(0, 80)}")` : ""}`,
    });
  }

  // 2. Visible text (strip scripts/styles/svg)
  const visible = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

  const textRe = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,16}\b/g;
  while ((m = textRe.exec(visible)) !== null) {
    const candidate = normalizeEmail(m[0]);
    if (!candidate || !validateEmailSyntax(candidate)) continue;
    const dom = candidate.split("@")[1] || "";
    if (PLACEHOLDER_DOMAINS.has(dom)) continue;
    if (expectedBusinessDomain && !isDomainControlledMatch(dom, expectedBusinessDomain, pageUrl)) continue;
    if (!results.has(candidate)) {
      const idx = m.index;
      const snippet = visible.slice(Math.max(0, idx - 60), Math.min(visible.length, idx + candidate.length + 60)).trim();
      results.set(candidate, {
        email: candidate,
        sourceUrl: pageUrl,
        sourcePageType,
        evidenceText: snippet.slice(0, 220),
      });
    }
  }

  return Array.from(results.values());
}

/**
 * Evaluates sending eligibility of an already-stored email evidence/status record
 * before outbound campaign staging or dispatch.
 */
export function evaluateSendingEligibility(params: {
  email?: string | null;
  verificationStatus?: string | null;
  sourceUrl?: string | null;
  isSuppressedEmail?: boolean;
  isSuppressedDomain?: boolean;
  optedOut?: boolean;
  replied?: boolean;
  bounced?: boolean;
  allowRoleBasedEmails?: boolean;
}): { eligible: boolean; reason: string } {
  const clean = normalizeEmail(params.email);
  if (!clean) return { eligible: false, reason: "NOT_FOUND: Email missing" };
  if (params.optedOut) return { eligible: false, reason: "OPTED_OUT: Recipient opted out" };
  if (params.replied) return { eligible: false, reason: "REPLIED: Sequence stopped on reply" };
  if (params.bounced) return { eligible: false, reason: "BOUNCED: Previous delivery bounced" };
  if (params.isSuppressedEmail) return { eligible: false, reason: "SUPPRESSED_EMAIL: Global workspace DNC match" };
  if (params.isSuppressedDomain) return { eligible: false, reason: "SUPPRESSED_DOMAIN: Workspace domain DNC match" };

  const status = String(params.verificationStatus || "").toUpperCase();
  if (["INVALID", "DISPOSABLE", "CATCH_ALL_OR_UNKNOWN", "NOT_FOUND", "MANUAL_REVIEW"].includes(status)) {
    return { eligible: false, reason: `BLOCKED_STATUS_${status}` };
  }
  const [local = "", dom = ""] = clean.split("@");
  if (DISPOSABLE_EMAIL_DOMAINS.has(dom)) {
    return { eligible: false, reason: "BLOCKED_STATUS_DISPOSABLE" };
  }
  if ((status === "ROLE_BASED" || STRICT_ROLE_BASED_LOCALS.has(local)) && !params.allowRoleBasedEmails) {
    return { eligible: false, reason: "BLOCKED_ROLE_BASED_STRICT_MODE" };
  }
  if (!params.sourceUrl && status !== "DOMAIN_MX_VALID" && status !== "SOURCE_CONFIRMED") {
    return { eligible: false, reason: "BLOCKED_UNATTRIBUTED_NO_SOURCE" };
  }
  if (status === "SYNTAX_VALID" || status === "MAILBOX_UNCONFIRMED" || status === "UNKNOWN") {
    return { eligible: false, reason: "BLOCKED_UNVERIFIED_MX_OR_MAILBOX" };
  }
  return { eligible: true, reason: "ELIGIBLE" };
}

export async function persistEmailEvidence(
  sql: any,
  workspaceId: number,
  record: EmailEvidenceRecord,
  refs: { leadId?: number | null; enrichmentItemId?: number | null; businessName?: string | null; businessDomain?: string | null }
): Promise<number | null> {
  if (!sql) return null;
  const res = await sql.query(
    `INSERT INTO email_evidences (
      workspace_id, lead_id, enrichment_item_id, business_name, business_domain,
      email, email_domain, source_url, source_page_type, evidence_text, extracted_at,
      verification_status, syntax_valid, mx_valid, is_disposable, is_role_based,
      is_catch_all, is_guessed_rejected, sending_eligible, eligibility_status,
      eligibility_reason, last_verified_at, metadata_json, updated_at
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23::jsonb,NOW()
    ) RETURNING id`,
    [
      workspaceId,
      refs.leadId ?? null,
      refs.enrichmentItemId ?? null,
      refs.businessName ?? null,
      refs.businessDomain ?? null,
      record.email,
      record.emailDomain,
      record.sourceUrl,
      record.sourcePageType,
      record.evidenceText,
      record.extractedAt,
      record.verificationStatus,
      record.syntaxValid,
      record.mxValid,
      record.isDisposable,
      record.isRoleBased,
      record.isCatchAll,
      record.isGuessedRejected,
      record.sendingEligible,
      record.eligibilityStatus,
      record.eligibilityReason,
      record.lastVerifiedAt,
      JSON.stringify({ mx_hosts: record.mxHosts, honest_note: record.honestNote }),
    ]
  );
  const evidenceId = res?.[0]?.id ? Number(res[0].id) : null;

  if (refs.leadId && evidenceId) {
    await sql
      .query(
        `UPDATE leads
         SET email = $1,
             source_url = COALESCE($2, source_url),
             email_status = $3,
             email_status_v2 = $3,
             email_evidence_id = $4,
             updated_at = NOW()::text
         WHERE id = $5 AND workspace_id = $6`,
        [
          record.email,
          record.sourceUrl,
          record.sendingEligible ? record.verificationStatus : record.eligibilityStatus,
          evidenceId,
          refs.leadId,
          workspaceId,
        ]
      )
      .catch(() => {});
  }
  return evidenceId;
}
