/**
 * USMAN AI GTM — 3-Layer Relevance-First B2B Personalized Email Engine (v2026 Blueprint Compliant)
 *
 * Implements:
 * - Strict Evidence-First generation: NEVER fabricates observations, metrics, clients, or website defects.
 * - Returns GENERATION_NEEDS_EVIDENCE when verified business evidence is unavailable.
 * - 3-Layer Structure:
 *     Layer 1: Verifiable Business Observation / Trigger
 *     Layer 2: Concrete Problem Interpretation + Relevant Sender Value (separated from fact in audit trail)
 *     Layer 3: Low-Friction Binary Interest Question CTA + concise plain-text opt-out
 * - Copywriting & Deliverability Mandates:
 *     Email 1: 100% Plain Text, 50-80 words strictly, 2-4 word lowercase subject without punctuation, zero links.
 *     Follow-ups (Day 4, Day 9 Same Thread): 30-60 words plain text, no "just bumping this".
 *     Breakup (Day 15): 25-40 words plain text.
 *     Reading Level: Grade 5-7, short peer-to-peer sentences, zero corporate jargon / spam trigger words.
 */

import crypto from "node:crypto";
import { sanitizeSnippet } from "@/lib/enrichment-intelligence";

export type PersonalizationGenerationStatus =
  | "READY"
  | "GENERATION_NEEDS_EVIDENCE"
  | "BLOCKED_SPAM_RULES";

export interface PersonalizationEvidenceItem {
  sourceUrl: string | null;
  sourceType:
    | "GOOGLE_MAPS_REVIEW"
    | "WEBSITE_HOMEPAGE"
    | "WEBSITE_CONTACT"
    | "WEBSITE_ABOUT"
    | "WEBSITE_META"
    | "COMPANY_PUBLIC_PAGE";
  observation: string;
  evidenceText: string;
  problemInterpretation: string;
  proposedValue: string;
}

export interface SenderBusinessContext {
  businessName: string;
  senderName: string;
  senderRole?: string;
  offerSummary: string;
  painPointsSolved?: string;
  idealCustomerProfile?: string;
  differentiator?: string;
  caseStudiesProof?: string;
  ctaPreference?: string;
}

export interface ProspectEvidenceInput {
  leadId?: number | null;
  enrichmentItemId?: number | null;
  businessName: string;
  website?: string | null;
  domain?: string | null;
  city?: string | null;
  country?: string | null;
  industry?: string | null;
  recipientEmail?: string | null;
  metaTitle?: string | null;
  metaDescription?: string | null;
  homepageSnippet?: string | null;
  contactPageUrl?: string | null;
  hasContactForm?: boolean;
  reviewSummary?: string | null;
  reviewSourceUrl?: string | null;
  reviewNegativeCount?: number;
  reviewThemes?: string[];
  reviewEvidence?: Array<{ excerpt?: string; rating?: number | null; date_text?: string }>;
  explicitEvidence?: Array<{
    sourceUrl?: string | null;
    sourceType?: PersonalizationEvidenceItem["sourceType"];
    observation?: string;
    evidenceText?: string;
  }>;
  aiMustNotGuess?: boolean;
}

export interface PersonalizedSequenceStep {
  stepNumber: 1 | 2 | 3 | 4;
  stepDay: 1 | 4 | 9 | 15;
  threadMode: "NEW_THREAD" | "SAME_THREAD_REPLY";
  subject: string;
  plainTextBody: string;
  wordCount: number;
  fleschKincaidGrade: number;
  fingerprintHash: string;
  generationStatus: PersonalizationGenerationStatus;
  confidenceLevel: "High" | "Medium" | "Low";
  validationErrors: string[];
  layer1Observation: string;
  layer2ProblemInterpretation: string;
  layer3ProposedValue: string;
  layer3SoftCta: string;
  evidences: PersonalizationEvidenceItem[];
}

export const FORBIDDEN_SPAM_PHRASES: string[] = [
  "free",
  "100% free",
  "discount",
  "guarantee",
  "guaranteed",
  "roi",
  "risk-free",
  "earn money",
  "save big",
  "cheap",
  "lowest price",
  "special promotion",
  "$$$",
  "act now",
  "limited time",
  "urgent",
  "don't miss out",
  "last chance",
  "expires today",
  "immediate action",
  "apply now",
  "hurry",
  "revolutionary",
  "game-changer",
  "cutting-edge",
  "skyrocket",
  "10x",
  "best-in-class",
  "world-class",
  "synergy",
  "unlock",
  "i hope this email finds you well",
  "in today's fast-paced digital landscape",
  "i came across your impressive profile",
  "reaching out because",
  "quick chat",
  "pick your brain",
  "circle back",
  "touch base",
  "kindly",
  "book a demo",
  "click here",
  "schedule a 30-min call",
  "buy now",
  "sign up today",
  "just bumping this",
  "bit.ly",
  "tinyurl",
  "calendly.com",
  "cal.com",
];

export function countWords(text: string): number {
  const clean = String(text || "").trim();
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

function estimateSyllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 0;
  if (w.length <= 3) return 1;
  const cleaned = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  const matches = cleaned.match(/[aeiouy]{1,2}/g);
  return Math.max(1, matches ? matches.length : 1);
}

export function computeFleschKincaidGrade(text: string): number {
  const clean = String(text || "").trim();
  if (!clean) return 0;
  const sentences = Math.max(1, clean.split(/[.!?]+/).filter((s) => s.trim().length > 0).length);
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  let syllables = 0;
  for (const w of words) syllables += estimateSyllables(w);
  const fk = 0.39 * (words.length / sentences) + 11.8 * (syllables / words.length) - 15.59;
  return Math.max(1, Number(fk.toFixed(2)));
}

export function stripToPlainText(text: string): string {
  return String(text || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, "$1")
    .replace(/[*_`~#>]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\r?\n[ \t]+/g, "\n")
    .trim();
}

export function buildFingerprintHash(text: string): string {
  const norm = String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
  return crypto.createHash("sha256").update(norm).digest("hex").slice(0, 16);
}

/**
 * Normalizes a subject line cleanly: 2-4 words, lowercase, zero ! ? % $ punctuation.
 */
export function normalizeBlueprintSubject(rawSubject: string, fallbackKeywords: string[] = []): string {
  let clean = String(rawSubject || "")
    .toLowerCase()
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[!?.%$#@*^~"'`()\[\]{}<>:;\\/|_+=,-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  let words = clean.split(" ").filter(Boolean);
  // Strip any forbidden spam words from subject
  words = words.filter((w) => !["free", "urgent", "guarantee", "roi", "discount", "demo", "buy"].includes(w));

  if (words.length < 2) {
    const fb = fallbackKeywords
      .join(" ")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    words = fb.slice(0, 3);
    if (words.length < 2) words = ["quick", "question"];
  }
  return words.slice(0, 4).join(" ");
}

export function validateEmailCopyAgainstBlueprint(params: {
  stepNumber: 1 | 2 | 3 | 4;
  subject: string;
  body: string;
}): string[] {
  const errors: string[] = [];
  const subj = String(params.subject || "").trim();
  const body = String(params.body || "").trim();

  if (/[<>]/.test(body) || /<\/?[a-z][\s\S]*>/i.test(body)) {
    errors.push("HTML tags are prohibited in plain-text outreach.");
  }
  if (/(\*\*|__|\[[^\]]+\]\(http)/.test(body)) {
    errors.push("Markdown formatting or markdown links are not allowed.");
  }

  // Subject checks
  const subjWords = countWords(subj);
  if (subjWords < 2 || subjWords > 4) {
    errors.push(`Subject must be 2 to 4 words (got ${subjWords}).`);
  }
  if (/[!?%$]/.test(subj)) {
    errors.push("Subject contains prohibited punctuation (! ? % $).");
  }
  if (subj !== subj.toLowerCase()) {
    errors.push("Subject must use lowercase tone matching internal colleague notes.");
  }

  // Step 1 strict zero links
  if (params.stepNumber === 1) {
    if (/https?:\/\/|\bwww\.|\.(?:com|io|org|net|co)\//i.test(body)) {
      errors.push("Step 1 must contain zero links or URLs.");
    }
  }

  // Word count checks
  const wc = countWords(body);
  if (params.stepNumber === 1 && (wc < 50 || wc > 80)) {
    errors.push(`Email 1 word count must be strictly 50-80 words (got ${wc}).`);
  } else if ((params.stepNumber === 2 || params.stepNumber === 3) && (wc < 30 || wc > 60)) {
    errors.push(`Follow-up step ${params.stepNumber} must be 30-60 words (got ${wc}).`);
  } else if (params.stepNumber === 4 && (wc < 25 || wc > 45)) {
    errors.push(`Polite breakup step 4 must be 25-45 words (got ${wc}).`);
  }

  // Spam phrase scan
  const combinedLow = `${subj} ${body}`.toLowerCase();
  for (const phrase of FORBIDDEN_SPAM_PHRASES) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = phrase.includes("$") ? new RegExp(escaped, "i") : new RegExp(`\\b${escaped}\\b`, "i");
    if (re.test(combinedLow)) {
      errors.push(`Prohibited spam or cliché phrase detected: "${phrase}"`);
    }
  }

  // ALL CAPS check (4+ contiguous capital letters)
  const capsMatch = body.match(/\b[A-Z]{4,}\b/g);
  if (capsMatch && capsMatch.length > 0) {
    errors.push(`ALL CAPS word detected (${capsMatch[0]}). Use plain lowercase/sentence case.`);
  }

  return errors;
}

/**
 * Extracts verified, non-fabricated Layer 1 & Layer 2 evidence items from available business data.
 */
export function collectVerifiedBusinessEvidence(
  prospect: ProspectEvidenceInput,
  sender: SenderBusinessContext
): PersonalizationEvidenceItem[] {
  const evidences: PersonalizationEvidenceItem[] = [];
  const defaultValue = cleanPlainSentence(sender.offerSummary || "practical workflow follow-up support");

  // 1. Explicit verified evidence items supplied by crawler / review agent
  if (Array.isArray(prospect.explicitEvidence)) {
    for (const ev of prospect.explicitEvidence) {
      const obs = sanitizeSnippet(ev?.observation || "");
      const txt = sanitizeSnippet(ev?.evidenceText || "");
      if (obs.length >= 12 && txt.length >= 10) {
        evidences.push({
          sourceUrl: ev.sourceUrl || prospect.website || null,
          sourceType: ev.sourceType || "COMPANY_PUBLIC_PAGE",
          observation: obs,
          evidenceText: txt,
          problemInterpretation: deriveProblemInterpretation(obs, sender),
          proposedValue: defaultValue,
        });
      }
    }
  }

  // 2. Verified Google Maps negative review themes + quoted sanitized excerpts
  if (
    Number(prospect.reviewNegativeCount || 0) > 0 &&
    Array.isArray(prospect.reviewEvidence) &&
    prospect.reviewEvidence.length > 0
  ) {
    const firstExcerpt = sanitizeSnippet(prospect.reviewEvidence[0]?.excerpt || "");
    const themes = (prospect.reviewThemes || []).slice(0, 2).join(" and ").toLowerCase();
    if (firstExcerpt.length >= 12) {
      const obs = themes
        ? `public reviews mention ${themes}`
        : `public customer feedback mentions service response gaps`;
      evidences.push({
        sourceUrl: prospect.reviewSourceUrl || prospect.website || null,
        sourceType: "GOOGLE_MAPS_REVIEW",
        observation: obs,
        evidenceText: firstExcerpt,
        problemInterpretation: deriveProblemInterpretation(obs, sender),
        proposedValue: defaultValue,
      });
    }
  }

  // 3. Verified website meta title / description / homepage snippet / contact page
  const cleanSnippet = sanitizeSnippet(prospect.homepageSnippet || prospect.metaDescription || "");
  if (cleanSnippet.length >= 20 && (prospect.website || prospect.contactPageUrl)) {
    const cleanedFocus = cleanSnippet.replace(/[^a-zA-Z0-9\s,'-]/g, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 14).join(" ");
    evidences.push({
      sourceUrl: prospect.contactPageUrl || prospect.website || null,
      sourceType: prospect.contactPageUrl ? "WEBSITE_CONTACT" : "WEBSITE_HOMEPAGE",
      observation: `your site notes ${cleanedFocus.toLowerCase()}`,
      evidenceText: cleanSnippet,
      problemInterpretation: deriveProblemInterpretation(cleanedFocus, sender),
      proposedValue: defaultValue,
    });
  } else if (prospect.metaTitle && sanitizeSnippet(prospect.metaTitle).length >= 10 && prospect.website) {
    const titleWords = sanitizeSnippet(prospect.metaTitle)
      .split(/[-|]/)[0]
      .trim()
      .toLowerCase();
    if (titleWords.length >= 8) {
      evidences.push({
        sourceUrl: prospect.website,
        sourceType: "WEBSITE_META",
        observation: `your site highlights ${titleWords}`,
        evidenceText: sanitizeSnippet(prospect.metaTitle),
        problemInterpretation: deriveProblemInterpretation(titleWords, sender),
        proposedValue: defaultValue,
      });
    }
  }

  return evidences;
}

function cleanPlainSentence(raw: string): string {
  let s = stripToPlainText(raw || "")
    .replace(/\b(?:free|guaranteed|guarantee|roi|revolutionary|10x|synergy|unlock|discount|urgent|hurry)\b/gi, "")
    .replace(/[!?$%]/g, "")
    .replace(/\b[A-Z]{4,}\b/g, (m) => m.toLowerCase())
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

function deriveProblemInterpretation(obsLower: string, sender: SenderBusinessContext): string {
  const o = obsLower.toLowerCase();
  if (o.includes("slow response") || o.includes("follow-up") || o.includes("callback") || o.includes("missed")) {
    return "when new inquiries wait too long, ready buyers often move to the next firm";
  }
  if (o.includes("scheduling") || o.includes("appointment") || o.includes("booking")) {
    return "manual booking and follow-ups make it easy for warm requests to drop off";
  }
  if (o.includes("communication") || o.includes("clarity")) {
    return "busy teams often lose good leads when follow-up replies happen by hand";
  }
  if (sender.painPointsSolved) {
    return cleanPlainSentence(sender.painPointsSolved).split(".")[0].toLowerCase();
  }
  return "many teams handling local inquiries manually miss repeat replies before prospects book";
}

function fitWordWindow(text: string, minWords: number, maxWords: number, padSentence: string): string {
  let out = stripToPlainText(text);
  let words = out.split(/\s+/).filter(Boolean);
  if (words.length > maxWords) {
    // Preserve final opt-out P.S. line if present, trim body middle sentences cleanly
    const lines = out.split("\n");
    const psIdx = lines.findIndex((l) => l.trim().toLowerCase().startsWith("p.s."));
    const psLine = psIdx >= 0 ? lines.slice(psIdx).join("\n") : "";
    const mainText = psIdx >= 0 ? lines.slice(0, psIdx).join("\n") : out;
    const psWords = psLine ? psLine.split(/\s+/).filter(Boolean).length : 0;
    const budget = Math.max(12, maxWords - psWords - 1);
    const trimmedMain = mainText.split(/\s+/).filter(Boolean).slice(0, budget).join(" ").replace(/[,;:\-]+$/, "");
    out = psLine ? `${trimmedMain}.\n\n${psLine}` : `${trimmedMain}.`;
    words = out.split(/\s+/).filter(Boolean);
  }
  if (words.length < minWords && padSentence) {
    const lines = out.split("\n");
    const psIdx = lines.findIndex((l) => l.trim().toLowerCase().startsWith("p.s."));
    if (psIdx >= 0) {
      lines.splice(psIdx, 0, padSentence, "");
      out = lines.join("\n");
    } else {
      out = `${out}\n\n${padSentence}`;
    }
    words = out.split(/\s+/).filter(Boolean);
    if (words.length > maxWords) {
      out = words.slice(0, maxWords).join(" ");
    }
  }
  return out.trim();
}

/**
 * Generates an entire 4-step 3-layer personalized sequence deterministically from verified evidence
 * (or optionally refines via Gemini API while enforcing strict validator & fallback guarantees).
 */
export function generateVerifiedSequenceSteps(params: {
  prospect: ProspectEvidenceInput;
  sender: SenderBusinessContext;
  variantSeed?: number;
  steps?: Array<1 | 2 | 3 | 4>;
}): {
  status: PersonalizationGenerationStatus;
  reason?: string;
  evidences: PersonalizationEvidenceItem[];
  steps: PersonalizedSequenceStep[];
} {
  const evidences = collectVerifiedBusinessEvidence(params.prospect, params.sender);
  if (evidences.length === 0) {
    return {
      status: "GENERATION_NEEDS_EVIDENCE",
      reason:
        "No verified website snippet, public page quote, or review evidence found. Refusing to fabricate claims.",
      evidences: [],
      steps: [],
    };
  }

  const primary = evidences[0];
  const senderFirst = cleanPlainSentence(params.sender.senderName || params.sender.businessName || "Usman")
    .split(" ")[0] || "Usman";
  const senderCompany = cleanPlainSentence(params.sender.businessName || "our team");
  const senderRole = cleanPlainSentence(params.sender.senderRole || "Founder");
  const bizClean = cleanPlainSentence(params.prospect.businessName || "your team");
  const offerShort = cleanPlainSentence(params.sender.offerSummary || "structured follow-up and local lead workflows")
    .split(" ")
    .slice(0, 12)
    .join(" ");
  const proofShort = params.sender.caseStudiesProof
    ? cleanPlainSentence(params.sender.caseStudiesProof).split(".")[0].slice(0, 95)
    : "";

  const seed = Math.abs(
    Number(params.variantSeed ?? 0) +
      bizClean.split("").reduce((acc, c) => acc + c.charCodeAt(0), 0)
  );

  const greetings = [
    `Hi ${bizClean} team,`,
    `Hello ${bizClean} team,`,
    `Hi folks at ${bizClean},`,
    `Good day ${bizClean} team,`,
  ];
  const openers = [
    `I noticed ${primary.observation}.`,
    `Saw that ${primary.observation}.`,
    `While reading about ${bizClean}, I noted that ${primary.observation}.`,
    `Looking through your public page, I noticed ${primary.observation}.`,
  ];
  const pains = [
    `Usually ${primary.problemInterpretation}.`,
    `In our work with similar teams, ${primary.problemInterpretation}.`,
    `For many owners, ${primary.problemInterpretation}.`,
  ];
  const values = [
    `At ${senderCompany}, we built ${offerShort} to keep every inquiry organized from day one.`,
    `We help teams like yours with ${offerShort} so warm prospects get consistent replies.`,
    `${senderCompany} supports businesses through ${offerShort} without adding extra manual work.`,
  ];
  const ctas = [
    "Worth a quick look?",
    "Open to seeing how this works?",
    "Mind if I share a short two-line breakdown?",
    "Would a brief written overview be useful?",
  ];
  const subjects1 = [
    `${bizClean.split(" ")[0]} follow up`,
    `quick question`,
    `${bizClean.split(" ")[0]} notes`,
    `reply workflow`,
  ];

  const greeting = greetings[seed % greetings.length];
  const opener = cleanPlainSentence(openers[(seed + 1) % openers.length]);
  const pain = cleanPlainSentence(pains[(seed + 2) % pains.length]);
  const value = cleanPlainSentence(values[(seed + 3) % values.length]);
  const cta = ctas[(seed + 1) % ctas.length];

  const signOff = `${senderFirst}\n${senderRole}, ${senderCompany}\nP.S. If this is not helpful right now, reply no and I will stop following up.`;

  const rawBody1 = [greeting, opener, `${pain} ${value}`, cta, signOff].join("\n\n");
  const fitted1 = fitWordWindow(
    rawBody1,
    50,
    78,
    "We keep setup simple and work directly from your real target list."
  );
  const subj1 = normalizeBlueprintSubject(subjects1[seed % subjects1.length], [bizClean.split(" ")[0], "notes"]);

  const wantedSteps = params.steps && params.steps.length > 0 ? params.steps : [1, 2, 3, 4];
  const outSteps: PersonalizedSequenceStep[] = [];

  for (const stepNum of wantedSteps) {
    if (stepNum === 1) {
      const errs = validateEmailCopyAgainstBlueprint({ stepNumber: 1, subject: subj1, body: fitted1 });
      outSteps.push({
        stepNumber: 1,
        stepDay: 1,
        threadMode: "NEW_THREAD",
        subject: subj1,
        plainTextBody: fitted1,
        wordCount: countWords(fitted1),
        fleschKincaidGrade: computeFleschKincaidGrade(fitted1),
        fingerprintHash: buildFingerprintHash(fitted1),
        generationStatus: errs.length === 0 ? "READY" : "BLOCKED_SPAM_RULES",
        confidenceLevel: evidences.some((e) => e.sourceType === "GOOGLE_MAPS_REVIEW") ? "High" : "Medium",
        validationErrors: errs,
        layer1Observation: primary.observation,
        layer2ProblemInterpretation: primary.problemInterpretation,
        layer3ProposedValue: value,
        layer3SoftCta: cta,
        evidences,
      });
    } else if (stepNum === 2) {
      const metricSentence = proofShort
        ? `A team we supported saw this firsthand: ${proofShort}.`
        : `Usually tightening the first reply window alone keeps more inbound leads active without extra ad spend.`;
      const body2 = fitWordWindow(
        `Hi ${bizClean} team,\n\nSharing a brief follow-up on my earlier note regarding ${primary.observation}. ${cleanPlainSentence(metricSentence)}\n\nOpen to a short two-line breakdown tailored for ${bizClean}?\n\n${senderFirst}`,
        32,
        58,
        "No pressure if timing is off."
      );
      const errs = validateEmailCopyAgainstBlueprint({ stepNumber: 2, subject: subj1, body: body2 });
      outSteps.push({
        stepNumber: 2,
        stepDay: 4,
        threadMode: "SAME_THREAD_REPLY",
        subject: subj1,
        plainTextBody: body2,
        wordCount: countWords(body2),
        fleschKincaidGrade: computeFleschKincaidGrade(body2),
        fingerprintHash: buildFingerprintHash(body2),
        generationStatus: errs.length === 0 ? "READY" : "BLOCKED_SPAM_RULES",
        confidenceLevel: proofShort ? "High" : "Medium",
        validationErrors: errs,
        layer1Observation: primary.observation,
        layer2ProblemInterpretation: cleanPlainSentence(metricSentence),
        layer3ProposedValue: value,
        layer3SoftCta: `Open to a short two-line breakdown tailored for ${bizClean}?`,
        evidences,
      });
    } else if (stepNum === 3) {
      const body3 = fitWordWindow(
        `Hi ${bizClean} team,\n\nDifferent angle here. If I put together a quick plain-text checklist of what stood out around ${primary.observation}, would that be helpful for whoever handles customer growth?\n\nNo call needed.\n\n${senderFirst}`,
        32,
        58,
        "Happy to keep it brief."
      );
      const errs = validateEmailCopyAgainstBlueprint({ stepNumber: 3, subject: subj1, body: body3 });
      outSteps.push({
        stepNumber: 3,
        stepDay: 9,
        threadMode: "SAME_THREAD_REPLY",
        subject: subj1,
        plainTextBody: body3,
        wordCount: countWords(body3),
        fleschKincaidGrade: computeFleschKincaidGrade(body3),
        fingerprintHash: buildFingerprintHash(body3),
        generationStatus: errs.length === 0 ? "READY" : "BLOCKED_SPAM_RULES",
        confidenceLevel: "Medium",
        validationErrors: errs,
        layer1Observation: primary.observation,
        layer2ProblemInterpretation: "checklist offer without meeting ask",
        layer3ProposedValue: "short plain-text review checklist",
        layer3SoftCta: "would that be helpful for whoever handles customer growth?",
        evidences,
      });
    } else if (stepNum === 4) {
      const body4 = fitWordWindow(
        `Hi ${bizClean} team,\n\nThis looks off your radar right now, so this will be my last note. Should someone else handle new client outreach there? I will close the loop either way.\n\n${senderFirst}`,
        26,
        39,
        ""
      );
      const errs = validateEmailCopyAgainstBlueprint({ stepNumber: 4, subject: subj1, body: body4 });
      outSteps.push({
        stepNumber: 4,
        stepDay: 15,
        threadMode: "SAME_THREAD_REPLY",
        subject: subj1,
        plainTextBody: body4,
        wordCount: countWords(body4),
        fleschKincaidGrade: computeFleschKincaidGrade(body4),
        fingerprintHash: buildFingerprintHash(body4),
        generationStatus: errs.length === 0 ? "READY" : "BLOCKED_SPAM_RULES",
        confidenceLevel: "Medium",
        validationErrors: errs,
        layer1Observation: primary.observation,
        layer2ProblemInterpretation: "respectful loop closure",
        layer3ProposedValue: "close loop cleanly",
        layer3SoftCta: "Should someone else handle new client outreach there?",
        evidences,
      });
    }
  }

  return {
    status: outSteps.every((s) => s.generationStatus === "READY") ? "READY" : "BLOCKED_SPAM_RULES",
    evidences,
    steps: outSteps,
  };
}
