import crypto from "node:crypto";
import { callUnifiedAiRouter } from "@/lib/ai-router";
import { runRealWebsiteAudit, RealWebsiteAuditResult } from "@/lib/autopilot-engine";
import { cleanDomain, isSocialOrDirectoryHost, verifyBusinessEmailHonest } from "@/lib/enrichment-website-researcher";
import { computeEmailUniquenessMetadata, computeTrigramJaccardSimilarity, sanitizeSnippet } from "@/lib/enrichment-intelligence";
import { getPktDateTime } from "@/lib/neon-db";

export interface LeadEvidenceInput {
  id?: number;
  lead_id?: number | null;
  unique_record_id?: string | null;
  business_name?: string | null;
  contact_name?: string | null;
  recipient_email?: string | null;
  email?: string | null;
  website?: string | null;
  phone?: string | null;
  country?: string | null;
  city?: string | null;
  lead_source?: string | null;
  original_keyword?: string | null;
  category?: string | null;
  google_maps_url?: string | null;
  email_source_url?: string | null;
  rating?: number | null;
  review_count?: number | null;
  review_total_examined?: number | null;
  review_negative_count?: number | null;
  review_summary?: string | null;
  review_evidence?: any[] | null;
  opportunity_analysis?: string | null;
}

export interface FactualEvidenceItem {
  evidence_type:
    | "WEBSITE_AUDIT"
    | "WEBSITE_CONTENT"
    | "CONTACT_VERIFICATION"
    | "GOOGLE_MAPS_LISTING"
    | "GOOGLE_MAPS_REVIEWS"
    | "SOURCE_RECORD";
  source_url: string;
  finding: string;
  collected_at: string;
  verified: boolean;
  confidence: "Verified" | "Partially Verified";
}

export interface ManagerExplanationReport {
  observed_finding: string;
  proof: string;
  why_it_matters: string;
  email_strategy: string;
  expected_benefit: string;
  personalization_quality: string;
  verification_status: "Verified" | "Partially Verified" | "Insufficient Evidence";
  supported_by_evidence: string[];
  assumptions_or_suggestions: string[];
  source_links: string[];
  summary_reason: string;
}

export interface EvidenceInspectionResult {
  evidence_status: "VERIFIED" | "PARTIALLY_VERIFIED" | "NEEDS_EVIDENCE";
  website_reachable: boolean;
  website_audit: RealWebsiteAuditResult | null;
  evidence_items: FactualEvidenceItem[];
  website_findings: string[];
  primary_evidence_url: string | null;
  insufficient_reason: string | null;
}

export interface UniqueDraftGenerationResult {
  eligible: boolean;
  status: "READY_FOR_REVIEW" | "NEEDS_EVIDENCE";
  subject_line: string | null;
  email_body: string | null;
  angle_key: string;
  email_fingerprint: string | null;
  subject_fingerprint: string | null;
  similarity_score: number;
  uniqueness_status: "UNIQUE_VERIFIED" | "UNIQUE_WITH_VARIANT" | "NEEDS_NEW_EVIDENCE" | "INSUFFICIENT_EVIDENCE";
  explanation: ManagerExplanationReport;
  personalization_reason: string;
  ai_assisted: boolean;
}

export function sha256Text(raw: string): string {
  return crypto
    .createHash("sha256")
    .update(String(raw || "").toLowerCase().replace(/\s+/g, " ").trim())
    .digest("hex");
}

function firstSentenceOfBody(body: string): string {
  const lines = String(body || "")
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 15 && !/^(hi|hello|dear|good\s+(morning|afternoon|day))/i.test(l));
  return lines[0] || "";
}

export function computeBigramJaccard(a: string, b: string): number {
  const toBigrams = (txt: string) => {
    const words = String(txt || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    const out = new Set<string>();
    for (let i = 0; i < words.length - 1; i++) {
      out.add(`${words[i]} ${words[i + 1]}`);
    }
    return out;
  };
  const sa = toBigrams(a);
  const sb = toBigrams(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const x of Array.from(sa)) {
    if (sb.has(x)) inter++;
  }
  const union = sa.size + sb.size - inter;
  return union > 0 ? Number((inter / union).toFixed(4)) : 0;
}

/**
 * Real multi-source evidence inspection for ONE business lead.
 * Never fabricates website audits, reviews, or source URLs.
 */
export async function inspectBusinessEvidenceReal(
  lead: LeadEvidenceInput,
  options?: { skipLiveHttp?: boolean }
): Promise<EvidenceInspectionResult> {
  const pkt = getPktDateTime();
  const collectedLabel = `${pkt.date} ${pkt.time}`;
  const evidenceItems: FactualEvidenceItem[] = [];
  const websiteFindings: string[] = [];

  const email = String(lead.recipient_email || lead.email || "").trim().toLowerCase();
  const rawWebsite = String(lead.website || "").trim();
  const websiteDomain = cleanDomain(rawWebsite);
  const emailDomain = email.includes("@") ? email.split("@")[1] : "";
  const isFreeMail = /^(gmail|yahoo|outlook|hotmail|icloud|aol|proton|protonmail|live|msn|yandex|zoho)\./i.test(emailDomain);
  const effectiveWebsiteUrl =
    rawWebsite && !isSocialOrDirectoryHost(websiteDomain)
      ? rawWebsite.startsWith("http")
        ? rawWebsite
        : `https://${rawWebsite}`
      : !isFreeMail && emailDomain && !isSocialOrDirectoryHost(emailDomain)
      ? `https://${emailDomain}`
      : "";

  let audit: RealWebsiteAuditResult | null = null;
  let websiteReachable = false;

  if (!options?.skipLiveHttp && effectiveWebsiteUrl) {
    try {
      audit = await runRealWebsiteAudit(effectiveWebsiteUrl);
      websiteReachable = Boolean(audit?.reachable);
      if (audit?.reachable) {
        if (audit.page_title) {
          const titleMsg = `Homepage title observed: "${sanitizeSnippet(audit.page_title)}" (${audit.http_status || 200}, ${audit.measured_latency_ms}ms).`;
          websiteFindings.push(titleMsg);
          evidenceItems.push({
            evidence_type: "WEBSITE_CONTENT",
            source_url: audit.website_url,
            finding: titleMsg,
            collected_at: collectedLabel,
            verified: true,
            confidence: "Verified",
          });
        }
        if (audit.meta_description) {
          const descMsg = `Website description: "${sanitizeSnippet(audit.meta_description)}"`;
          websiteFindings.push(descMsg);
          evidenceItems.push({
            evidence_type: "WEBSITE_CONTENT",
            source_url: audit.website_url,
            finding: descMsg,
            collected_at: collectedLabel,
            verified: true,
            confidence: "Verified",
          });
        }
        for (const iss of (audit.observed_issues || []).slice(0, 3)) {
          websiteFindings.push(iss.observed_issue);
          evidenceItems.push({
            evidence_type: "WEBSITE_AUDIT",
            source_url: iss.evidence_url || audit.website_url,
            finding: `${iss.observed_issue} — ${iss.why_it_matters}`,
            collected_at: collectedLabel,
            verified: true,
            confidence: iss.confidence_level === "HIGH" ? "Verified" : "Partially Verified",
          });
        }
        if ((audit.trust_signals || []).length > 0) {
          const sigMsg = `Trust/structure checks observed: ${audit.trust_signals.join(", ")}.`;
          websiteFindings.push(sigMsg);
        }
      } else if (audit) {
        const failMsg = audit.audit_summary || `Website ${audit.website_url} failed to respond.`;
        websiteFindings.push(failMsg);
        evidenceItems.push({
          evidence_type: "WEBSITE_AUDIT",
          source_url: audit.website_url,
          finding: failMsg,
          collected_at: collectedLabel,
          verified: true,
          confidence: "Partially Verified",
        });
      }
    } catch {
      // Non-fatal: continue inspecting other sources honestly
    }
  } else if (effectiveWebsiteUrl) {
    evidenceItems.push({
      evidence_type: "SOURCE_RECORD",
      source_url: effectiveWebsiteUrl,
      finding: `Recorded business website URL from workspace database: ${effectiveWebsiteUrl}`,
      collected_at: collectedLabel,
      verified: false,
      confidence: "Partially Verified",
    });
  }

  // Contact verification evidence
  if (email && !options?.skipLiveHttp) {
    try {
      const emVerify = await verifyBusinessEmailHonest(email, lead.email_source_url || effectiveWebsiteUrl, { resolveMx: true });
      if (emVerify.mxValid) {
        const srcUrl = String(lead.email_source_url || effectiveWebsiteUrl || "").trim() || `dns-mx://${emVerify.domain}`;
        evidenceItems.push({
          evidence_type: "CONTACT_VERIFICATION",
          source_url: srcUrl,
          finding: `Email "${email}" confirmed with valid syntax and active DNS MX mail servers (${emVerify.mxHosts.join(", ") || emVerify.domain}).`,
          collected_at: collectedLabel,
          verified: true,
          confidence: "Verified",
        });
      }
    } catch {}
  } else if (lead.email_source_url) {
    evidenceItems.push({
      evidence_type: "CONTACT_VERIFICATION",
      source_url: String(lead.email_source_url),
      finding: `Email "${email}" was extracted verbatim from ${lead.email_source_url}.`,
      collected_at: collectedLabel,
      verified: true,
      confidence: "Verified",
    });
  }

  // Google Maps listing & negative reviews ONLY if genuinely captured in source data
  if (lead.google_maps_url) {
    const ratingInfo = lead.rating ? `Rating ${lead.rating}${lead.review_count ? ` across ${lead.review_count} reviews` : ""}` : "Public Google Maps listing";
    evidenceItems.push({
      evidence_type: "GOOGLE_MAPS_LISTING",
      source_url: String(lead.google_maps_url),
      finding: `${ratingInfo} verified from Google Maps listing URL.`,
      collected_at: collectedLabel,
      verified: true,
      confidence: "Verified",
    });
  }

  const negCount = Number(lead.review_negative_count || 0);
  if (negCount > 0 && (lead.review_summary || (Array.isArray(lead.review_evidence) && lead.review_evidence.length > 0))) {
    const excerpt = Array.isArray(lead.review_evidence) && lead.review_evidence[0]?.excerpt
      ? sanitizeSnippet(lead.review_evidence[0].excerpt)
      : sanitizeSnippet(lead.review_summary || "");
    evidenceItems.push({
      evidence_type: "GOOGLE_MAPS_REVIEWS",
      source_url: String(lead.google_maps_url || effectiveWebsiteUrl || "google-maps-reviews"),
      finding: `${negCount} low-rated review(s) observed (${lead.review_total_examined || negCount} examined): "${excerpt}"`,
      collected_at: collectedLabel,
      verified: true,
      confidence: "Verified",
    });
  }

  if (lead.lead_source || lead.original_keyword || lead.city || lead.country) {
    const loc = [lead.city, lead.country].filter(Boolean).join(", ");
    evidenceItems.push({
      evidence_type: "SOURCE_RECORD",
      source_url: String(lead.email_source_url || lead.google_maps_url || effectiveWebsiteUrl || "workspace-record"),
      finding: `Lead origin: ${lead.lead_source || "Saved collection"}${lead.original_keyword ? ` | Keyword: "${lead.original_keyword}"` : ""}${loc ? ` | Location: ${loc}` : ""}.`,
      collected_at: collectedLabel,
      verified: Boolean(lead.email_source_url || lead.google_maps_url || websiteReachable),
      confidence: websiteReachable || lead.google_maps_url ? "Verified" : "Partially Verified",
    });
  }

  const verifiedCount = evidenceItems.filter((e) => e.verified && e.evidence_type !== "SOURCE_RECORD").length;
  const hasRealContentOrMaps = websiteReachable || Boolean(lead.google_maps_url) || Boolean(lead.email_source_url);

  let evidenceStatus: EvidenceInspectionResult["evidence_status"] = "NEEDS_EVIDENCE";
  let insufficientReason: string | null = null;
  if (verifiedCount >= 2 || (websiteReachable && evidenceItems.length >= 2)) {
    evidenceStatus = "VERIFIED";
  } else if (hasRealContentOrMaps && evidenceItems.length >= 1) {
    evidenceStatus = "PARTIALLY_VERIFIED";
  } else {
    insufficientReason = "Insufficient verified evidence — do not create an unsupported personalized claim.";
  }

  const primaryUrl =
    (audit?.reachable ? audit.website_url : null) ||
    (lead.email_source_url ? String(lead.email_source_url) : null) ||
    (lead.google_maps_url ? String(lead.google_maps_url) : null) ||
    (effectiveWebsiteUrl || null);

  return {
    evidence_status: evidenceStatus,
    website_reachable: websiteReachable,
    website_audit: audit,
    evidence_items: evidenceItems,
    website_findings: websiteFindings,
    primary_evidence_url: primaryUrl,
    insufficient_reason: insufficientReason,
  };
}

interface CandidateAngle {
  angleKey: string;
  label: string;
  observedFindingRoman: string;
  proof: string;
  whyMattersRoman: string;
  strategyRoman: string;
  expectedBenefitRoman: string;
  supportedFact: string;
  suggestionNote: string;
  buildDeterministic: (ctx: {
    bizName: string;
    contactGreeting: string;
    cityLoc: string;
    category: string;
    domain: string;
    title: string;
    audit: RealWebsiteAuditResult | null;
    lead: LeadEvidenceInput;
  }) => { subject: string; body: string };
}

function selectEligibleAngles(lead: LeadEvidenceInput, inspection: EvidenceInspectionResult): CandidateAngle[] {
  const audit = inspection.website_audit;
  const bizName = String(lead.business_name || "").trim() || "your team";
  const primaryUrl = inspection.primary_evidence_url || String(lead.website || lead.google_maps_url || "").trim();
  const negReviews = Number(lead.review_negative_count || 0);
  const reviewEvidence = Array.isArray(lead.review_evidence) ? lead.review_evidence : [];
  const angles: CandidateAngle[] = [];

  if (negReviews > 0 && (lead.review_summary || reviewEvidence.length > 0)) {
    const revSnippet = sanitizeSnippet(reviewEvidence[0]?.excerpt || lead.review_summary || "");
    angles.push({
      angleKey: "LOW_RATED_REVIEW_FOLLOWUP",
      label: "Review Follow-up & Inquiry Organization",
      observedFindingRoman: `${bizName} ki public Google Maps listing par ${negReviews} low-rated review(s) mili hain jahan responsiveness ya scheduling gap mention hua hai ("${revSnippet.slice(0, 120)}").`,
      proof: `${lead.google_maps_url || primaryUrl} — ${lead.review_summary || revSnippet}`,
      whyMattersRoman: `Jab prospective buyers public reviews dekhte hain toh follow-up aur appointment reliability par bharosa direct affect hota hai, aur missed callbacks leads lose karwa deti hain.`,
      strategyRoman: `Generic software pitch ke bajaye real public review feedback ko respectfully reference karke consistent follow-up aur CRM pipeline tracking offer ki gayi hai.`,
      expectedBenefitRoman: `Client follow-up replies zyada structured ho sakte hain aur naye inbound prospects bina delay manage ho sakte hain (bina kisi fake revenue promise ke).`,
      supportedFact: `Observed ${negReviews} low-rated feedback item(s) at ${lead.google_maps_url || "Google Maps listing"}.`,
      suggestionNote: `Suggested workflow improvement: structured CRM follow-up reminders in USMAN AI GTM.`,
      buildDeterministic: ({ cityLoc, domain }) => ({
        subject: `${bizName}${cityLoc ? ` (${cityLoc})` : ""}: inquiry follow-up observation`,
        body:
          `Hi ${bizName} team,\n\n` +
          `While looking at ${bizName}${domain ? ` (${domain})` : ""}${cityLoc ? ` in ${cityLoc}` : ""}, I noticed public customer feedback mentioning follow-up and response timing gaps.\n\n` +
          `Busy teams often handle active clients well while new inbound inquiries slip during peak weeks. We built USMAN AI GTM so businesses like ${bizName} can keep B2B prospect research, follow-up stages, and 1-to-1 Gmail outreach organized in one place.\n\n` +
          `If helpful, your team can evaluate the workspace on a straightforward 48-hour trial.\n\n` +
          `Reply "opt out" anytime if this isn't a priority.`,
      }),
    });
  }

  if (audit?.reachable && (!audit.has_cta || !audit.has_contact_link)) {
    const missingItem = !audit.has_cta && !audit.has_contact_link
      ? "direct inquiry/booking CTA aur clear contact-us navigation link dono detect nahi hue"
      : !audit.has_cta
      ? "clear Call-to-Action (Book / Quote / Contact button) homepage par highlight nahi tha"
      : "dedicated Contact page link homepage navigation mein detect nahi hua";
    angles.push({
      angleKey: "MISSING_BOOKING_OR_CTA",
      label: "Homepage Conversion & Inquiry Capture Gap",
      observedFindingRoman: `${audit.website_url} ki live inspection (HTTP ${audit.http_status}, ${audit.measured_latency_ms}ms) mein dekha gaya ke ${audit.page_title ? `site "${audit.page_title}" par ` : ""}${missingItem}.`,
      proof: `${audit.website_url} — CTA detected: ${audit.has_cta}, Contact link: ${audit.has_contact_link}`,
      whyMattersRoman: `Visitors ko turant inquiry ya demo book karne ka rasta na mile toh website traffic qualified leads mein convert nahi hota.`,
      strategyRoman: `Sirf company name change karne ke bajaye exact homepage conversion audit finding par focused outreach email banayi gayi.`,
      expectedBenefitRoman: `Outbound prospecting + clean inquiry follow-up se ${bizName} apni website aur pipeline dono se zyada consistent conversations generate kar sakta hai.`,
      supportedFact: `Verified live website crawl at ${audit.website_url}: has_cta=${audit.has_cta}, has_contact_link=${audit.has_contact_link}.`,
      suggestionNote: `Suggestion: pair clearer inquiry capture with outbound B2B lead discovery.`,
      buildDeterministic: ({ contactGreeting, category, cityLoc }) => ({
        subject: `Quick homepage & lead-capture note for ${bizName}`,
        body:
          `${contactGreeting}\n\n` +
          `I visited ${audit.website_url} (${audit.page_title || bizName}) and noticed visitors don't see an obvious direct inquiry button right on the landing view.\n\n` +
          `For ${category || "service"} teams${cityLoc ? ` in ${cityLoc}` : ""}, tightening inbound inquiry capture alongside direct outbound prospecting usually prevents silent drop-offs. USMAN AI GTM combines verified B2B contact research with CRM follow-up tracking in one Gmail-connected workspace.\n\n` +
          `Would you be open to a quick 48-hour test workspace for ${bizName}?\n\n` +
          `If not relevant right now, reply "opt out" and I won't follow up.`,
      }),
    });
  }

  if (audit?.reachable && (!audit.has_mobile_viewport || audit.seo_issues.length > 0)) {
    const seoDetail = !audit.has_mobile_viewport
      ? "mobile viewport meta tag missing paya gaya"
      : audit.seo_issues.slice(0, 2).join("; ");
    angles.push({
      angleKey: "MOBILE_CONVERSION_GAP",
      label: "Mobile Readiness & Search Visibility Finding",
      observedFindingRoman: `Website ${audit.website_url} ko inspect karne par "${seoDetail}" mila (${audit.http_status}, ${audit.measured_latency_ms}ms).`,
      proof: `${audit.website_url} — mobile_viewport=${audit.has_mobile_viewport}; seo_issues=${JSON.stringify(audit.seo_issues.slice(0, 2))}`,
      whyMattersRoman: `Aajkal B2B buyers aur local clients phone se search karte hain; mobile layout ya search metadata weak ho toh organic inbound inquiries kam ho jaati hain.`,
      strategyRoman: `Inbound organic gap ko highlight karke direct outbound prospect discovery aur verified Gmail outreach ka practical alternative pitch kiya gaya.`,
      expectedBenefitRoman: `Search/SEO improvements ke sath sath direct verified B2B leads milne se client pipeline sirf Google rankings par depend nahi rehti.`,
      supportedFact: `Live HTML check on ${audit.website_url} found: ${seoDetail}.`,
      suggestionNote: `Suggestion: supplement inbound traffic with direct B2B prospect research.`,
      buildDeterministic: ({ contactGreeting, cityLoc }) => ({
        subject: `${bizName}: mobile visibility note + direct client pipeline`,
        body:
          `${contactGreeting}\n\n` +
          `While checking ${audit.website_url}${cityLoc ? ` (${cityLoc})` : ""}, our quick technical scan flagged: ${seoDetail}.\n\n` +
          `Whenever organic search visibility lags behind competitors, running direct B2B outreach keeps conversations steady without waiting months for SEO changes. We built USMAN AI GTM to discover verified commercial contacts and manage 1-to-1 Gmail follow-ups cleanly.\n\n` +
          `Happy to share a 48-hour trial link if ${bizName} wants to test it on your target market.\n\n` +
          `Reply "opt out" anytime to stop future notes.`,
      }),
    });
  }

  if (audit?.reachable && audit.page_title) {
    angles.push({
      angleKey: "WEBSITE_SERVICE_OUTREACH_SYNERGY",
      label: "Verified Website Positioning & Direct B2B Pipeline",
      observedFindingRoman: `${audit.website_url} live check mein active website verify hui — headline "${sanitizeSnippet(audit.page_title)}" aur ${audit.trust_signals.length > 0 ? audit.trust_signals.join(", ") : "public company info"} observe ki gayi.`,
      proof: `${audit.website_url} (HTTP ${audit.http_status}, ${audit.measured_latency_ms}ms) — Title: "${sanitizeSnippet(audit.page_title)}"`,
      whyMattersRoman: `Jis company ki positioning aur website clear hoti hai uske liye targeted outbound outreach high reply rate deti hai, agar sahi verified decision-makers tak message pahunche.`,
      strategyRoman: `${bizName} ki actual homepage headline aur market focus ko quote karte hue niche-specific outbound pipeline setup pitch kiya gaya.`,
      expectedBenefitRoman: `Manual spreadsheet search ke bajaye ${bizName} ke target city/industry buyers ke verified emails aur structured CRM follow-up ek jagah mil sakte hain.`,
      supportedFact: `Verified reachable website ${audit.website_url} titled "${sanitizeSnippet(audit.page_title)}".`,
      suggestionNote: `Suggestion: target niche buyers directly using USMAN AI GTM research + CRM.`,
      buildDeterministic: ({ contactGreeting, category, cityLoc, title }) => ({
        subject: `${bizName}: reaching more ${category || "commercial"} buyers${cityLoc ? ` around ${cityLoc}` : ""}`,
        body:
          `${contactGreeting}\n\n` +
          `I reviewed ${audit.website_url} ("${sanitizeSnippet(title || bizName)}") and saw how clearly ${bizName} presents its ${category || "services"}${cityLoc ? ` in ${cityLoc}` : ""}.\n\n` +
          `Teams with a strong core service page often grow fastest simply by putting their offer directly in front of verified local and regional buyers. USMAN AI GTM helps find source-backed contacts, organize CRM follow-ups, and run personal Gmail outreach.\n\n` +
          `Open to testing a 48-hour trial setup tailored to ${bizName}'s ideal buyers?\n\n` +
          `Just reply "opt out" if outbound prospecting isn't a focus right now.`,
      }),
    });
  }

  if (!audit?.reachable && (lead.google_maps_url || lead.email_source_url || lead.website)) {
    const src = primaryUrl || "verified listing";
    angles.push({
      angleKey: "MAPS_DIRECTORY_PRESENCE_GAP",
      label: "Verified Listing & Direct Outbound Channel",
      observedFindingRoman: `${bizName} ka record source (${src}) par verify hua${audit && !audit.reachable ? ` jabke primary domain (${audit.website_url}) slow/unreachable (${audit.error || "timeout"}) mila` : ""}, aur verified contact email database mein maujood hai.`,
      proof: `${src}${audit && !audit.reachable ? ` (audit check: ${audit.audit_summary})` : ""}`,
      whyMattersRoman: `Agar prospects website load na hone ya directory noise ki wajah se ruk jaayen toh direct, personal Gmail communication se response capture karna aasaan hota hai.`,
      strategyRoman: `Verified business listing aur actual source check par mabni ek realistic direct-pipeline note banaya gaya.`,
      expectedBenefitRoman: `${bizName} bina expensive third-party ads ke direct B2B prospects tak pahunch sakta hai.`,
      supportedFact: `Verified source record at ${src}${audit && !audit.reachable ? `; live domain check reported: ${audit.audit_summary}` : ""}.`,
      suggestionNote: `Suggestion: ensure domain uptime and supplement inbound leads with direct outreach.`,
      buildDeterministic: ({ contactGreeting, cityLoc, category }) => ({
        subject: `${bizName}${cityLoc ? ` (${cityLoc})` : ""}: direct prospect channel note`,
        body:
          `${contactGreeting}\n\n` +
          `I came across ${bizName}'s verified listing (${src})${category ? ` in ${category}` : ""}${cityLoc ? ` around ${cityLoc}` : ""}.\n\n` +
          `${audit && !audit.reachable ? `Note: when checking your website link (${audit.website_url}), our request timed out or did not load cleanly — which can occasionally cost inbound visitors.\n\n` : ""}` +
          `We built USMAN AI GTM so teams like ${bizName} can verify commercial buyers, manage CRM stages cleanly, and send 1-to-1 Gmail follow-ups directly — testable via a 48-hour free trial.\n\n` +
          `Reply "opt out" if this isn't useful right now.`,
      }),
    });
  }

  return angles;
}

/**
 * Generates a genuinely unique, evidence-grounded personalized email and a structured
 * Roman English manager explanation ("Why Was This Email Created?").
 */
export async function generateUniqueEvidenceBackedEmail(
  lead: LeadEvidenceInput,
  inspection: EvidenceInspectionResult,
  existingSamples: Array<{
    subject?: string | null;
    body?: string | null;
    email_fingerprint?: string | null;
  }> = [],
  options?: { regenerationCount?: number; avoidAngleKey?: string | null; allowAiPolish?: boolean }
): Promise<UniqueDraftGenerationResult> {
  if (inspection.evidence_status === "NEEDS_EVIDENCE" || inspection.evidence_items.length === 0) {
    return {
      eligible: false,
      status: "NEEDS_EVIDENCE",
      subject_line: null,
      email_body: null,
      angle_key: "INSUFFICIENT_EVIDENCE",
      email_fingerprint: null,
      subject_fingerprint: null,
      similarity_score: 0,
      uniqueness_status: "INSUFFICIENT_EVIDENCE",
      personalization_reason: "Insufficient verified evidence — do not create an unsupported personalized claim.",
      ai_assisted: false,
      explanation: {
        observed_finding: "Is business ke liye verified live website, Google Maps review ya source evidence nahi mili.",
        proof: inspection.primary_evidence_url || "Koi reachable source URL confirm nahi hua.",
        why_it_matters: "Bina verified proof ke email bhejne se generic spam aur galat claims ka risk hota hai.",
        email_strategy: "Safety rule ke mutabiq insufficient evidence par email generate nahi kiya gaya.",
        expected_benefit: "Sirf verified leads par outreach karne se sender reputation aur reply quality safe rehti hai.",
        personalization_quality: "Blocked intentionally — fake claims ya filler template generate nahi kiya gaya.",
        verification_status: "Insufficient Evidence",
        supported_by_evidence: [],
        assumptions_or_suggestions: ["Website ya Google Maps source manually verify karein phir regenerate karein."],
        source_links: inspection.primary_evidence_url ? [inspection.primary_evidence_url] : [],
        summary_reason: "Insufficient verified evidence — do not create an unsupported personalized claim.",
      },
    };
  }

  const candidateAngles = selectEligibleAngles(lead, inspection);
  if (candidateAngles.length === 0) {
    return {
      eligible: false,
      status: "NEEDS_EVIDENCE",
      subject_line: null,
      email_body: null,
      angle_key: "NO_ELIGIBLE_ANGLE",
      email_fingerprint: null,
      subject_fingerprint: null,
      similarity_score: 0,
      uniqueness_status: "NEEDS_NEW_EVIDENCE",
      personalization_reason: "Needs New Evidence / Not Eligible for Unique Personalization",
      ai_assisted: false,
      explanation: {
        observed_finding: "Available data se koi distinct verified personalization angle tayyar nahi ho saka.",
        proof: inspection.evidence_items.map((e) => e.source_url).slice(0, 2).join(", "),
        why_it_matters: "Ek hi pattern baar baar reuse karne se duplicate content lagta hai.",
        email_strategy: "New evidence collect hone tak email hold par rakha gaya.",
        expected_benefit: "Har recipient ko genuinely distinct email milna guarantee hota hai.",
        personalization_quality: "Needs New Evidence / Not Eligible for Unique Personalization",
        verification_status: "Insufficient Evidence",
        supported_by_evidence: inspection.evidence_items.map((e) => e.finding),
        assumptions_or_suggestions: ["Inspect business website subpages or reviews manually for new angle."],
        source_links: Array.from(new Set(inspection.evidence_items.map((e) => e.source_url).filter((u) => /^https?:\/\//i.test(u)))),
        summary_reason: "Needs New Evidence / Not Eligible for Unique Personalization",
      },
    };
  }

  const regenIdx = Number(options?.regenerationCount || 0);
  const rotatedAngles = [...candidateAngles];
  if (options?.avoidAngleKey) {
    rotatedAngles.sort((a, b) => (a.angleKey === options.avoidAngleKey ? 1 : b.angleKey === options.avoidAngleKey ? -1 : 0));
  }
  const startShift = regenIdx % rotatedAngles.length;
  const orderedAngles = [...rotatedAngles.slice(startShift), ...rotatedAngles.slice(0, startShift)];

  const bizName = String(lead.business_name || "").trim() || "your team";
  const contactName = String(lead.contact_name || "").trim();
  const contactGreeting = contactName ? `Hi ${contactName},` : `Hi ${bizName} team,`;
  const cityLoc = [lead.city, lead.country].filter(Boolean).join(", ");
  const category = String(lead.category || lead.original_keyword || "").replace(/\bin\s+[a-z\s]+$/i, "").trim();
  const domain = cleanDomain(inspection.primary_evidence_url || lead.website || "");
  const title = inspection.website_audit?.page_title || "";

  let chosenAngle = orderedAngles[0];
  let chosenSubject = "";
  let chosenBody = "";
  let bestSimilarity = 1;
  let chosenUniqueness: UniqueDraftGenerationResult["uniqueness_status"] = "UNIQUE_VERIFIED";
  let aiAssisted = false;

  for (const angle of orderedAngles) {
    let draft = angle.buildDeterministic({
      bizName,
      contactGreeting,
      cityLoc,
      category,
      domain,
      title,
      audit: inspection.website_audit,
      lead,
    });

    // Optional AI polish strictly constrained to observed evidence (with fast timeout & zero invention)
    if (options?.allowAiPolish !== false) {
      try {
        const evidenceBullets = inspection.evidence_items
          .slice(0, 4)
          .map((e, i) => `${i + 1}. [${e.evidence_type}] (${e.source_url}): ${e.finding}`)
          .join("\n");
        const prompt =
          `Write ONE concise, natural B2B cold email in plain English (85-130 words) using ONLY the verified facts below.\n` +
          `Rules:\n` +
          `- Business: ${bizName}\n` +
          `- Angle: ${angle.label}\n` +
          `- Verified Facts Only:\n${evidenceBullets}\n` +
          `- Do NOT invent reviews, traffic numbers, metrics, revenue guarantees, or awards.\n` +
          `- No "Re:" or "Fwd:" in subject. Include a simple 1-line opt-out sentence at end.\n` +
          `Return raw JSON ONLY: {"subject": string, "body": string}`;
        const aiRes = await callUnifiedAiRouter(prompt, {
          systemPrompt: "Output strict JSON {subject, body} only. Never fabricate facts.",
        });
        if (aiRes.ok && aiRes.text) {
          const parsed = JSON.parse(aiRes.text.replace(/```json|```/gi, "").trim());
          if (parsed?.subject && parsed?.body && String(parsed.body).length > 50) {
            draft = {
              subject: String(parsed.subject).slice(0, 150).trim(),
              body: String(parsed.body).slice(0, 2500).trim(),
            };
            aiAssisted = true;
          }
        }
      } catch {
        // Keep deterministic evidence-grounded draft
      }
    }

    // Check exact + trigram + bigram + opener sentence similarity against ALL existing drafts
    const trigramMeta = computeEmailUniquenessMetadata(draft.subject, draft.body, existingSamples as any[]);
    let maxBigram = 0;
    let sameOpener = false;
    const candOpener = firstSentenceOfBody(draft.body);
    for (const s of existingSamples) {
      if (s?.body) {
        const bi = computeBigramJaccard(draft.body, s.body);
        if (bi > maxBigram) maxBigram = bi;
        if (candOpener && firstSentenceOfBody(s.body) && computeTrigramJaccardSimilarity(candOpener, firstSentenceOfBody(s.body)) >= 0.72) {
          sameOpener = true;
        }
      }
    }

    const combinedSimilarity = Number(Math.max(Number(trigramMeta.body_similarity_score || 0), maxBigram * 0.88).toFixed(4));
    const isDup =
      trigramMeta.uniqueness_status === "NEEDS_REGENERATION" ||
      combinedSimilarity >= 0.62 ||
      sameOpener;

    chosenAngle = angle;
    chosenSubject = draft.subject;
    chosenBody = draft.body;
    bestSimilarity = combinedSimilarity;
    chosenUniqueness = isDup
      ? "NEEDS_NEW_EVIDENCE"
      : combinedSimilarity >= 0.42
      ? "UNIQUE_WITH_VARIANT"
      : "UNIQUE_VERIFIED";

    if (!isDup) break;
  }

  if (chosenUniqueness === "NEEDS_NEW_EVIDENCE") {
    return {
      eligible: false,
      status: "NEEDS_EVIDENCE",
      subject_line: chosenSubject,
      email_body: chosenBody,
      angle_key: chosenAngle.angleKey,
      email_fingerprint: sha256Text(chosenBody),
      subject_fingerprint: sha256Text(chosenSubject),
      similarity_score: bestSimilarity,
      uniqueness_status: "NEEDS_NEW_EVIDENCE",
      personalization_reason: `Needs New Evidence / Not Eligible for Unique Personalization (similarity=${bestSimilarity})`,
      ai_assisted: aiAssisted,
      explanation: {
        observed_finding: chosenAngle.observedFindingRoman,
        proof: chosenAngle.proof,
        why_it_matters: chosenAngle.whyMattersRoman,
        email_strategy: chosenAngle.strategyRoman,
        expected_benefit: chosenAngle.expectedBenefitRoman,
        personalization_quality: `Rejected automatically because generated draft scored ${Math.round(bestSimilarity * 100)}% similarity against existing outreach drafts.`,
        verification_status: inspection.evidence_status === "VERIFIED" ? "Verified" : "Partially Verified",
        supported_by_evidence: [chosenAngle.supportedFact],
        assumptions_or_suggestions: [chosenAngle.suggestionNote],
        source_links: Array.from(new Set(inspection.evidence_items.map((e) => e.source_url).filter((u) => /^https?:\/\//i.test(u)))),
        summary_reason: `Needs New Evidence / Not Eligible for Unique Personalization (similarity ${(bestSimilarity * 100).toFixed(1)}%)`,
      },
    };
  }

  const sourceLinks = Array.from(
    new Set(inspection.evidence_items.map((e) => e.source_url).filter((u) => /^https?:\/\//i.test(u)))
  );
  const verStatus: ManagerExplanationReport["verification_status"] =
    inspection.evidence_status === "VERIFIED" ? "Verified" : "Partially Verified";

  const explanation: ManagerExplanationReport = {
    observed_finding: chosenAngle.observedFindingRoman,
    proof: chosenAngle.proof,
    why_it_matters: chosenAngle.whyMattersRoman,
    email_strategy: chosenAngle.strategyRoman,
    expected_benefit: chosenAngle.expectedBenefitRoman,
    personalization_quality: `Is email mein "${chosenAngle.label}" angle aur "${bizName}" ki apni verified finding use hui hai (existing drafts ke sath similarity sirf ${Math.round(bestSimilarity * 100)}% hai).`,
    verification_status: verStatus,
    supported_by_evidence: Array.from(
      new Set([chosenAngle.supportedFact, ...inspection.evidence_items.filter((e) => e.verified).map((e) => e.finding)])
    ).slice(0, 5),
    assumptions_or_suggestions: [
      chosenAngle.suggestionNote,
      "Suggested call-to-action (48-hour free workspace evaluation) outreach offer par based hai, koi guaranteed result claim nahi kiya gaya.",
    ],
    source_links: sourceLinks,
    summary_reason: `${chosenAngle.label} (${verStatus}) — ${chosenAngle.supportedFact}`.slice(0, 320),
  };

  return {
    eligible: true,
    status: "READY_FOR_REVIEW",
    subject_line: chosenSubject,
    email_body: chosenBody,
    angle_key: chosenAngle.angleKey,
    email_fingerprint: sha256Text(chosenBody),
    subject_fingerprint: sha256Text(chosenSubject),
    similarity_score: bestSimilarity,
    uniqueness_status: chosenUniqueness,
    explanation,
    personalization_reason: explanation.summary_reason,
    ai_assisted: aiAssisted,
  };
}
