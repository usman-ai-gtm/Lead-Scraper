import crypto from "node:crypto";
import { callUnifiedAiRouter } from "@/lib/ai-router";
import { cleanDomain } from "@/lib/enrichment-website-researcher";
import { sanitizeSnippet } from "@/lib/enrichment-intelligence";
import { assertSafeOutboundHttpUrl } from "@/lib/workflow-engine";

export interface AutopilotPlanInput {
  name?: string;
  industry: string;
  businessType?: string;
  targetCountry: string;
  targetCity?: string;
  keywords: string[];
  targetProfile?: string;
  campaignObjective?: string;
  exclusions?: string;
  desiredLeads?: number;
}

export interface AutopilotExecutionPlan {
  campaignName: string;
  intentSummary: string;
  suggestedCategories: string[];
  keywordGroups: Array<{ group: string; keywords: string[]; intent: string }>;
  excludedPatterns: string[];
  estimatedSearchCalls: number;
  providerGuidance: string;
  recommendedStages: string[];
  generatedBy: "ai" | "deterministic";
}

export async function planAutopilotCampaign(input: AutopilotPlanInput): Promise<AutopilotExecutionPlan> {
  const industry = String(input.industry || "B2B Services").trim();
  const bizType = String(input.businessType || industry).trim();
  const country = String(input.targetCountry || "United States").trim();
  const city = String(input.targetCity || "").trim();
  const desired = Math.max(5, Math.min(500, Number(input.desiredLeads || 25)));
  const locationLabel = [city, country].filter(Boolean).join(", ");
  const exclusions = String(input.exclusions || "")
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);

  const seedKeywords = Array.isArray(input.keywords) && input.keywords.length > 0
    ? input.keywords.map((k) => String(k || "").trim()).filter(Boolean)
    : [`${bizType}${locationLabel ? ` in ${locationLabel}` : ""}`];

  const deterministicVariations: Array<{ group: string; keywords: string[]; intent: string }> = [
    {
      group: "Primary Commercial Intent",
      keywords: seedKeywords.slice(0, 8),
      intent: "Direct business discovery matching user-supplied commercial keywords",
    },
    {
      group: "Regional B2B Variations",
      keywords: [
        `${industry} companies${locationLabel ? ` in ${locationLabel}` : ""}`,
        `${bizType} agencies${locationLabel ? ` in ${locationLabel}` : ""}`,
      ].filter((kw) => !seedKeywords.some((s) => s.toLowerCase() === kw.toLowerCase())),
      intent: "Adjacent category discovery avoiding irrelevant consumer/directory results",
    },
  ].filter((g) => g.keywords.length > 0);

  let plan: AutopilotExecutionPlan = {
    campaignName: String(input.name || `${industry}${city ? ` - ${city}` : ` - ${country}`} Autopilot`).slice(0, 140),
    intentSummary: `Discover verified ${bizType} businesses in ${locationLabel || country} aligned with "${input.campaignObjective || "B2B outbound growth"}".`,
    suggestedCategories: [industry, bizType].filter(Boolean),
    keywordGroups: deterministicVariations,
    excludedPatterns: exclusions,
    estimatedSearchCalls: Math.ceil(desired / 10) * Math.max(1, seedKeywords.length),
    providerGuidance: "Uses configured search providers with automatic fallback and website crawl rate-limiting. Local Chrome agent required only for interactive Google Maps URL capture.",
    recommendedStages: [
      "KEYWORDS",
      "LEAD_DISCOVERY",
      "CONTACT_ENRICHMENT",
      "WEBSITE_ANALYSIS",
      "REVIEW_INTELLIGENCE",
      "AI_PERSONALIZATION",
      "CRM",
      "CAMPAIGN_QUEUE",
    ],
    generatedBy: "deterministic",
  };

  try {
    const prompt = [
      `Plan a focused B2B lead discovery strategy in strict JSON only.`,
      `Industry: ${industry}`,
      `Business Type: ${bizType}`,
      `Target Market: ${locationLabel || country}`,
      `User Seeds: ${seedKeywords.join(" | ")}`,
      `Target Customer Profile: ${input.targetProfile || "Commercial SMB & mid-market decision-makers"}`,
      `Objective: ${input.campaignObjective || "Book discovery calls"}`,
      `Exclusions: ${exclusions.join(", ") || "None"}`,
      `Desired Leads: ${desired}`,
      `Return valid JSON matching: {"intentSummary":string,"suggestedCategories":string[],"keywordGroups":[{"group":string,"keywords":string[],"intent":string}]}. Keep keywords concise, non-spammy, max 3 groups of up to 4 keywords each.`,
    ].join("\n");
    const aiRes = await callUnifiedAiRouter(prompt, {
      systemPrompt: "You are a disciplined B2B GTM strategist. Output raw JSON only, no markdown fences, no invented claims.",
    });
    if (aiRes.ok && aiRes.text) {
      const cleaned = aiRes.text.replace(/```json|```/gi, "").trim();
      const parsed = JSON.parse(cleaned);
      if (parsed && Array.isArray(parsed.keywordGroups) && parsed.keywordGroups.length > 0) {
        plan = {
          ...plan,
          intentSummary: String(parsed.intentSummary || plan.intentSummary).slice(0, 400),
          suggestedCategories: Array.isArray(parsed.suggestedCategories) && parsed.suggestedCategories.length > 0
            ? parsed.suggestedCategories.slice(0, 6).map((c: any) => String(c))
            : plan.suggestedCategories,
          keywordGroups: parsed.keywordGroups.slice(0, 4).map((g: any) => ({
            group: String(g.group || "Keyword Group").slice(0, 80),
            keywords: Array.isArray(g.keywords) ? g.keywords.slice(0, 5).map((k: any) => String(k).trim()).filter(Boolean) : [],
            intent: String(g.intent || "Commercial B2B discovery").slice(0, 200),
          })).filter((g: any) => g.keywords.length > 0),
          generatedBy: "ai",
        };
      }
    }
  } catch {}

  return plan;
}

export interface WebsiteAuditIssue {
  observed_issue: string;
  evidence_url: string;
  why_it_matters: string;
  suggested_improvement: string;
  confidence_level: "HIGH" | "MEDIUM" | "LOW";
}

export interface RealWebsiteAuditResult {
  website_url: string;
  normalized_domain: string;
  http_status: number | null;
  measured_latency_ms: number;
  page_title: string | null;
  meta_description: string | null;
  has_cta: boolean;
  has_mobile_viewport: boolean;
  has_contact_link: boolean;
  has_email_or_phone: boolean;
  broken_links: Array<{ url: string; status: number | string }>;
  seo_issues: string[];
  trust_signals: string[];
  observed_issues: WebsiteAuditIssue[];
  audit_summary: string;
  confidence_level: "HIGH" | "MEDIUM" | "LOW";
  reachable: boolean;
  error?: string;
}

export async function runRealWebsiteAudit(rawUrl: string): Promise<RealWebsiteAuditResult> {
  const inputUrl = rawUrl.trim().startsWith("http") ? rawUrl.trim() : `https://${rawUrl.trim()}`;
  const safeUrl = await assertSafeOutboundHttpUrl(inputUrl);
  const targetStr = safeUrl.toString();
  const domain = cleanDomain(targetStr);

  const startedAt = Date.now();
  let resp: Response;
  try {
    resp = await fetch(targetStr, {
      redirect: "follow",
      signal: AbortSignal.timeout(7500),
      headers: {
        "User-Agent": "UsmanAIGTM-WebsiteAudit/1.0 (+https://lead-scraper-mxs5.vercel.app)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
  } catch (e: any) {
    const ms = Date.now() - startedAt;
    return {
      website_url: targetStr,
      normalized_domain: domain,
      http_status: null,
      measured_latency_ms: ms,
      page_title: null,
      meta_description: null,
      has_cta: false,
      has_mobile_viewport: false,
      has_contact_link: false,
      has_email_or_phone: false,
      broken_links: [],
      seo_issues: [`Site did not respond (${e?.message || "timeout/network error"})`],
      trust_signals: [],
      observed_issues: [
        {
          observed_issue: `Website could not be reached (${e?.message || "connection error"})`,
          evidence_url: targetStr,
          why_it_matters: "Prospects visiting an unreachable or timing-out website cannot request quotes or verify services.",
          suggested_improvement: "Verify DNS, SSL certificate, and hosting uptime on the primary domain.",
          confidence_level: "HIGH",
        },
      ],
      audit_summary: `Unable to reach ${targetStr} (${e?.message || "connection failed"}) in ${ms}ms.`,
      confidence_level: "HIGH",
      reachable: false,
      error: e?.message || "Connection failed",
    };
  }

  const measuredMs = Date.now() - startedAt;
  const finalUrl = resp.url || targetStr;
  const html = (await resp.text().catch(() => "")).slice(0, 260000);
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const viewportMatch = /<meta[^>]+name=["']viewport["']/i.test(html);

  const pageTitle = sanitizeSnippet(titleMatch?.[1] || "") || null;
  const metaDesc = sanitizeSnippet(descMatch?.[1] || "") || null;
  const h1Text = sanitizeSnippet(h1Match?.[1] || "");

  const visibleText = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const hasCta = /\b(book|schedule|get a quote|request quote|free consultation|contact us|get started|call now)\b/i.test(
    visibleText.slice(0, 12000)
  );
  const hasEmailInHtml = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(html);
  const hasPhoneInHtml = /href=["']tel:|(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/.test(html);

  const linkMatches = Array.from(html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>/gi)).slice(0, 25);
  let hasContactLink = false;
  const internalLinks: string[] = [];
  for (const m of linkMatches) {
    try {
      const u = new URL(m[1], finalUrl);
      if (/contact|quote|book|appointment/i.test(u.pathname)) hasContactLink = true;
      if (cleanDomain(u.toString()) === domain && internalLinks.length < 3 && u.toString() !== finalUrl) {
        internalLinks.push(u.toString());
      }
    } catch {}
  }

  // Probe up to 3 internal links honestly
  const brokenLinks: Array<{ url: string; status: number | string }> = [];
  for (const link of internalLinks) {
    try {
      const r = await fetch(link, { method: "HEAD", signal: AbortSignal.timeout(3000) }).catch(() =>
        fetch(link, { method: "GET", signal: AbortSignal.timeout(3000) })
      );
      if (r.status >= 400) {
        brokenLinks.push({ url: link, status: r.status });
      }
    } catch {
      brokenLinks.push({ url: link, status: "TIMEOUT" });
    }
  }

  const trustSignals: string[] = [];
  if (finalUrl.startsWith("https://")) trustSignals.push("HTTPS encryption active");
  if (/privacy/i.test(html)) trustSignals.push("Privacy policy link detected");
  if (/testimonial|reviews|case stud|clients/i.test(visibleText)) trustSignals.push("Social proof / client section detected");

  const seoIssues: string[] = [];
  const observedIssues: WebsiteAuditIssue[] = [];

  if (!finalUrl.startsWith("https://")) {
    seoIssues.push("Site loaded over insecure HTTP instead of HTTPS");
    observedIssues.push({
      observed_issue: "Primary page is not enforcing HTTPS",
      evidence_url: finalUrl,
      why_it_matters: "Browsers mark non-HTTPS forms as 'Not Secure', lowering inquiry conversion.",
      suggested_improvement: "Enable SSL/TLS and automatic HTTP->HTTPS redirect.",
      confidence_level: "HIGH",
    });
  }
  if (!pageTitle || pageTitle.length < 10) {
    seoIssues.push("Missing or weak HTML <title> tag");
    observedIssues.push({
      observed_issue: pageTitle ? `Short HTML <title> ("${pageTitle}")` : "Missing HTML <title> tag",
      evidence_url: finalUrl,
      why_it_matters: "Search engines and prospects rely on the page title to identify services and service area.",
      suggested_improvement: "Set a descriptive 45-60 character <title> combining core service and city.",
      confidence_level: "HIGH",
    });
  }
  if (!metaDesc) {
    seoIssues.push("Missing <meta name='description'> tag");
    observedIssues.push({
      observed_issue: "No meta description tag found on homepage",
      evidence_url: finalUrl,
      why_it_matters: "Google search snippets pull unstructured text when meta description is omitted.",
      suggested_improvement: "Write a 140-160 character meta description summarizing offer and CTA.",
      confidence_level: "HIGH",
    });
  }
  if (!h1Text) {
    seoIssues.push("Missing visible <h1> primary heading");
  }
  if (!viewportMatch) {
    seoIssues.push("Missing responsive mobile <meta name='viewport'> tag");
    observedIssues.push({
      observed_issue: "No mobile viewport meta tag detected",
      evidence_url: finalUrl,
      why_it_matters: "Mobile visitors may see scaled desktop layouts that hurt booking & click-to-call conversion.",
      suggested_improvement: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.',
      confidence_level: "HIGH",
    });
  }
  if (!hasCta) {
    observedIssues.push({
      observed_issue: "No clear action CTA phrase ('Book', 'Quote', 'Schedule', 'Contact') detected in homepage copy",
      evidence_url: finalUrl,
      why_it_matters: "Visitors with immediate buying intent lack an obvious next conversion step.",
      suggested_improvement: "Place a visible above-the-fold inquiry or consultation button.",
      confidence_level: "MEDIUM",
    });
  }
  if (!hasContactLink && !hasEmailInHtml && !hasPhoneInHtml) {
    observedIssues.push({
      observed_issue: "No direct public email, phone link, or Contact route found on homepage",
      evidence_url: finalUrl,
      why_it_matters: "Commercial buyers wanting quick vendor outreach cannot reach the team effortlessly.",
      suggested_improvement: "Publish an explicit Contact route and clickable phone/email details.",
      confidence_level: "HIGH",
    });
  }
  if (measuredMs > 2500) {
    observedIssues.push({
      observed_issue: `Slow initial HTML server response (${measuredMs}ms)`,
      evidence_url: finalUrl,
      why_it_matters: "Slow first-byte latency increases prospect bounce rate before content loads.",
      suggested_improvement: "Enable page caching/CDN edge delivery and compress heavy server responses.",
      confidence_level: "HIGH",
    });
  }
  for (const bl of brokenLinks) {
    observedIssues.push({
      observed_issue: `Checked internal link returned ${bl.status}`,
      evidence_url: bl.url,
      why_it_matters: "Broken navigation links reduce search trust and interrupt prospect journeys.",
      suggested_improvement: "Fix or redirect the broken URL path cleanly.",
      confidence_level: "HIGH",
    });
  }

  return {
    website_url: finalUrl,
    normalized_domain: domain,
    http_status: resp.status,
    measured_latency_ms: measuredMs,
    page_title: pageTitle,
    meta_description: metaDesc,
    has_cta: hasCta,
    has_mobile_viewport: viewportMatch,
    has_contact_link: hasContactLink,
    has_email_or_phone: hasEmailInHtml || hasPhoneInHtml,
    broken_links: brokenLinks,
    seo_issues: seoIssues,
    trust_signals: trustSignals,
    observed_issues: observedIssues,
    audit_summary: `HTTP ${resp.status} in ${measuredMs}ms. Title: ${pageTitle || "Missing"}. Observed ${observedIssues.length} actionable issue(s), ${trustSignals.length} trust signal(s).`,
    confidence_level: html.length > 200 ? "HIGH" : "MEDIUM",
    reachable: resp.ok,
  };
}

export interface LeadScoringRules {
  targetCategoryKeywords?: string[];
  targetCountries?: string[];
  weightWebsite?: number;
  weightEmail?: number;
  weightPhone?: number;
  weightCategoryMatch?: number;
  weightAuditOpportunities?: number;
  weightReviewSignals?: number;
}

export function scoreAutopilotLead(lead: any, rules: LeadScoringRules = {}, audit?: any) {
  const weights = {
    website: Number(rules.weightWebsite ?? 15),
    email: Number(rules.weightEmail ?? 25),
    phone: Number(rules.weightPhone ?? 15),
    categoryMatch: Number(rules.weightCategoryMatch ?? 15),
    auditOpp: Number(rules.weightAuditOpportunities ?? 20),
    reviewSig: Number(rules.weightReviewSignals ?? 10),
  };

  let score = 0;
  const reasons: string[] = [];
  const missing: string[] = [];

  if (lead.website) {
    score += weights.website;
    reasons.push(`Official website observed (${lead.website})`);
  } else {
    missing.push("Official website missing");
  }

  if (lead.email && String(lead.email).includes("@")) {
    score += weights.email;
    reasons.push(`Public email available (${lead.email_status_v2 || lead.email_status || "Listed"})`);
  } else {
    missing.push("Verified public email missing");
  }

  if (lead.phone && !["Not Listed", "Not Found"].includes(String(lead.phone))) {
    score += weights.phone;
    reasons.push("Public phone number available");
  } else {
    missing.push("Public phone number missing");
  }

  const catList = Array.isArray(rules.targetCategoryKeywords) ? rules.targetCategoryKeywords : [];
  const catText = `${lead.category || ""} ${lead.industry || ""} ${lead.search_keyword || ""} ${lead.business_name || ""}`.toLowerCase();
  if (catList.length === 0 || catList.some((k) => catText.includes(String(k).toLowerCase()))) {
    if (lead.category || lead.industry || lead.search_keyword) {
      score += weights.categoryMatch;
      reasons.push(`Matches target category/keyword context`);
    } else {
      missing.push("Business category unspecified");
    }
  }

  const issuesCount = Array.isArray(audit?.observed_issues)
    ? audit.observed_issues.length
    : Number(lead.enrichment_data?.observed_issues_count || 0);
  if (issuesCount > 0) {
    score += Math.min(weights.auditOpp, issuesCount * 7);
    reasons.push(`${issuesCount} concrete website audit opportunity/issues identified`);
  } else if (!lead.website) {
    missing.push("Website audit unavailable without site URL");
  }

  const ratingVal = lead.rating != null ? Number(lead.rating) : null;
  if (ratingVal !== null && ratingVal > 0 && ratingVal < 4.5) {
    score += weights.reviewSig;
    reasons.push(`Public rating ${ratingVal}★ indicates conversion/reputation upside`);
  } else if (ratingVal !== null) {
    score += Math.round(weights.reviewSig * 0.5);
    reasons.push(`Public rating ${ratingVal}★ verified`);
  } else {
    missing.push("Public review rating not captured");
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const priority: "High" | "Good" | "Medium" | "Low" =
    clamped >= 75 ? "High" : clamped >= 55 ? "Good" : clamped >= 35 ? "Medium" : "Low";

  const nextAction =
    lead.email && issuesCount > 0
      ? "Generate evidence-backed email draft citing website audit findings (Pending Human Approval)."
      : lead.phone
      ? "Assign to CRM call/WhatsApp assisted follow-up queue."
      : lead.website
      ? "Run Website Contact Enrichment first to locate public email/phone."
      : "Enrich public Google Maps listing before outreach.";

  return {
    score: clamped,
    priority,
    qualification_reason: reasons.length > 0 ? reasons.join(" • ") : "Minimal evidence collected yet",
    missing_information: missing,
    recommended_next_action: nextAction,
  };
}

export type ReplyCategory =
  | "Interested"
  | "Not Interested"
  | "Needs More Information"
  | "Meeting Request"
  | "Price Inquiry"
  | "Out of Office"
  | "Unsubscribe"
  | "Complaint"
  | "Other";

export async function classifyAndDraftReply(input: {
  businessName?: string;
  senderEmail: string;
  subject?: string;
  replyText: string;
}): Promise<{
  classification: ReplyCategory;
  confidence: number;
  shouldSuppress: boolean;
  crmStage: string;
  suggestedReplySubject: string;
  suggestedReplyBody: string;
}> {
  const txt = String(input.replyText || "").trim();
  const low = txt.toLowerCase();
  const biz = String(input.businessName || "there").trim();

  let classification: ReplyCategory = "Other";
  let confidence = 0.78;
  let shouldSuppress = false;
  let crmStage = "CONTACTED";

  if (/\b(unsubscribe|remove me|stop emailing|opt out|take me off|do not contact)\b/i.test(low)) {
    classification = "Unsubscribe";
    confidence = 0.96;
    shouldSuppress = true;
    crmStage = "LOST";
  } else if (/\b(spam|harass|report|lawyer|cease and desist|complaint|illegal)\b/i.test(low)) {
    classification = "Complaint";
    confidence = 0.93;
    shouldSuppress = true;
    crmStage = "LOST";
  } else if (/\b(out of office|auto-reply|automatic reply|on vacation|away until|ooo)\b/i.test(low)) {
    classification = "Out of Office";
    confidence = 0.92;
    crmStage = "CONTACTED";
  } else if (/\b(not interested|no thanks|no thank you|pass for now|not looking|already have)\b/i.test(low)) {
    classification = "Not Interested";
    confidence = 0.9;
    shouldSuppress = true;
    crmStage = "LOST";
  } else if (/\b(schedule|calendar|call|zoom|meet|tuesday|wednesday|thursday|friday|monday|time slot|book)\b/i.test(low)) {
    classification = "Meeting Request";
    confidence = 0.9;
    crmStage = "MEETING";
  } else if (/\b(price|pricing|cost|how much|rate|quote|package|retainer|budget)\b/i.test(low)) {
    classification = "Price Inquiry";
    confidence = 0.89;
    crmStage = "PROPOSAL";
  } else if (/\b(tell me more|more info|details|how does it work|case study|examples|send more)\b/i.test(low)) {
    classification = "Needs More Information";
    confidence = 0.85;
    crmStage = "QUALIFIED";
  } else if (/\b(interested|yes|sounds good|let's talk|open to|happy to chat|sure)\b/i.test(low)) {
    classification = "Interested";
    confidence = 0.87;
    crmStage = "QUALIFIED";
  }

  let suggestedReplySubject = `Re: ${String(input.subject || "Follow up").replace(/^Re:\s*/i, "")}`;
  let suggestedReplyBody = shouldSuppress
    ? "Understood — we have immediately removed your address from any future follow-ups. Wishing your team all the best."
    : classification === "Meeting Request"
    ? `Thanks for getting back to me, ${biz}. Would any 15-minute slot on Tuesday or Thursday work on your side? Happy to adapt to your timezone.`
    : classification === "Price Inquiry"
    ? `Appreciate the reply, ${biz}. Depending on volume, plans start from $9/mo (Starter) up to $49-$99+/mo for multi-inbox GTM automation, or custom done-with-you setups. Open to a brief 10-minute scope chat?`
    : `Thanks for replying, ${biz}. Happy to share a concise breakdown specific to your website and market — would you prefer a quick 2-paragraph summary here or a 10-minute screen share?`;

  if (!shouldSuppress && classification !== "Out of Office") {
    try {
      const aiRes = await callUnifiedAiRouter(
        `Classify this B2B reply into exact label (Interested | Not Interested | Needs More Information | Meeting Request | Price Inquiry | Out of Office | Unsubscribe | Complaint | Other) and draft a brief, helpful reply under 75 words.\nProspect: ${biz}\nSubject: ${input.subject || "N/A"}\nReply: ${txt}\nReturn JSON: {"classification":string,"suggestedReplyBody":string}`,
        { systemPrompt: "You are a polite, non-pushy B2B account executive. Output valid JSON only." }
      );
      if (aiRes.ok && aiRes.text) {
        const parsed = JSON.parse(aiRes.text.replace(/```json|```/gi, "").trim());
        if (parsed.suggestedReplyBody) {
          suggestedReplyBody = String(parsed.suggestedReplyBody).trim();
        }
      }
    } catch {}
  }

  return {
    classification,
    confidence,
    shouldSuppress,
    crmStage,
    suggestedReplySubject,
    suggestedReplyBody,
  };
}

export async function generateProposalBriefContent(params: {
  businessName: string;
  website?: string;
  industry?: string;
  auditSummary?: string;
  replySummary?: string;
  notes?: string;
}) {
  const bName = String(params.businessName || "Client Business").trim();
  const requirementsSummary = [
    params.industry ? `Sector: ${params.industry}.` : null,
    params.website ? `Website reviewed: ${params.website}.` : null,
    params.auditSummary ? `Observed website findings: ${params.auditSummary}` : null,
    params.replySummary ? `Prospect inquiry context: ${params.replySummary}` : null,
    params.notes ? `Additional notes: ${params.notes}` : null,
  ]
    .filter(Boolean)
    .join("\n") || `Commercial B2B pipeline and conversion support for ${bName}.`;

  const recommendedServices = [
    "Targeted B2B Prospect Discovery & Multi-Source Contact Verification",
    "Evidence-Backed Personalized Email & CRM Follow-Up Automation",
    params.auditSummary ? "Homepage Conversion CTA & Technical SEO Remediation" : "Structured Outbound Qualification Playbook",
  ];

  let proposalSubject = `GTM & Conversion Proposal for ${bName}`;
  let proposalBody = `Prepared for ${bName}\n\n1. Observed Context & Requirements\n${requirementsSummary}\n\n2. Recommended Scope\n- ${recommendedServices.join("\n- ")}\n\n3. Proposed Next Step\n15-minute scope alignment call to confirm target regions, monthly lead capacity, and approval workflow before launch.`;
  let meetingPrepNotes = `Meeting Checklist for ${bName}:\n1. Confirm current monthly client acquisition bottlenecks.\n2. Walk through observed findings on ${params.website || "website & CRM follow-up"}.\n3. Align on manual vs. approved automation boundaries and timeline.`;

  try {
    const aiRes = await callUnifiedAiRouter(
      `Generate a grounded B2B proposal draft & meeting prep summary for ${bName}.\nContext:\n${requirementsSummary}\nNever invent fake metrics or past ROI numbers. Return JSON: {"proposalSubject":string,"proposalBody":string,"meetingPrepNotes":string}`,
      { systemPrompt: "Senior B2B solutions consultant. JSON only." }
    );
    if (aiRes.ok && aiRes.text) {
      const parsed = JSON.parse(aiRes.text.replace(/```json|```/gi, "").trim());
      if (parsed.proposalSubject) proposalSubject = String(parsed.proposalSubject);
      if (parsed.proposalBody) proposalBody = String(parsed.proposalBody);
      if (parsed.meetingPrepNotes) meetingPrepNotes = String(parsed.meetingPrepNotes);
    }
  } catch {}

  return {
    id: `prp_${crypto.randomBytes(6).toString("hex")}`,
    requirementsSummary,
    recommendedServices,
    proposalSubject,
    proposalBody,
    meetingPrepNotes,
  };
}
