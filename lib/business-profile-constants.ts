/**
 * Pure client-safe constants & profile follow-up helpers (zero server/DB imports).
 */

export const BUSINESS_PROFILE_CHATGPT_INSTRUCTION = `You are helping me complete my business profile for a professional B2B business lead-generation platform.

I may describe my business in Urdu, Hindi, Punjabi, Arabic, German, English, Chinese, or another language.

Understand everything I have said, including the voice transcription and all relevant previous messages in this chat.

Rewrite my complete business description in clear, natural English.

IMPORTANT:
- Preserve my actual meaning.
- Do not summarize away important details.
- Do not invent business information.
- Do not change company names, numbers, services, products, countries, or other facts.
- Explain what my business actually does.
- Identify the products and services I offer.
- Identify the types of customers I want.
- Identify my target countries and markets.
- Identify what makes my business different, if mentioned.
- Identify my business goals.
- Identify my preferred communication style, if mentioned.

If an important business detail is missing or unclear, ask me a short, simple follow-up question before producing the final description.

Do not ask unnecessary questions. Ask only about information that genuinely matters.

When enough information is available, return one complete, well-organized English business description in paragraph form.

Also identify any important information that remains unknown.

The final English description must be suitable for pasting directly into a Business Profile form so that another AI system can extract structured business information from it.

Do not return fake information or unnecessary technical terminology.`;

export const COLD_EMAIL_CHATGPT_INSTRUCTION = `You are my professional B2B email campaign assistant.

I may explain my requirements in any language, including Urdu, Hindi, Punjabi, Arabic, German, English, Chinese, or another language.

Understand my complete spoken message, including voice transcription and previous messages in this chat.

Convert my complete requirements into clear English.

I want to create a personalized email template for my business.

Understand:
- What my business sells.
- What services or products I offer.
- Which customers I want to contact.
- Which country or market I am targeting.
- What kind of email I want.
- What tone I prefer.
- What action I want the recipient to take.

Preserve my exact intentions.

Do not invent business claims, prices, results, company information, or guarantees.

If a critical requirement is missing, ask me one short question at a time.

When you understand everything, return a complete English instruction describing the email I want.

The final output should be ready to paste into my B2B email platform.

Do not write unnecessary explanations outside the final instruction.`;

export const SUPPORTED_VOICE_LANGUAGES = [
  { code: "auto", label: "Auto-Detect Language", bcp47: "en-US", rtl: false },
  { code: "en", label: "English", bcp47: "en-US", rtl: false },
  { code: "ur", label: "Urdu (اردو)", bcp47: "ur-PK", rtl: true },
  { code: "hi", label: "Hindi (हिन्दी)", bcp47: "hi-IN", rtl: false },
  { code: "pa", label: "Punjabi (ਪੰਜਾਬੀ / پنجابی)", bcp47: "pa-IN", rtl: false },
  { code: "ar", label: "Arabic (العربية)", bcp47: "ar-SA", rtl: true },
  { code: "de", label: "German (Deutsch)", bcp47: "de-DE", rtl: false },
  { code: "fr", label: "French (Français)", bcp47: "fr-FR", rtl: false },
  { code: "es", label: "Spanish (Español)", bcp47: "es-ES", rtl: false },
  { code: "pt", label: "Portuguese (Português)", bcp47: "pt-BR", rtl: false },
  { code: "zh", label: "Chinese (中文)", bcp47: "zh-CN", rtl: false },
  { code: "ja", label: "Japanese (日本語)", bcp47: "ja-JP", rtl: false },
  { code: "ko", label: "Korean (한국어)", bcp47: "ko-KR", rtl: false },
  { code: "ru", label: "Russian (Русский)", bcp47: "ru-RU", rtl: false },
  { code: "tr", label: "Turkish (Türkçe)", bcp47: "tr-TR", rtl: false },
  { code: "bn", label: "Bengali (বাংলা)", bcp47: "bn-BD", rtl: false },
  { code: "fa", label: "Persian (فارسی)", bcp47: "fa-IR", rtl: true },
  { code: "ps", label: "Pashto (پښتو)", bcp47: "ps-AF", rtl: true },
  { code: "bal", label: "Balochi (بلوچی)", bcp47: "ur-PK", rtl: true },
  { code: "id", label: "Indonesian (Bahasa Indonesia)", bcp47: "id-ID", rtl: false },
  { code: "ms", label: "Malay (Bahasa Melayu)", bcp47: "ms-MY", rtl: false },
  { code: "it", label: "Italian (Italiano)", bcp47: "it-IT", rtl: false },
  { code: "nl", label: "Dutch (Nederlands)", bcp47: "nl-NL", rtl: false },
  { code: "pl", label: "Polish (Polski)", bcp47: "pl-PL", rtl: false },
  { code: "uk", label: "Ukrainian (Українська)", bcp47: "uk-UA", rtl: false },
  { code: "sw", label: "Swahili (Kiswahili)", bcp47: "sw-KE", rtl: false },
];

export const OUTREACH_LANGUAGES = [
  "English",
  "German",
  "Urdu",
  "Arabic",
  "Hindi",
  "French",
  "Spanish",
  "Portuguese",
  "Turkish",
  "Italian",
  "Dutch",
  "Chinese",
  "Japanese",
  "Indonesian",
  "Match Prospect Country",
];

export interface MissingProfileQuestion {
  field:
    | "products_services"
    | "target_customer_type"
    | "preferred_locations"
    | "ai_summary"
    | "outreach_goal";
  label: string;
  question: string;
  placeholder: string;
  optional?: boolean;
}

export interface ExtractedBusinessProfile {
  recognized: boolean;
  transcript: string;
  detected_language: string;
  is_rtl: boolean;
  business_name: string;
  business_type: string;
  what_does_business_do: string;
  products_services: string;
  ideal_customers: string;
  target_countries: string;
  differentiator: string;
  outreach_goal: string;
  preferred_outreach_language: string;
  preferred_tone: "Professional" | "Friendly" | "Concise";
  industry: string;
  ideal_industries: string;
  keywords: string;
  exclusions: string;
  ai_summary: string;
  missing_fields?: string[];
  follow_up_questions?: MissingProfileQuestion[];
  warning?: string;
}

export function isRtlLanguage(langOrText: string): boolean {
  const s = (langOrText || "").toLowerCase();
  if (/^(ur|ar|fa|ps|bal|he)\b/.test(s) || /(urdu|arabic|persian|farsi|pashto|balochi)/i.test(s)) {
    return true;
  }
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(langOrText);
}

export function computeProfileFollowUpQuestions(
  extracted: Partial<ExtractedBusinessProfile>,
  existingProfile?: Record<string, any> | null
): {
  missing_fields: string[];
  follow_up_questions: MissingProfileQuestion[];
} {
  const pick = (extVal?: string, prevKey?: string) => {
    const a = String(extVal || "").trim();
    const b = prevKey ? String(existingProfile?.[prevKey] || "").trim() : "";
    return a || b;
  };

  const hasSummary = Boolean(pick(extracted.what_does_business_do || extracted.ai_summary, "ai_summary"));
  const hasProducts = Boolean(pick(extracted.products_services, "products_services"));
  const hasCustomers = Boolean(pick(extracted.ideal_customers, "target_customer_type"));
  const hasCountries = Boolean(pick(extracted.target_countries, "preferred_locations") || String(existingProfile?.country || "").trim());
  const hasGoal = Boolean(pick(extracted.outreach_goal, "outreach_goal"));

  const missing: string[] = [];
  const questions: MissingProfileQuestion[] = [];

  if (!hasSummary) {
    missing.push("ai_summary");
    questions.push({
      field: "ai_summary",
      label: "What Your Business Does",
      question: "What does your business do day to day?",
      placeholder: "e.g. We design fast business websites and manage local Google SEO.",
    });
  }

  if (!hasProducts) {
    missing.push("products_services");
    questions.push({
      field: "products_services",
      label: "Products & Services",
      question: "Which main products or services do you offer?",
      placeholder: "e.g. Website Redesign, SEO Audits, Social Media Management",
    });
  }

  if (!hasCustomers) {
    missing.push("target_customer_type");
    questions.push({
      field: "target_customer_type",
      label: "Ideal Customers",
      question: "Who would you most like to sell these services to?",
      placeholder: "e.g. Dental clinics, law firms, SaaS founders, or local restaurants",
    });
  }

  if (!hasCountries) {
    missing.push("preferred_locations");
    questions.push({
      field: "preferred_locations",
      label: "Target Countries",
      question: "Which countries would you like to target?",
      placeholder: "e.g. United States, United Kingdom, UAE, Germany",
    });
  }

  if (!hasGoal && (hasProducts || hasSummary)) {
    missing.push("outreach_goal");
    questions.push({
      field: "outreach_goal",
      label: "Outreach Goal (Optional)",
      question: "What do you want prospective buyers to do when they reply?",
      placeholder: "e.g. Book a short 15-minute discovery call",
      optional: true,
    });
  }

  return {
    missing_fields: missing,
    follow_up_questions: questions.slice(0, 4),
  };
}
