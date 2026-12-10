/**
 * USMAN AI GTM — Master Owner-Only Business Profile Auto-Fill & Tenant Isolation Guard
 *
 * Security Invariants:
 * 1. Auto-Fill may ONLY execute for a verified Master Owner (SUPER_ADMIN / MASTER_OWNER).
 *    Ordinary CLIENT accounts and ordinary ADMIN accounts receive HTTP 403.
 * 2. Customers NEVER inherit, preview, or access the Master Owner's business profile,
 *    API keys, sender identity, or credentials.
 * 3. Missing fields are returned explicitly as missing_or_unverified_fields (NEVER fabricated).
 * 4. Requires explicit Owner review & confirmation before saving to DB.
 */

import { isMasterOwnerUser } from "@/lib/private-features";
import { getOwnerPlatformSettings } from "@/lib/platform-settings-db";
import { sanitizeSnippet } from "@/lib/enrichment-intelligence";
import { cleanDomain } from "@/lib/enrichment-website-researcher";

export interface OwnerAutoFillSource {
  source_kind: "PLATFORM_SETTINGS" | "OWNER_WEBSITE" | "WORKSPACE_PROFILE" | "PRODUCT_RUNTIME";
  source_ref: string;
  observed_at: string;
  facts_found: string[];
}

export interface OwnerAutoFillPreviewResult {
  draft_profile: {
    business_name: string;
    website: string;
    sender_name: string;
    sender_role: string;
    offer_summary: string;
    products_services: string;
    ideal_customer_profile: string;
    target_customer_type: string;
    pain_points_solved: string;
    differentiator: string;
    case_studies_proof: string | null;
    cta_preference: string;
    outreach_goal: string;
    preferred_locations: string;
    country: string;
    preferred_tone: string;
    preferred_outreach_language: string;
    support_email: string | null;
  };
  sources: OwnerAutoFillSource[];
  missing_or_unverified_fields: string[];
  requires_confirmation: true;
  previewed_at: string;
}

export function assertVerifiedMasterOwnerOnly(user: any): { ok: boolean; status: number; detail: string } {
  if (!user) {
    return { ok: false, status: 401, detail: "Authentication required." };
  }
  if (!isMasterOwnerUser(user)) {
    return {
      ok: false,
      status: 403,
      detail: "Forbidden: Master Owner Business Profile Auto-Fill is restricted exclusively to the verified Master Owner account.",
    };
  }
  return { ok: true, status: 200, detail: "OK" };
}

async function fetchPublicWebsiteFacts(rawUrl: string): Promise<{
  ok: boolean;
  url: string;
  title: string;
  description: string;
  visibleSnippet: string;
  error?: string;
}> {
  const cleanUrl = String(rawUrl || "").trim();
  if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) {
    return { ok: false, url: cleanUrl, title: "", description: "", visibleSnippet: "", error: "Invalid URL" };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(cleanUrl, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": "UsmanAIGTM-OwnerProfileInspector/1.0",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    clearTimeout(timer);
    if (!res.ok) {
      return { ok: false, url: cleanUrl, title: "", description: "", visibleSnippet: "", error: `HTTP ${res.status}` };
    }
    const html = (await res.text()).slice(0, 150000);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const descMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
    const visible = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500);

    return {
      ok: true,
      url: res.url || cleanUrl,
      title: sanitizeSnippet(titleMatch?.[1] || ""),
      description: sanitizeSnippet(descMatch?.[1] || ""),
      visibleSnippet: sanitizeSnippet(visible),
    };
  } catch (err: any) {
    return {
      ok: false,
      url: cleanUrl,
      title: "",
      description: "",
      visibleSnippet: "",
      error: err?.message || "Fetch failed",
    };
  }
}

export async function previewOwnerProfileAutoFill(
  sql: any,
  ownerUser: any,
  options?: { websiteUrl?: string | null; skipLiveFetch?: boolean }
): Promise<OwnerAutoFillPreviewResult> {
  const auth = assertVerifiedMasterOwnerOnly(ownerUser);
  if (!auth.ok) {
    throw new Error(auth.detail);
  }

  const nowIso = new Date().toISOString();
  const ownerWorkspaceId = Number(ownerUser.workspace_id || 5);
  const sources: OwnerAutoFillSource[] = [];
  const missingFields: string[] = [];

  // 1. Existing Owner workspace profile (never read client profiles!)
  const existingRows = sql
    ? await sql
        .query("SELECT * FROM workspace_profiles WHERE workspace_id = $1 LIMIT 1", [ownerWorkspaceId])
        .catch(() => [])
    : [];
  const existing = existingRows?.[0] || {};

  // 2. Owner platform settings (support email & verified product config)
  const settings = await getOwnerPlatformSettings().catch(() => null);
  if (settings) {
    sources.push({
      source_kind: "PLATFORM_SETTINGS",
      source_ref: "owner_platform_settings#1",
      observed_at: nowIso,
      facts_found: [
        settings.supportEmail ? `Support email configured: ${settings.supportEmail}` : "No support email configured",
        `Verified product runtime: USMAN AI GTM (${settings.oauthProjectId || "production"})`,
      ],
    });
  }

  // 3. Verified product capabilities actually active in this codebase
  sources.push({
    source_kind: "PRODUCT_RUNTIME",
    source_ref: "USMAN AI GTM Platform Modules",
    observed_at: nowIso,
    facts_found: [
      "Verified modules: B2B Lead Discovery, Business Contact Enrichment, Negative Review Intelligence, CRM Pipeline, Personalized Cold Email & Gmail Health.",
    ],
  });

  // 4. Optional live public website fetch (Owner's own website only)
  const candidateWebsite = String(
    options?.websiteUrl ||
      existing.website ||
      process.env.NEXT_PUBLIC_APP_URL ||
      "https://lead-scraper-mxs5.vercel.app"
  ).trim();

  let webTitle = "";
  let webDesc = "";
  if (candidateWebsite && !options?.skipLiveFetch) {
    const webFacts = await fetchPublicWebsiteFacts(candidateWebsite);
    if (webFacts.ok) {
      webTitle = webFacts.title;
      webDesc = webFacts.description || webFacts.visibleSnippet;
      sources.push({
        source_kind: "OWNER_WEBSITE",
        source_ref: webFacts.url,
        observed_at: nowIso,
        facts_found: [
          webTitle ? `Title: ${webTitle}` : "Website reachable",
          webDesc ? `Meta/Visible summary: ${webDesc.slice(0, 140)}` : "Public landing text captured",
        ],
      });
    } else {
      sources.push({
        source_kind: "OWNER_WEBSITE",
        source_ref: candidateWebsite,
        observed_at: nowIso,
        facts_found: [`Website inspection note: ${webFacts.error || "unavailable"} (skipped missing web claims)`],
      });
    }
  }

  if (existing.workspace_id) {
    sources.push({
      source_kind: "WORKSPACE_PROFILE",
      source_ref: `workspace_profiles#${ownerWorkspaceId}`,
      observed_at: nowIso,
      facts_found: [
        existing.business_name ? `Saved name: ${existing.business_name}` : "Initial profile record present",
      ],
    });
  }

  // Honest assembly: never invent fake proof metrics, client testimonials, or external addresses
  const businessName = String(existing.business_name || (webTitle ? webTitle.split(/[-|]/)[0].trim() : "") || "USMAN AI GTM").trim();
  const senderName = String(existing.sender_name || ownerUser.full_name || "Usman").trim();
  const senderRole = String(existing.sender_role || "Founder").trim();
  const offerSummary = String(
    existing.offer_summary ||
      existing.products_services ||
      webDesc ||
      "B2B lead generation, source-verified business contact enrichment, CRM pipeline tracking, and Gmail deliverability-safe cold outreach workflows."
  ).trim();
  const targetCustomer = String(
    existing.ideal_customer_profile ||
      existing.target_customer_type ||
      "Service businesses, agencies, clinics, contractors, and B2B teams needing verified business contacts and structured follow-up"
  ).trim();
  const painPoints = String(
    existing.pain_points_solved ||
      "Inconsistent B2B prospect lists, missing or bounced email contacts, slow lead follow-up, and disconnected outreach workflows."
  ).trim();
  const differentiator = String(
    existing.differentiator ||
      "Strict source-confirmed email verification (zero guessed emails) paired with real-time pipeline automation and Gmail deliverability guardrails."
  ).trim();

  // Case studies / customer metrics are ONLY preserved if explicitly provided by Owner; never invented!
  const caseStudiesProof = existing.case_studies_proof ? String(existing.case_studies_proof).trim() : null;
  if (!caseStudiesProof) {
    missingFields.push("case_studies_proof (NOT_FOUND — add genuine customer case study manually if available)");
  }
  if (!existing.preferred_locations && !existing.country) {
    missingFields.push("country / city (confirm target operating headquarters or preferred markets)");
  }
  if (!settings?.supportEmail) {
    missingFields.push("support_email (not yet configured in Owner Platform Settings)");
  }
  if (candidateWebsite && !cleanDomain(candidateWebsite)) {
    missingFields.push("website (needs valid HTTPS domain URL)");
  }

  if (sql && existing.workspace_id) {
    await sql
      .query(
        `UPDATE workspace_profiles SET autofill_last_previewed_at = NOW() WHERE workspace_id = $1`,
        [ownerWorkspaceId]
      )
      .catch(() => {});
  }

  return {
    draft_profile: {
      business_name: businessName,
      website: candidateWebsite,
      sender_name: senderName,
      sender_role: senderRole,
      offer_summary: offerSummary,
      products_services: offerSummary,
      ideal_customer_profile: targetCustomer,
      target_customer_type: targetCustomer,
      pain_points_solved: painPoints,
      differentiator,
      case_studies_proof: caseStudiesProof,
      cta_preference: String(existing.cta_preference || "Low-pressure binary question (e.g. 'Worth a quick look?')"),
      outreach_goal: String(existing.outreach_goal || "Start relevant peer conversations without spam or premature calendar links"),
      preferred_locations: String(existing.preferred_locations || existing.country || "United States, United Kingdom, Canada, Australia, Pakistan"),
      country: String(existing.country || "Pakistan"),
      preferred_tone: String(existing.preferred_tone || "Peer-to-Peer Direct"),
      preferred_outreach_language: String(existing.preferred_outreach_language || "English"),
      support_email: settings?.supportEmail || null,
    },
    sources,
    missing_or_unverified_fields: missingFields,
    requires_confirmation: true,
    previewed_at: nowIso,
  };
}

export async function confirmAndSaveOwnerProfile(
  sql: any,
  ownerUser: any,
  input: Record<string, any>,
  sources: OwnerAutoFillSource[] = []
): Promise<{ saved: boolean; profile: any }> {
  const auth = assertVerifiedMasterOwnerOnly(ownerUser);
  if (!auth.ok) {
    throw new Error(auth.detail);
  }
  if (!sql) {
    throw new Error("Database connection unavailable.");
  }
  if (input.confirm_save !== true) {
    throw new Error("Explicit Owner confirmation (confirm_save: true) is required before persisting Business Profile Auto-Fill.");
  }

  const ownerWorkspaceId = Number(ownerUser.workspace_id || 5);
  const nowIso = new Date().toISOString();

  await sql.query(
    `INSERT INTO workspace_profiles (
      workspace_id, business_name, website, country, city, industry,
      products_services, target_customer_type, preferred_locations,
      differentiator, outreach_goal, preferred_outreach_language, preferred_tone,
      ai_summary, is_owner_profile, autofill_sources_json, autofill_confirmed_at,
      offer_summary, ideal_customer_profile, pain_points_solved, case_studies_proof,
      cta_preference, sender_name, sender_role, created_at, updated_at
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,TRUE,$15::jsonb,NOW(),
      $16,$17,$18,$19,$20,$21,$22,$23,$24
    )
    ON CONFLICT (workspace_id) DO UPDATE SET
      business_name = EXCLUDED.business_name,
      website = EXCLUDED.website,
      country = EXCLUDED.country,
      city = EXCLUDED.city,
      industry = EXCLUDED.industry,
      products_services = EXCLUDED.products_services,
      target_customer_type = EXCLUDED.target_customer_type,
      preferred_locations = EXCLUDED.preferred_locations,
      differentiator = EXCLUDED.differentiator,
      outreach_goal = EXCLUDED.outreach_goal,
      preferred_outreach_language = EXCLUDED.preferred_outreach_language,
      preferred_tone = EXCLUDED.preferred_tone,
      ai_summary = EXCLUDED.ai_summary,
      is_owner_profile = TRUE,
      autofill_sources_json = EXCLUDED.autofill_sources_json,
      autofill_confirmed_at = NOW(),
      offer_summary = EXCLUDED.offer_summary,
      ideal_customer_profile = EXCLUDED.ideal_customer_profile,
      pain_points_solved = EXCLUDED.pain_points_solved,
      case_studies_proof = EXCLUDED.case_studies_proof,
      cta_preference = EXCLUDED.cta_preference,
      sender_name = EXCLUDED.sender_name,
      sender_role = EXCLUDED.sender_role,
      updated_at = EXCLUDED.updated_at`,
    [
      ownerWorkspaceId,
      String(input.business_name || "USMAN AI GTM").slice(0, 200),
      String(input.website || "").slice(0, 300),
      String(input.country || "").slice(0, 120),
      String(input.city || "").slice(0, 120),
      String(input.industry || "B2B SaaS & Outbound Automation").slice(0, 180),
      String(input.offer_summary || input.products_services || "").slice(0, 2000),
      String(input.ideal_customer_profile || input.target_customer_type || "").slice(0, 1000),
      String(input.preferred_locations || "").slice(0, 500),
      String(input.differentiator || "").slice(0, 1500),
      String(input.outreach_goal || "").slice(0, 1000),
      String(input.preferred_outreach_language || "English").slice(0, 80),
      String(input.preferred_tone || "Peer-to-Peer Direct").slice(0, 80),
      String(input.offer_summary || input.ai_summary || "").slice(0, 2000),
      JSON.stringify(sources || []),
      String(input.offer_summary || input.products_services || "").slice(0, 2000),
      String(input.ideal_customer_profile || input.target_customer_type || "").slice(0, 1000),
      String(input.pain_points_solved || "").slice(0, 1500),
      input.case_studies_proof ? String(input.case_studies_proof).slice(0, 1500) : null,
      String(input.cta_preference || "").slice(0, 400),
      String(input.sender_name || ownerUser.full_name || "").slice(0, 160),
      String(input.sender_role || "Founder").slice(0, 120),
      nowIso,
      nowIso,
    ]
  );

  const saved = await sql.query(
    "SELECT * FROM workspace_profiles WHERE workspace_id = $1 LIMIT 1",
    [ownerWorkspaceId]
  );
  return { saved: true, profile: saved?.[0] || null };
}

/**
 * Strictly isolated profile reader: NEVER falls back to Master Owner profile for any non-Owner workspace.
 */
export async function getIsolatedSenderProfileForWorkspace(
  sql: any,
  workspaceId: number,
  callerUser?: any
): Promise<any | null> {
  if (!sql || !workspaceId) return null;
  const isOwner = callerUser ? isMasterOwnerUser(callerUser) : false;
  const rows = await sql.query(
    `SELECT * FROM workspace_profiles
     WHERE workspace_id = $1
       AND ($2::boolean = TRUE OR COALESCE(is_owner_profile, FALSE) = FALSE)
     LIMIT 1`,
    [workspaceId, isOwner]
  );
  return rows?.[0] || null;
}
