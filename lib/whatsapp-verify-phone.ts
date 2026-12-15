import * as XLSX from "xlsx";
import { parsePhoneNumberFromString, CountryCode } from "libphonenumber-js";

export interface CountryChoice {
  iso: CountryCode;
  name: string;
  dialCode: string;
}

export const WA_COUNTRY_CHOICES: CountryChoice[] = [
  { iso: "PK", name: "Pakistan", dialCode: "+92" },
  { iso: "US", name: "United States", dialCode: "+1" },
  { iso: "GB", name: "United Kingdom", dialCode: "+44" },
  { iso: "AE", name: "United Arab Emirates", dialCode: "+971" },
  { iso: "SA", name: "Saudi Arabia", dialCode: "+966" },
  { iso: "CA", name: "Canada", dialCode: "+1" },
  { iso: "AU", name: "Australia", dialCode: "+61" },
  { iso: "IN", name: "India", dialCode: "+91" },
  { iso: "DE", name: "Germany", dialCode: "+49" },
  { iso: "FR", name: "France", dialCode: "+33" },
  { iso: "QA", name: "Qatar", dialCode: "+974" },
  { iso: "KW", name: "Kuwait", dialCode: "+965" },
  { iso: "BH", name: "Bahrain", dialCode: "+973" },
  { iso: "OM", name: "Oman", dialCode: "+968" },
  { iso: "SG", name: "Singapore", dialCode: "+65" },
  { iso: "MY", name: "Malaysia", dialCode: "+60" },
  { iso: "NZ", name: "New Zealand", dialCode: "+64" },
  { iso: "IE", name: "Ireland", dialCode: "+353" },
  { iso: "NL", name: "Netherlands", dialCode: "+31" },
  { iso: "ES", name: "Spain", dialCode: "+34" },
  { iso: "IT", name: "Italy", dialCode: "+39" },
  { iso: "TR", name: "Turkey", dialCode: "+90" },
  { iso: "CH", name: "Switzerland", dialCode: "+41" },
  { iso: "SE", name: "Sweden", dialCode: "+46" },
  { iso: "NO", name: "Norway", dialCode: "+47" },
  { iso: "DK", name: "Denmark", dialCode: "+45" },
  { iso: "PL", name: "Poland", dialCode: "+48" },
  { iso: "ZA", name: "South Africa", dialCode: "+27" },
  { iso: "BR", name: "Brazil", dialCode: "+55" },
  { iso: "MX", name: "Mexico", dialCode: "+52" },
];

const COUNTRY_NAME_TO_ISO: Record<string, CountryCode> = {
  pk: "PK", pakistan: "PK",
  us: "US", usa: "US", "united states": "US", "united states of america": "US", america: "US",
  gb: "GB", uk: "GB", "united kingdom": "GB", "great britain": "GB", england: "GB", scotland: "GB",
  ae: "AE", uae: "AE", "united arab emirates": "AE", dubai: "AE",
  sa: "SA", ksa: "SA", "saudi arabia": "SA",
  ca: "CA", canada: "CA",
  au: "AU", australia: "AU",
  in: "IN", india: "IN",
  de: "DE", germany: "DE", deutschland: "DE",
  fr: "FR", france: "FR",
  qa: "QA", qatar: "QA",
  kw: "KW", kuwait: "KW",
  bh: "BH", bahrain: "BH",
  om: "OM", oman: "OM",
  sg: "SG", singapore: "SG",
  my: "MY", malaysia: "MY",
  nz: "NZ", "new zealand": "NZ",
  ie: "IE", ireland: "IE",
  nl: "NL", netherlands: "NL", holland: "NL",
  es: "ES", spain: "ES",
  it: "IT", italy: "IT",
  tr: "TR", turkey: "TR", turkiye: "TR",
  ch: "CH", switzerland: "CH",
  se: "SE", sweden: "SE",
  no: "NO", norway: "NO",
  dk: "DK", denmark: "DK",
  pl: "PL", poland: "PL",
  za: "ZA", "south africa": "ZA",
  br: "BR", brazil: "BR",
  mx: "MX", mexico: "MX",
};

export function resolveCountryIsoStrict(rawCountry?: string | null): CountryCode | undefined {
  const s = String(rawCountry || "").trim();
  if (!s) return undefined;
  const low = s.toLowerCase();
  if (["auto", "unknown", "none", "require_explicit", "n/a", "-"].includes(low)) {
    return undefined;
  }
  if (COUNTRY_NAME_TO_ISO[low]) return COUNTRY_NAME_TO_ISO[low];
  if (/^[a-z]{2}$/i.test(s)) return s.toUpperCase() as CountryCode;
  return undefined;
}

export interface NormalizedPhoneResult {
  valid: boolean;
  ambiguous: boolean;
  originalPhone: string;
  normalizedE164: string | null;
  phoneDigits: string | null;
  countryIso: string | null;
  countryCallingCode: string | null;
  internationalFormat: string | null;
  waMeLink: string | null;
  duplicateGroupKey: string;
  error: string | null;
}

export function buildWaMeLink(e164OrDigits?: string | null): string | null {
  const raw = String(e164OrDigits || "").trim();
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return `https://wa.me/${digits}`;
}

export function normalizePhoneNumberStrict(
  rawPhone: string,
  explicitCountry?: string | null
): NormalizedPhoneResult {
  const original = String(rawPhone || "").trim();
  if (!original) {
    return {
      valid: false,
      ambiguous: false,
      originalPhone: original,
      normalizedE164: null,
      phoneDigits: null,
      countryIso: null,
      countryCallingCode: null,
      internationalFormat: null,
      waMeLink: null,
      duplicateGroupKey: "raw:empty",
      error: "Empty phone number",
    };
  }

  if (original.includes("@") || /[a-z]{4,}/i.test(original.replace(/\bext\.?\b/gi, ""))) {
    return {
      valid: false,
      ambiguous: false,
      originalPhone: original,
      normalizedE164: null,
      phoneDigits: null,
      countryIso: null,
      countryCallingCode: null,
      internationalFormat: null,
      waMeLink: null,
      duplicateGroupKey: `raw:${original.toLowerCase()}`,
      error: "Contains non-phone text characters",
    };
  }

  // Strip invisible bidi formatting & trailing extension labels without corrupting dial digits
  let cleaned = original
    .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, "")
    .replace(/\s*(?:ext\.?|x|#)\s*\d+\s*$/i, "")
    .trim();

  // Keep leading + and digits only (strips spaces, hyphens, parentheses, dots)
  const hasPlus = cleaned.startsWith("+");
  cleaned = (hasPlus ? "+" : "") + cleaned.replace(/\D/g, "");

  if (cleaned.startsWith("00") && cleaned.length >= 9) {
    cleaned = `+${cleaned.slice(2)}`;
  }

  const digitsOnly = cleaned.replace(/\D/g, "");
  if (digitsOnly.length < 7 || digitsOnly.length > 15) {
    return {
      valid: false,
      ambiguous: false,
      originalPhone: original,
      normalizedE164: null,
      phoneDigits: null,
      countryIso: null,
      countryCallingCode: null,
      internationalFormat: null,
      waMeLink: null,
      duplicateGroupKey: `raw:${digitsOnly || original.toLowerCase()}`,
      error: `Invalid digit length (${digitsOnly.length} digits; valid international numbers require 7–15 digits).`,
    };
  }

  if (cleaned.startsWith("+")) {
    const parsed = parsePhoneNumberFromString(cleaned);
    if (!parsed || !parsed.isValid()) {
      return {
        valid: false,
        ambiguous: false,
        originalPhone: original,
        normalizedE164: null,
        phoneDigits: null,
        countryIso: parsed?.country || null,
        countryCallingCode: parsed?.countryCallingCode ? `+${parsed.countryCallingCode}` : null,
        internationalFormat: null,
        waMeLink: null,
        duplicateGroupKey: `raw:${cleaned}`,
        error: "International number failed country code or subscriber length validation.",
      };
    }
    const e164 = parsed.number;
    const pDigits = e164.replace(/^\+/, "");
    return {
      valid: true,
      ambiguous: false,
      originalPhone: original,
      normalizedE164: e164,
      phoneDigits: pDigits,
      countryIso: parsed.country || null,
      countryCallingCode: `+${parsed.countryCallingCode}`,
      internationalFormat: parsed.formatInternational(),
      waMeLink: `https://wa.me/${pDigits}`,
      duplicateGroupKey: e164,
      error: null,
    };
  }

  // No leading + prefix: DO NOT silently guess country when ambiguous!
  const iso = resolveCountryIsoStrict(explicitCountry);
  if (!iso) {
    return {
      valid: false,
      ambiguous: true,
      originalPhone: original,
      normalizedE164: null,
      phoneDigits: null,
      countryIso: null,
      countryCallingCode: null,
      internationalFormat: null,
      waMeLink: null,
      duplicateGroupKey: `raw:${digitsOnly}`,
      error:
        "Ambiguous number without international +country code. Select an explicit country or prepend +CountryCode.",
    };
  }

  const parsedWithCountry = parsePhoneNumberFromString(cleaned, iso);
  if (!parsedWithCountry || !parsedWithCountry.isValid()) {
    return {
      valid: false,
      ambiguous: false,
      originalPhone: original,
      normalizedE164: null,
      phoneDigits: null,
      countryIso: iso,
      countryCallingCode: null,
      internationalFormat: null,
      waMeLink: null,
      duplicateGroupKey: `raw:${iso}:${digitsOnly}`,
      error: `Invalid phone number format for selected country (${iso}).`,
    };
  }

  const e164 = parsedWithCountry.number;
  const pDigits = e164.replace(/^\+/, "");
  return {
    valid: true,
    ambiguous: false,
    originalPhone: original,
    normalizedE164: e164,
    phoneDigits: pDigits,
    countryIso: parsedWithCountry.country || iso,
    countryCallingCode: `+${parsedWithCountry.countryCallingCode}`,
    internationalFormat: parsedWithCountry.formatInternational(),
    waMeLink: `https://wa.me/${pDigits}`,
    duplicateGroupKey: e164,
    error: null,
  };
}

export function parseManualPhoneInput(
  rawText: string,
  explicitCountry?: string | null
): NormalizedPhoneResult[] {
  const lines = String(rawText || "")
    .split(/\r?\n|[;]+/)
    .flatMap((chunk) => {
      const trimmed = chunk.trim();
      if (!trimmed) return [];
      // Only split on commas if chunk contains multiple phone tokens (not "1 (813), ..." noise)
      if (trimmed.includes(",") && trimmed.split(",").filter((p) => p.replace(/\D/g, "").length >= 6).length >= 2) {
        return trimmed.split(",").map((s) => s.trim());
      }
      return [trimmed];
    })
    .filter(Boolean);

  return lines.map((line) => normalizePhoneNumberStrict(line, explicitCountry));
}

export interface PhoneColumnMapping {
  phone: string;
  businessName: string;
  businessCategory: string;
  country: string;
  location: string;
  website: string;
  email: string;
  googleMapsUrl: string;
  linkedinProfileUrl: string;
  keyword: string;
}

export interface DetectedColumnAnalysis {
  headers: string[];
  mapping: PhoneColumnMapping;
  confidence: "high" | "uncertain" | "none";
  phoneCandidates: string[];
}

export function detectPhoneSpreadsheetColumns(headers: string[]): DetectedColumnAnalysis {
  const cleanHeaders = headers.map((h) => String(h || "").trim()).filter(Boolean);
  const pick = (patterns: RegExp[]): string => {
    for (const p of patterns) {
      const found = cleanHeaders.find((h) => p.test(h.toLowerCase()));
      if (found) return found;
    }
    return "";
  };

  const phoneCandidates = cleanHeaders.filter((h) =>
    /(phone|mobile|whatsapp|contact\s*number|telephone|\btel\b|\bcell\b)/i.test(h) &&
    !/\b(type|label|rel|notes?)\b/i.test(h)
  );

  const phone = pick([
    /^phone\s*1\s*-\s*value$/i,
    /^phone[\s_-]*value$/i,
    /^normalized[\s_-]*phone$/i,
    /^phone[\s_-]*number$/i,
    /^whatsapp[\s_-]*(number)?$/i,
    /^business[\s_-]*phone$/i,
    /^phone$/i,
    /^mobile([\s_-]*number)?$/i,
    /^contact[\s_-]*number$/i,
    /^telephone$/i,
    /phone\s*\d*\s*-\s*value/i,
    /mobile/i,
    /whatsapp/i,
    /\btel\b/i,
    /\bcell\b/i,
    /phone/i,
  ]);

  const mapping: PhoneColumnMapping = {
    phone,
    businessName: pick([
      /^organization[\s_-]*name$/i,
      /^business[\s_-]*name$/i,
      /^company([\s_-]*name)?$/i,
      /^full[\s_-]*name$/i,
      /^name$/i,
      /^given[\s_-]*name$/i,
    ]),
    businessCategory: pick([/^business[\s_-]*category$/i, /^category$/i, /^industry$/i, /^headline$/i]),
    country: pick([/^country$/i, /^nation$/i]),
    location: pick([/^city[\s_/-]*location$/i, /^location$/i, /^city$/i, /^business[\s_-]*address$/i, /^address$/i]),
    website: pick([/^website$/i, /^company[\s_-]*website$/i, /^public[\s_-]*business[\s_-]*website$/i, /^url$/i]),
    email: pick([/^email\s*1\s*-\s*value$/i, /^email$/i, /^business[\s_-]*email$/i, /^work[\s_-]*email$/i]),
    googleMapsUrl: pick([/^google[\s_-]*maps[\s_-]*url$/i, /^maps[\s_-]*url$/i, /^full[\s_-]*maps[\s_-]*url$/i]),
    linkedinProfileUrl: pick([/^linkedin[\s_-]*(profile[\s_-]*)?url$/i, /^profile[\s_-]*url$/i]),
    keyword: pick([/^original[\s_-]*keyword$/i, /^keyword$/i, /^search[\s_-]*query$/i]),
  };

  let confidence: "high" | "uncertain" | "none" = "none";
  if (!phone) {
    confidence = cleanHeaders.length > 0 ? "uncertain" : "none";
  } else if (phoneCandidates.length > 1 && !/^phone$|^phone number$|^normalized phone$/i.test(phone)) {
    confidence = "uncertain";
  } else {
    confidence = "high";
  }

  return { headers: cleanHeaders, mapping, confidence, phoneCandidates };
}

export interface ParsedPhoneFileRow {
  sourceRowNumber: number;
  businessName: string;
  businessCategory: string;
  country: string;
  location: string;
  website: string;
  email: string;
  googleMapsUrl: string;
  linkedinProfileUrl: string;
  keyword: string;
  originalPhone: string;
  normalized: NormalizedPhoneResult;
}

export function parseUploadedPhoneSpreadsheet(
  buffer: Buffer | ArrayBuffer,
  filename: string,
  columnOverride?: Partial<PhoneColumnMapping>,
  explicitCountry?: string | null
): {
  ok: boolean;
  fileFormat: "xlsx" | "xls" | "csv";
  error?: string;
  analysis: DetectedColumnAnalysis;
  rows: ParsedPhoneFileRow[];
  totalUploadedRows: number;
  rowsWithPhone: number;
  validPhoneCount: number;
  invalidOrAmbiguousCount: number;
  duplicatePhoneCount: number;
} {
  const ext = String(filename || "").toLowerCase().split(".").pop() || "csv";
  if (!["xlsx", "xls", "csv"].includes(ext)) {
    return {
      ok: false,
      fileFormat: "csv",
      error: "Unsupported file type. Please upload XLSX, XLS, or CSV.",
      analysis: {
        headers: [],
        mapping: {
          phone: "",
          businessName: "",
          businessCategory: "",
          country: "",
          location: "",
          website: "",
          email: "",
          googleMapsUrl: "",
          linkedinProfileUrl: "",
          keyword: "",
        },
        confidence: "none",
        phoneCandidates: [],
      },
      rows: [],
      totalUploadedRows: 0,
      rowsWithPhone: 0,
      validPhoneCount: 0,
      invalidOrAmbiguousCount: 0,
      duplicatePhoneCount: 0,
    };
  }

  const wb = XLSX.read(buffer, { type: "buffer", raw: ext === "csv" });
  const sheetName =
    wb.SheetNames.find((s) => /record|lead|url|profile|data|sheet1/i.test(s)) || wb.SheetNames[0];
  if (!sheetName) {
    return {
      ok: false,
      fileFormat: ext as "xlsx" | "xls" | "csv",
      error: "Uploaded workbook contains no readable worksheets.",
      analysis: detectPhoneSpreadsheetColumns([]),
      rows: [],
      totalUploadedRows: 0,
      rowsWithPhone: 0,
      validPhoneCount: 0,
      invalidOrAmbiguousCount: 0,
      duplicatePhoneCount: 0,
    };
  }

  const sheet = wb.Sheets[sheetName];
  const rawObjects = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: "" });
  const headerMatrix = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: "" });
  const headers = (headerMatrix?.[0] || []).map((h) => String(h || "").trim()).filter(Boolean);
  const analysis = detectPhoneSpreadsheetColumns(headers);
  const map: PhoneColumnMapping = {
    ...analysis.mapping,
    ...(columnOverride || {}),
  };

  if (!map.phone && headers.length > 0) {
    return {
      ok: true,
      fileFormat: ext as "xlsx" | "xls" | "csv",
      analysis: { ...analysis, mapping: map, confidence: "uncertain" },
      rows: [],
      totalUploadedRows: rawObjects.length,
      rowsWithPhone: 0,
      validPhoneCount: 0,
      invalidOrAmbiguousCount: 0,
      duplicatePhoneCount: 0,
    };
  }

  const seenNormalized = new Set<string>();
  const rows: ParsedPhoneFileRow[] = [];
  let rowsWithPhone = 0;
  let validPhoneCount = 0;
  let invalidOrAmbiguousCount = 0;
  let duplicatePhoneCount = 0;

  rawObjects.forEach((obj, idx) => {
    const rawPhone = String(obj[map.phone] || "").trim();
    if (!rawPhone) return;
    rowsWithPhone++;
    const rowCountry = String(map.country ? obj[map.country] || "" : "").trim();
    const effectiveCountry = rowCountry || explicitCountry || null;
    const normalized = normalizePhoneNumberStrict(rawPhone, effectiveCountry);
    if (normalized.valid) validPhoneCount++;
    else invalidOrAmbiguousCount++;

    if (normalized.duplicateGroupKey) {
      if (seenNormalized.has(normalized.duplicateGroupKey)) duplicatePhoneCount++;
      else seenNormalized.add(normalized.duplicateGroupKey);
    }

    rows.push({
      sourceRowNumber: idx + 2,
      businessName: String(map.businessName ? obj[map.businessName] || "" : "").trim(),
      businessCategory: String(map.businessCategory ? obj[map.businessCategory] || "" : "").trim(),
      country: rowCountry,
      location: String(map.location ? obj[map.location] || "" : "").trim(),
      website: String(map.website ? obj[map.website] || "" : "").trim(),
      email: String(map.email ? obj[map.email] || "" : "").trim(),
      googleMapsUrl: String(map.googleMapsUrl ? obj[map.googleMapsUrl] || "" : "").trim(),
      linkedinProfileUrl: String(map.linkedinProfileUrl ? obj[map.linkedinProfileUrl] || "" : "").trim(),
      keyword: String(map.keyword ? obj[map.keyword] || "" : "").trim(),
      originalPhone: rawPhone,
      normalized,
    });
  });

  return {
    ok: true,
    fileFormat: ext as "xlsx" | "xls" | "csv",
    analysis: { ...analysis, mapping: map },
    rows,
    totalUploadedRows: rawObjects.length,
    rowsWithPhone,
    validPhoneCount,
    invalidOrAmbiguousCount,
    duplicatePhoneCount,
  };
}
