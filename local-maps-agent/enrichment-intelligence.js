/**
 * USMAN AI GTM — Honest Google Maps Negative Review Intelligence & Personalized Cold Email Engine
 *
 * Shared cleanly between:
 * - local-maps-agent/enrichment-agent.js (Node local Chrome worker)
 * - lib/enrichment-intelligence.ts (Next.js serverless API routes)
 *
 * Strict truthfulness & privacy rules:
 * - Never stores reviewer names, profile links, avatars, or personal identifiers.
 * - Never invents reviews, star ratings, complaints, or fake product capabilities.
 * - Separates 4-5 star positive reviews from <=3 star negative feedback accurately.
 * - Never adds deceptive Re:/Fwd: prefixes or false urgency in cold emails.
 */

const crypto = require("crypto");

const COMPLAINT_THEMES = [
  {
    key: "slow_response",
    label: "Slow Response & Inquiry Follow-up",
    keywords: [
      "no response", "never called back", "didn't call back", "didnt call back",
      "never replied", "no reply", "hard to reach", "nobody answers", "voicemail",
      "ignored", "slow to respond", "took days", "never got back", "unresponsive",
      "ghosted", "waiting weeks", "can't reach", "cant reach",
    ],
    modules: ["Cold Email Outreach", "Lead Follow-up Reminders", "CRM Pipeline"],
    opportunityText:
      "Recurring feedback points to delayed callbacks or dropped inbound follow-ups. Structured pipeline tracking and timely follow-up workflows in USMAN AI GTM can help prevent qualified prospects from slipping through.",
  },
  {
    key: "scheduling_reliability",
    label: "Appointment & Scheduling Reliability",
    keywords: [
      "no show", "didn't show", "didnt show", "cancelled", "canceled",
      "rescheduled", "showed up late", "hours late", "wait time", "waited",
      "disorganized", "double booked", "missed appointment", "never arrived",
    ],
    modules: ["CRM Pipeline", "Lead Follow-up Reminders"],
    opportunityText:
      "Reviewers noted scheduling or dispatch coordination friction. Organizing booked clients and follow-up reminders inside a unified CRM pipeline helps tighten pre-appointment communication and client retention.",
  },
  {
    key: "communication_clarity",
    label: "Client Communication & Scope Clarity",
    keywords: [
      "poor communication", "bad communication", "no communication", "never explained",
      "lack of communication", "kept in the dark", "unclear", "confusion",
      "miscommunication", "zero updates", "no updates",
    ],
    modules: ["CRM Pipeline", "Cold Email Outreach", "AI Research Briefs"],
    opportunityText:
      "Several reviews highlight gaps in proactive client updates. Consistent written outreach templates and structured CRM stage notes can help standardize expectation-setting from first contact.",
  },
  {
    key: "client_acquisition_gap",
    label: "Customer Growth & Pipeline Consistency",
    keywords: [
      "understaffed", "out of business", "shut down", "under new management",
      "lost touch", "never followed up", "forgot to quote", "never sent quote",
      "waiting on estimate", "no estimate", "never received quote",
    ],
    modules: ["Find Leads", "Google Maps Leads", "Cold Email Outreach"],
    opportunityText:
      "Missed quote follow-ups or uneven pipeline execution suggest room to systematically capture and convert steady B2B or local commercial demand using targeted discovery and consistent follow-up.",
  },
  {
    key: "billing_service_friction",
    label: "Pricing Transparency & Service Friction",
    keywords: [
      "overcharged", "hidden fee", "hidden fees", "unexpected charge", "surprise bill",
      "rude", "unprofessional", "attitude", "poor quality", "terrible service",
      "worst experience", "waste of time", "waste of money", "incomplete", "unfinished",
    ],
    modules: ["CRM Pipeline"],
    opportunityText:
      "Note: These complaints primarily reflect on-site service delivery, pricing transparency, or staff interaction rather than software tooling alone. Clear written quotes, stage documentation in a CRM, and proactive post-service check-ins may still assist retention.",
  },
];

function sanitizeSnippet(raw) {
  let txt = String(raw || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/(\+?\d[\d\s\-().]{7,}\d)/g, "[redacted-phone]")
    .trim();
  if (txt.length > 220) {
    txt = txt.slice(0, 217).trim() + "...";
  }
  return txt;
}

function parseNumericRating(rawRating) {
  if (typeof rawRating === "number" && Number.isFinite(rawRating)) {
    return rawRating >= 0 && rawRating <= 5 ? rawRating : null;
  }
  const m = String(rawRating || "").match(/([1-5](?:\.\d+)?)/);
  if (!m) return null;
  const val = Number(m[1]);
  return Number.isFinite(val) && val >= 0 && val <= 5 ? val : null;
}

function analyzeGoogleMapsReviewsHonest(rawReviews, meta = {}) {
  const sourceUrl = String(meta.sourceUrl || "").trim() || null;

  if (meta.accessible === false) {
    return {
      review_total_examined: 0,
      review_negative_count: 0,
      review_themes: [],
      review_problems: [],
      review_summary: meta.errorNote || "Google Maps reviews section could not be accessed cleanly.",
      review_confidence: "Unavailable",
      review_status: "Unavailable",
      review_evidence: [],
      review_source_url: sourceUrl,
      opportunity_analysis: null,
      recommended_modules: [],
      has_review_insights: false,
    };
  }

  const list = Array.isArray(rawReviews) ? rawReviews : [];
  if (list.length === 0) {
    return {
      review_total_examined: 0,
      review_negative_count: 0,
      review_themes: [],
      review_problems: [],
      review_summary: "No public Google Maps reviews were visible on the listing at capture time.",
      review_confidence: "Low",
      review_status: "None Visible",
      review_evidence: [],
      review_source_url: sourceUrl,
      opportunity_analysis: null,
      recommended_modules: [],
      has_review_insights: false,
    };
  }

  const negativeItems = [];
  for (const r of list) {
    const rating = parseNumericRating(r?.rating);
    const cleanText = sanitizeSnippet(r?.text || "");
    const lowerText = cleanText.toLowerCase();
    const dateText = String(r?.dateText || "").trim().slice(0, 60);

    // Exclude 4-5 star reviews cleanly unless rating unknown and clear complaint text present
    const hasExplicitNegativeKeyword = COMPLAINT_THEMES.some((t) =>
      t.keywords.some((kw) => lowerText.includes(kw))
    );
    const isLowRating = rating !== null && rating <= 3;

    if (isLowRating || (rating === null && hasExplicitNegativeKeyword)) {
      negativeItems.push({
        rating,
        text: cleanText,
        dateText,
        lowerText,
      });
    }
  }

  if (negativeItems.length === 0) {
    return {
      review_total_examined: list.length,
      review_negative_count: 0,
      review_themes: [],
      review_problems: [],
      review_summary: `Examined ${list.length} visible review(s); no negative (1-3 star) complaints were found.`,
      review_confidence: list.length >= 3 ? "Medium" : "Low",
      review_status: "Positive Only",
      review_evidence: [],
      review_source_url: sourceUrl,
      opportunity_analysis:
        "Reviews inspected are positive; outreach should focus on consistent B2B prospecting and pipeline expansion rather than complaint remediation.",
      recommended_modules: ["Find Leads", "Google Maps Leads", "Cold Email Outreach"],
      has_review_insights: false,
    };
  }

  // Classify themes & match real USMAN AI GTM modules without overclaiming
  const matchedThemes = [];
  const moduleSet = new Set();
  const oppParts = [];

  for (const theme of COMPLAINT_THEMES) {
    let hitCount = 0;
    const matchedKeywords = new Set();
    for (const neg of negativeItems) {
      if (!neg.lowerText) continue;
      for (const kw of theme.keywords) {
        if (neg.lowerText.includes(kw)) {
          hitCount++;
          matchedKeywords.add(kw);
          break;
        }
      }
    }
    if (hitCount > 0) {
      matchedThemes.push({
        key: theme.key,
        label: theme.label,
        count: hitCount,
        signals: Array.from(matchedKeywords).slice(0, 4),
      });
      for (const mod of theme.modules) moduleSet.add(mod);
      oppParts.push(theme.opportunityText);
    }
  }

  matchedThemes.sort((a, b) => b.count - a.count);

  const problems = matchedThemes.map(
    (t) => `${t.label} (${t.count} of ${negativeItems.length} low-rated review${negativeItems.length === 1 ? "" : "s"})`
  );
  if (problems.length === 0) {
    problems.push(
      `${negativeItems.length} low-rated (1-3 star) review${negativeItems.length === 1 ? "" : "s"} without detailed written text or clear theme`
    );
  }

  const withWrittenText = negativeItems.filter((n) => n.text.length >= 12);
  let confidence = "Low";
  if (negativeItems.length >= 3 && matchedThemes.length >= 1 && withWrittenText.length >= 2) {
    confidence = "High";
  } else if (withWrittenText.length >= 1) {
    confidence = "Medium";
  }

  const evidence = withWrittenText.slice(0, 3).map((n) => ({
    rating: n.rating,
    date_text: n.dateText || "",
    excerpt: n.text,
  }));

  const themeHeadline = matchedThemes.length > 0
    ? matchedThemes.slice(0, 2).map((t) => t.label).join(" & ")
    : "General Low Ratings";

  const summary =
    `Found ${negativeItems.length} low-rated review${negativeItems.length === 1 ? "" : "s"} out of ${list.length} examined` +
    (matchedThemes.length > 0
      ? `, primarily around ${themeHeadline}.`
      : ` (limited written explanation available).`);

  const opportunityAnalysis =
    oppParts.length > 0
      ? oppParts.slice(0, 2).join(" ")
      : "Low-rated reviews lack detailed operational commentary; avoid assuming a software bottleneck until verified.";

  return {
    review_total_examined: list.length,
    review_negative_count: negativeItems.length,
    review_themes: matchedThemes.map((t) => t.label),
    review_problems: problems,
    review_summary: summary,
    review_confidence: confidence,
    review_status: "Analyzed",
    review_evidence: evidence,
    review_source_url: sourceUrl,
    opportunity_analysis: opportunityAnalysis,
    recommended_modules: Array.from(moduleSet),
    has_review_insights: true,
  };
}

function stableHash(str) {
  const s = String(str || "lead");
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

function sha256Hex(str) {
  return crypto.createHash("sha256").update(String(str || "").toLowerCase().replace(/\s+/g, " ").trim()).digest("hex");
}

function buildTrigramSet(text) {
  const words = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const out = new Set();
  if (words.length < 3) {
    for (const w of words) out.add(w);
    return out;
  }
  for (let i = 0; i <= words.length - 3; i++) {
    out.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  }
  return out;
}

function computeTrigramJaccardSimilarity(a, b) {
  const sa = buildTrigramSet(a);
  const sb = buildTrigramSet(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const x of sa) {
    if (sb.has(x)) inter++;
  }
  const union = sa.size + sb.size - inter;
  return union > 0 ? Number((inter / union).toFixed(4)) : 0;
}

function computeEmailUniquenessMetadata(subject, body, existingSamples = []) {
  const subjHash = sha256Hex(subject);
  const bodyHash = sha256Hex(body);
  let maxSubjSim = 0;
  let maxBodySim = 0;
  for (const s of existingSamples) {
    if (s?.subject) {
      const simS = computeTrigramJaccardSimilarity(subject, s.subject);
      if (simS > maxSubjSim) maxSubjSim = simS;
    }
    if (s?.body) {
      const simB = computeTrigramJaccardSimilarity(body, s.body);
      if (simB > maxBodySim) maxBodySim = simB;
    }
  }
  const exactDuplicate = existingSamples.some(
    (s) => s?.email_uniqueness_hash === bodyHash || (s?.body && sha256Hex(s.body) === bodyHash)
  );
  const status = exactDuplicate || maxBodySim >= 0.72 ? "NEEDS_REGENERATION" : maxBodySim >= 0.48 ? "UNIQUE_WITH_VARIANT" : "UNIQUE_VERIFIED";
  return {
    email_uniqueness_hash: bodyHash,
    subject_uniqueness_hash: subjHash,
    subject_similarity_score: maxSubjSim,
    body_similarity_score: maxBodySim,
    uniqueness_status: status,
  };
}

function buildPersonalizedDraftAttempt(ctx, attempt) {
  const rawName = String(ctx?.businessName || ctx?.business_name || ctx?.source_business_name || "").trim();
  const cleanName = rawName || "your team";
  const category = String(ctx?.category || ctx?.business_category || ctx?.originalKeyword || ctx?.original_keyword || "")
    .replace(/\bin\s+[a-z\s]+$/i, "")
    .trim();
  const city = String(ctx?.city || "").trim();
  const country = String(ctx?.country || "").trim();
  const locationText = [city, country].filter(Boolean).join(", ");
  const websiteDomain = String(ctx?.websiteDomain || ctx?.website_domain || "").trim();
  const reviewNegCount = Number(ctx?.reviewNegativeCount ?? ctx?.review_negative_count ?? 0);
  const reviewThemes = Array.isArray(ctx?.reviewThemes ?? ctx?.review_themes)
    ? (ctx.reviewThemes || ctx.review_themes)
    : [];
  const hasReviewAngle = Boolean(
    reviewNegCount > 0 &&
    reviewThemes.length > 0 &&
    !reviewThemes.every((t) => String(t).toLowerCase().includes("pricing"))
  );

  const seed = stableHash(`${rawName}|${category}|${locationText}|${websiteDomain}|v${attempt}`);

  const subjectTemplates = hasReviewAngle
    ? [
        `Client follow-up & new lead pipeline for ${cleanName}`,
        `${cleanName}: smoothing client follow-ups + 48-hour trial`,
        `Quick idea for ${cleanName}${locationText ? ` (${locationText})` : ""}`,
        `Consistent prospect pipeline for ${cleanName}`,
        `Tightening follow-ups for ${cleanName}${city ? ` in ${city}` : ""}`,
        `${cleanName}: organizing inbound leads without dropped replies`,
        `${cleanName} review follow-up observation + 48-hour trial`,
        `Brief workflow note for ${cleanName}`,
      ]
    : [
        `${cleanName}: steady B2B outreach + 48-hour free trial`,
        `Practical lead & outreach workflow for ${cleanName}`,
        `Quick question for ${cleanName}${category ? ` (${category})` : ""}`,
        `48-hour free access to test USMAN AI GTM at ${cleanName}`,
        `${cleanName}${city ? ` (${city})` : ""}: verified prospect workflow`,
        `Outbound pipeline note for ${cleanName}`,
        `${cleanName}${websiteDomain ? ` / ${websiteDomain}` : ""} — 48-hour trial`,
        `Consistent ${category || "B2B"} prospect flow for ${cleanName}`,
      ];

  const subjIdx = (seed + attempt * 3) % subjectTemplates.length;
  const subject = subjectTemplates[subjIdx].slice(0, 140);

  const contextClause = [
    category ? `in the ${category} space` : "",
    locationText ? `around ${locationText}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const openers = [
    `I came across ${cleanName}${contextClause ? ` while reviewing local businesses ${contextClause}` : ""}.`,
    `While researching ${category || "commercial teams"}${locationText ? ` in ${locationText}` : ""}, ${cleanName}${websiteDomain ? ` (${websiteDomain})` : ""} stood out cleanly.`,
    `I took a quick look at ${cleanName}${websiteDomain ? ` (${websiteDomain})` : ""}${locationText ? ` in ${locationText}` : ""} and wanted to share a practical resource.`,
    `Noticed ${cleanName} while mapping active ${category || "B2B"} firms${locationText ? ` across ${locationText}` : ""} and thought this might be relevant.`,
    `We have been compiling verified ${category || "service"} businesses${locationText ? ` around ${locationText}` : ""}, and ${cleanName} came up cleanly.`,
    `Looking through ${websiteDomain || cleanName}${city ? ` in ${city}` : ""}, I wanted to pass along a brief note on prospect workflow.`,
    `I reviewed ${cleanName}'s public listing${locationText ? ` (${locationText})` : ""} and noticed you serve ${category || "commercial"} clients directly.`,
    `Quick hello to the team at ${cleanName}${category ? ` — especially given your focus in ${category}` : ""}.`,
  ];

  let middleParagraph = "";
  if (hasReviewAngle) {
    const firstTheme = String(reviewThemes[0]).toLowerCase();
    const reviewAngles = [
      `Many busy teams handle inbound inquiries cleanly at first but lose momentum when follow-ups pile up — a pattern that even shows up occasionally in public ${firstTheme} feedback.\n\nWe built USMAN AI GTM so teams like ${cleanName} can source verified B2B/local prospects, organize follow-up stages inside one CRM, and send 1-to-1 Gmail outreach without dropped threads. You can test it directly with our 48-hour free trial before deciding if it earns a spot in your workflow.`,
      `Public client feedback around ${firstTheme} often reflects a scheduling and follow-up bottleneck rather than service quality itself.\n\nWith USMAN AI GTM, ${cleanName} can keep customer stages organized in a clean CRM, run targeted local/B2B outreach, and set timely reminders via Gmail — testable first on a 48-hour free trial.`,
      `When ${cleanName} grows quickly, keeping response times sharp and ${firstTheme} friction low gets harder with scattered spreadsheets.\n\nUSMAN AI GTM unifies verified business discovery, CRM stage tracking, and 1-to-1 email follow-ups in one lightweight workspace with an open 48-hour trial to test on live data.`,
      `Teams in ${category || "local services"} often tell us recurring ${firstTheme} bottlenecks come from missing a simple daily pipeline view.\n\nYou are welcome to try USMAN AI GTM free for 48 hours at ${cleanName} to organize lead research, CRM follow-ups, and clean Gmail outreach without changing your existing tools.`,
    ];
    middleParagraph = reviewAngles[((seed >> 2) + attempt) % reviewAngles.length];
  } else {
    const valueAngles = [
      `If your team is looking to add a steadier flow of commercial prospects without hiring an extra agency, USMAN AI GTM lets you discover verified business contacts${category ? ` for ${category} partnerships or local buyers` : ""}, manage CRM follow-ups, and run clean 1-to-1 Gmail outreach in one place.\n\nBecause workflow tools should prove themselves on real prospects first, we offer a straightforward 48-hour free trial so ${cleanName} can test the actual data quality firsthand.`,
      `We built USMAN AI GTM to help lean sales teams replace manual spreadsheet prospecting with verified local and web lead discovery, structured CRM tracking, and personal Gmail outreach — no bloated setup.\n\nYou're welcome to activate a 48-hour free trial anytime to run real searches for ${cleanName} and inspect the contact workflow directly.`,
      `Keeping a steady pipeline alongside day-to-day client delivery is tough. USMAN AI GTM combines multi-region prospect discovery, DNS-checked business emails, CRM pipeline stages, and direct Gmail outreach so outreach stays consistent.\n\nIf helpful, ${cleanName} can try the workspace free for 48 hours on real prospects with zero lock-in.`,
      `Rather than paying for disconnected scraping, CRM, and sending subscriptions, ${cleanName} can research ${category || "B2B"} buyers, verify public company emails, and organize follow-ups from one unified dashboard.\n\nWe provide a 48-hour free trial so your team can run actual tests before committing.`,
      `For active ${category || "B2B"} operators${locationText ? ` in ${locationText}` : ""}, building repeatable outbound without spammy blasts saves hours every week. USMAN AI GTM pulls source-backed business contacts and sends 1-to-1 emails directly from Gmail.\n\nFeel free to test ${cleanName}'s workflow on our 48-hour free trial whenever convenient.`,
      `Most outbound tools hide real contact quality behind lock-in contracts. At USMAN AI GTM, we include source-confirmed website emails, CRM status tracking, and Gmail sending limits in one workspace — open for ${cleanName} to evaluate via a 48-hour trial.`,
    ];
    middleParagraph = valueAngles[((seed >> 2) + attempt) % valueAngles.length];
  }

  const greetings = [
    `Hi ${cleanName} Team,`,
    `Hello ${cleanName} team,`,
    `Hi there at ${cleanName},`,
    `Good day ${cleanName} team,`,
  ];

  const ctas = [
    `Would you like me to share how to start your 48-hour trial for ${cleanName}?`,
    `Happy to walk you through starting the 48-hour free trial whenever convenient — or simply let me know if outreach isn't a focus right now.`,
    `If bringing in steadier B2B inquiries is on your radar this quarter, I'd be glad to help set up your 48-hour trial.`,
    `Open to checking how the 48-hour test workspace runs for ${cleanName}?`,
    `Worth sending over the 48-hour free trial instructions for ${cleanName}?`,
    `Let me know if you would like a quick look at the 48-hour trial setup for your team.`,
  ];

  const greeting = greetings[((seed >> 1) + attempt) % greetings.length];
  const opener = openers[(seed + attempt * 5) % openers.length];
  const cta = ctas[((seed >> 4) + attempt) % ctas.length];
  const optOut = `If this isn't relevant right now, just reply "opt out" and I won't follow up again.`;

  const body = `${greeting}\n\n${opener}\n\n${middleParagraph}\n\n${cta}\n\n${optOut}`;
  const confidence = rawName && (category || locationText || websiteDomain || hasReviewAngle)
    ? "High"
    : rawName
    ? "Medium"
    : "Low";

  return {
    personalized_subject: subject,
    personalized_body: body,
    personalization_confidence: confidence,
  };
}

function generatePersonalizedColdEmail(ctx, existingSamples = []) {
  const maxAttempts = 5;
  let bestDraft = null;
  let bestMeta = null;
  let attemptsUsed = 0;
  const baseSeed = Number(ctx?.variantSeed || 0);

  for (let i = 0; i < maxAttempts; i++) {
    attemptsUsed = i + 1;
    const candidate = buildPersonalizedDraftAttempt(ctx, baseSeed + i);
    const meta = computeEmailUniquenessMetadata(
      candidate.personalized_subject,
      candidate.personalized_body,
      Array.isArray(existingSamples) ? existingSamples : []
    );
    bestDraft = candidate;
    bestMeta = meta;
    if (meta.uniqueness_status === "UNIQUE_VERIFIED" || meta.uniqueness_status === "UNIQUE_WITH_VARIANT") {
      break;
    }
  }

  return {
    ...bestDraft,
    ...bestMeta,
    generation_attempts: attemptsUsed,
  };
}

module.exports = {
  analyzeGoogleMapsReviewsHonest,
  generatePersonalizedColdEmail,
  computeEmailUniquenessMetadata,
  computeTrigramJaccardSimilarity,
  sanitizeSnippet,
  parseNumericRating,
};
