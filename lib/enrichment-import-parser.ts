import * as XLSX from "xlsx";
import { parseColdEmailCsv } from "@/lib/cold-csv";

export interface ValidatedEnrichmentImportRow {
  sourceRowNumber: number;
  sourceSheet: string;
  googleMapsUrl: string;
  normalizedUrlKey: string;
  businessName: string;
  originalKeyword: string;
  website?: string;
  sourceMeta: Record<string, string>;
}

export interface EnrichmentImportErrorRow {
  sourceRowNumber: number;
  sourceSheet: string;
  rawUrl: string;
  rawBusinessName: string;
  originalKeyword: string;
  errorType: "INVALID_URL" | "UNSUPPORTED_URL" | "DUPLICATE_URL" | "EMPTY_ROW";
  reason: string;
}

export interface ParsedEnrichmentImportSummary {
  ok: boolean;
  fileFormat: "xlsx" | "csv" | "txt";
  headerError?: string;
  totalUploadedRows: number;
  validRows: ValidatedEnrichmentImportRow[];
  errorRows: EnrichmentImportErrorRow[];
  duplicateCount: number;
  invalidCount: number;
  detectedColumnsSummary: string[];
  sheetsProcessed: number;
}

/**
 * Deterministic SHA-like lightweight FNV-1a + readable normalized key usable BOTH in Browser and Node
 * (avoids importing Node-only crypto in browser bundles).
 */
function deterministicHash(str: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((h1 >>> 0) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export function normalizeEnrichmentMapsKey(rawUrl: string): string {
  const val = String(rawUrl || "").trim();
  const dataIdMatch = val.match(/!1s([^!]+)/);
  if (dataIdMatch?.[1]) {
    try {
      return `fid:${decodeURIComponent(dataIdMatch[1]).toLowerCase()}`;
    } catch {
      return `fid:${dataIdMatch[1].toLowerCase()}`;
    }
  }
  const cidMatch = val.match(/[?&](?:cid|ludocid)=([^&]+)/i);
  if (cidMatch?.[1]) {
    return `cid:${cidMatch[1].toLowerCase()}`;
  }
  const ftidMatch = val.match(/[?&]ftid=([^&]+)/i);
  if (ftidMatch?.[1]) {
    return `ftid:${ftidMatch[1].toLowerCase()}`;
  }
  try {
    const u = new URL(val);
    const placeMatch = u.pathname.match(/\/maps\/place\/([^/@]+)/i);
    if (placeMatch?.[1]) {
      return `place:${decodeURIComponent(placeMatch[1]).toLowerCase().trim()}_${deterministicHash(u.pathname + u.search).slice(0, 8)}`;
    }
    return `url:${deterministicHash((u.origin + u.pathname + u.search).toLowerCase())}`;
  } catch {
    return `raw:${deterministicHash(val.toLowerCase())}`;
  }
}

export function validateEnrichmentMapsUrl(rawUrl: string): {
  valid: boolean;
  cleanUrl: string;
  normalizedKey: string;
  errorType?: "INVALID_URL" | "UNSUPPORTED_URL" | "EMPTY_ROW";
  reason?: string;
} {
  const val = String(rawUrl || "").trim();
  if (!val) {
    return {
      valid: false,
      cleanUrl: "",
      normalizedKey: "",
      errorType: "EMPTY_ROW",
      reason: "Empty Google Maps URL cell",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(val);
  } catch {
    return {
      valid: false,
      cleanUrl: val,
      normalizedKey: "",
      errorType: "INVALID_URL",
      reason: "Invalid URL syntax (must be a valid https:// or http:// Google Maps URL)",
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      valid: false,
      cleanUrl: val,
      normalizedKey: "",
      errorType: "INVALID_URL",
      reason: `Unsupported protocol "${parsed.protocol}"`,
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "maps.app.goo.gl" || host === "goo.gl") {
    return {
      valid: false,
      cleanUrl: val,
      normalizedKey: "",
      errorType: "UNSUPPORTED_URL",
      reason: "Shortened share link (maps.app.goo.gl / goo.gl) is unsupported. Export full Google Maps listing URLs from Google Maps Research Studio.",
    };
  }

  const isGoogleHost = host.includes("google.") || host.includes("maps.google");
  if (!isGoogleHost) {
    return {
      valid: false,
      cleanUrl: val,
      normalizedKey: "",
      errorType: "UNSUPPORTED_URL",
      reason: `Unsupported domain "${host}". Only individual Google Maps business listing URLs are accepted.`,
    };
  }

  const pathLower = (parsed.pathname || "").toLowerCase();
  const hasPlacePath = pathLower.includes("/maps/place/");
  const hasCid = parsed.searchParams.has("cid") || parsed.searchParams.has("ludocid");
  const hasFtid = parsed.searchParams.has("ftid") || val.includes("!1s0x");
  const isSearchOnly = pathLower.includes("/maps/search/");

  if (isSearchOnly && !hasPlacePath && !hasFtid && !hasCid) {
    return {
      valid: false,
      cleanUrl: val,
      normalizedKey: "",
      errorType: "UNSUPPORTED_URL",
      reason: "Generic Google Maps search query URL is not an individual business listing (/maps/place/).",
    };
  }

  if (!hasPlacePath && !hasCid && !hasFtid) {
    return {
      valid: false,
      cleanUrl: val,
      normalizedKey: "",
      errorType: "UNSUPPORTED_URL",
      reason: "URL does not reference a specific Google Maps business listing (/maps/place/, cid, or ftid).",
    };
  }

  return {
    valid: true,
    cleanUrl: val,
    normalizedKey: normalizeEnrichmentMapsKey(val),
  };
}

interface DetectedColumns {
  headerRowIndex: number; // -1 if headerless
  urlCol: number;
  fallbackUrlCol: number;
  nameCol: number;
  keywordCol: number;
  websiteCol: number;
  sourceDateCol: number;
  sourceStatusCol: number;
  sheetFallbackKeyword: string;
}

function normHeader(v: unknown): string {
  return String(v ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

function detectColumnsInMatrix(aoa: any[][]): DetectedColumns | null {
  if (!aoa || aoa.length === 0) return null;

  // Detect Google Maps Research Studio row 1 metadata: ["Original Keyword", "<kw>", ...]
  let sheetFallbackKeyword = "";
  const firstCell = normHeader(aoa[0]?.[0]);
  if (firstCell === "original keyword" && aoa[0]?.[1]) {
    const val = String(aoa[0][1]).trim();
    if (val && !val.startsWith("http")) {
      sheetFallbackKeyword = val;
    }
  }

  const URL_CANDIDATES = [
    "full google maps url",
    "google maps url",
    "google maps listing url",
    "maps url",
    "full maps url",
    "maps link",
    "listing url",
    "place url",
    "original url",
    "url",
    "link",
  ];
  const NAME_CANDIDATES = ["business name", "company name", "company", "name", "place name", "title"];
  const KEYWORD_CANDIDATES = ["original keyword", "keyword", "search keyword", "query", "term"];
  const WEBSITE_CANDIDATES = ["website", "official website", "website url"];
  const DATE_CANDIDATES = ["collected date", "source", "source date", "date", "collected time"];
  const STATUS_CANDIDATES = ["status"];

  const scanLimit = Math.min(10, aoa.length);
  for (let r = 0; r < scanLimit; r++) {
    const row = aoa[r] || [];
    const headers = row.map(normHeader);
    let urlCol = -1;
    let fallbackUrlCol = -1;

    for (const candidate of URL_CANDIDATES) {
      const idx = headers.indexOf(candidate);
      if (idx !== -1) {
        if (urlCol === -1) urlCol = idx;
        else if (fallbackUrlCol === -1 && idx !== urlCol) fallbackUrlCol = idx;
      }
    }

    if (urlCol === -1) {
      // Partial header match fallback (e.g. "Maps Listing URL (Full)")
      urlCol = headers.findIndex((h) => h.includes("maps url") || h.includes("google maps"));
    }

    if (urlCol !== -1) {
      const findIdx = (list: string[]) => {
        for (const c of list) {
          const i = headers.indexOf(c);
          if (i !== -1 && i !== urlCol) return i;
        }
        return -1;
      };
      return {
        headerRowIndex: r,
        urlCol,
        fallbackUrlCol,
        nameCol: findIdx(NAME_CANDIDATES),
        keywordCol: findIdx(KEYWORD_CANDIDATES),
        websiteCol: findIdx(WEBSITE_CANDIDATES),
        sourceDateCol: findIdx(DATE_CANDIDATES),
        sourceStatusCol: findIdx(STATUS_CANDIDATES),
        sheetFallbackKeyword,
      };
    }
  }

  // Fallback for headerless tables: find first column with an http URL
  for (let r = 0; r < Math.min(20, aoa.length); r++) {
    const row = aoa[r] || [];
    for (let c = 0; c < row.length; c++) {
      const cell = String(row[c] ?? "").trim();
      if (/^https?:\/\//i.test(cell)) {
        return {
          headerRowIndex: -1,
          urlCol: c,
          fallbackUrlCol: -1,
          nameCol: -1,
          keywordCol: c > 0 ? 0 : -1,
          websiteCol: -1,
          sourceDateCol: -1,
          sourceStatusCol: -1,
          sheetFallbackKeyword,
        };
      }
    }
  }

  return null;
}

function processMatrixRows(
  aoa: any[][],
  sheetName: string,
  seenKeys: Set<string>,
  validRows: ValidatedEnrichmentImportRow[],
  errorRows: EnrichmentImportErrorRow[],
  counters: { totalUploaded: number; dupes: number; invalid: number },
  summarySet: Set<string>
) {
  const cols = detectColumnsInMatrix(aoa);
  if (!cols) return false;

  summarySet.add(
    cols.headerRowIndex >= 0
      ? `Sheet "${sheetName}": auto-detected URL col #${cols.urlCol + 1}${cols.sheetFallbackKeyword ? ` (Keyword: "${cols.sheetFallbackKeyword}")` : ""}`
      : `Sheet "${sheetName}": headerless URL col #${cols.urlCol + 1}`
  );

  const startRow = cols.headerRowIndex >= 0 ? cols.headerRowIndex + 1 : 0;
  for (let r = startRow; r < aoa.length; r++) {
    const row = aoa[r] || [];
    const primaryUrl = String(row[cols.urlCol] ?? "").trim();
    const fallbackUrl = cols.fallbackUrlCol >= 0 ? String(row[cols.fallbackUrlCol] ?? "").trim() : "";
    const rawUrl = primaryUrl || fallbackUrl;
    const businessName = cols.nameCol >= 0 ? String(row[cols.nameCol] ?? "").trim() : "";
    const rowKw = cols.keywordCol >= 0 ? String(row[cols.keywordCol] ?? "").trim() : "";
    const originalKeyword = rowKw || cols.sheetFallbackKeyword;
    const preWebsite = cols.websiteCol >= 0 ? String(row[cols.websiteCol] ?? "").trim() : "";

    // Skip totally empty spacer lines silently
    if (!rawUrl && !businessName && !originalKeyword) continue;

    counters.totalUploaded++;
    const check = validateEnrichmentMapsUrl(rawUrl);
    if (!check.valid) {
      if (check.errorType === "EMPTY_ROW") {
        counters.invalid++;
        errorRows.push({
          sourceRowNumber: r + 1,
          sourceSheet: sheetName,
          rawUrl: "",
          rawBusinessName: businessName,
          originalKeyword,
          errorType: "EMPTY_ROW",
          reason: check.reason || "Empty Google Maps URL",
        });
      } else {
        counters.invalid++;
        errorRows.push({
          sourceRowNumber: r + 1,
          sourceSheet: sheetName,
          rawUrl,
          rawBusinessName: businessName,
          originalKeyword,
          errorType: check.errorType || "INVALID_URL",
          reason: check.reason || "Invalid URL",
        });
      }
      continue;
    }

    if (seenKeys.has(check.normalizedKey)) {
      counters.dupes++;
      errorRows.push({
        sourceRowNumber: r + 1,
        sourceSheet: sheetName,
        rawUrl: check.cleanUrl,
        rawBusinessName: businessName,
        originalKeyword,
        errorType: "DUPLICATE_URL",
        reason: "Duplicate Google Maps listing already present in uploaded file",
      });
      continue;
    }

    seenKeys.add(check.normalizedKey);

    const sourceMeta: Record<string, string> = {};
    if (cols.sourceDateCol >= 0 && row[cols.sourceDateCol]) {
      sourceMeta.collected_date = String(row[cols.sourceDateCol]).trim();
    }
    if (cols.sourceStatusCol >= 0 && row[cols.sourceStatusCol]) {
      sourceMeta.source_status = String(row[cols.sourceStatusCol]).trim();
    }
    if (fallbackUrl && fallbackUrl !== check.cleanUrl) {
      sourceMeta.original_url = fallbackUrl;
    }

    validRows.push({
      sourceRowNumber: r + 1,
      sourceSheet: sheetName,
      googleMapsUrl: check.cleanUrl,
      normalizedUrlKey: check.normalizedKey,
      businessName,
      originalKeyword,
      website: preWebsite || undefined,
      sourceMeta,
    });
  }

  return true;
}

export function parseEnrichmentWorkbookBuffer(buffer: ArrayBuffer | Uint8Array): ParsedEnrichmentImportSummary {
  const wb = XLSX.read(buffer, { type: "array" });
  const seenKeys = new Set<string>();
  const validRows: ValidatedEnrichmentImportRow[] = [];
  const errorRows: EnrichmentImportErrorRow[] = [];
  const counters = { totalUploaded: 0, dupes: 0, invalid: 0 };
  const summarySet = new Set<string>();
  let sheetsProcessed = 0;

  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    return {
      ok: false,
      fileFormat: "xlsx",
      headerError: "Excel workbook contains zero sheets.",
      totalUploadedRows: 0,
      validRows: [],
      errorRows: [],
      duplicateCount: 0,
      invalidCount: 0,
      detectedColumnsSummary: [],
      sheetsProcessed: 0,
    };
  }

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const aoa = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: "" });
    // Skip metadata-only "Summary" tab from Google Maps Research Studio exports when multi-sheet
    if (wb.SheetNames.length > 1 && sheetName.trim().toLowerCase() === "summary") {
      const cols = detectColumnsInMatrix(aoa);
      if (!cols) continue;
    }
    const used = processMatrixRows(aoa, sheetName, seenKeys, validRows, errorRows, counters, summarySet);
    if (used) sheetsProcessed++;
  }

  if (counters.totalUploaded === 0) {
    return {
      ok: false,
      fileFormat: "xlsx",
      headerError: "Could not find a Google Maps URL column or URL rows in the workbook.",
      totalUploadedRows: 0,
      validRows: [],
      errorRows: [],
      duplicateCount: 0,
      invalidCount: 0,
      detectedColumnsSummary: [],
      sheetsProcessed,
    };
  }

  return {
    ok: true,
    fileFormat: "xlsx",
    totalUploadedRows: counters.totalUploaded,
    validRows,
    errorRows,
    duplicateCount: counters.dupes,
    invalidCount: counters.invalid,
    detectedColumnsSummary: Array.from(summarySet).slice(0, 12),
    sheetsProcessed,
  };
}

export function parseEnrichmentTextContent(
  text: string,
  ext: "csv" | "txt"
): ParsedEnrichmentImportSummary {
  const seenKeys = new Set<string>();
  const validRows: ValidatedEnrichmentImportRow[] = [];
  const errorRows: EnrichmentImportErrorRow[] = [];
  const counters = { totalUploaded: 0, dupes: 0, invalid: 0 };
  const summarySet = new Set<string>();

  if (!text || !text.trim()) {
    return {
      ok: false,
      fileFormat: ext,
      headerError: `${ext.toUpperCase()} file is empty.`,
      totalUploadedRows: 0,
      validRows: [],
      errorRows: [],
      duplicateCount: 0,
      invalidCount: 0,
      detectedColumnsSummary: [],
      sheetsProcessed: 0,
    };
  }

  let matrix: any[][] = [];
  if (ext === "csv") {
    matrix = parseColdEmailCsv(text);
  } else {
    const lines = text.split(/\r?\n/);
    matrix = lines.map((line) => {
      const t = line.trim();
      if (!t) return [""];
      if (t.includes("\t")) return t.split("\t").map((s) => s.trim());
      if (t.includes(",http")) {
        const idx = t.indexOf(",http");
        return [t.slice(0, idx).trim(), t.slice(idx + 1).trim()];
      }
      return [t];
    });
  }

  const used = processMatrixRows(matrix, ext.toUpperCase(), seenKeys, validRows, errorRows, counters, summarySet);
  if (!used || counters.totalUploaded === 0) {
    return {
      ok: false,
      fileFormat: ext,
      headerError: `No recognizable Google Maps URL column or URL lines detected in ${ext.toUpperCase()} file.`,
      totalUploadedRows: 0,
      validRows: [],
      errorRows: [],
      duplicateCount: 0,
      invalidCount: 0,
      detectedColumnsSummary: [],
      sheetsProcessed: 0,
    };
  }

  return {
    ok: true,
    fileFormat: ext,
    totalUploadedRows: counters.totalUploaded,
    validRows,
    errorRows,
    duplicateCount: counters.dupes,
    invalidCount: counters.invalid,
    detectedColumnsSummary: Array.from(summarySet),
    sheetsProcessed: 1,
  };
}

export async function parseEnrichmentFileClient(file: File): Promise<ParsedEnrichmentImportSummary> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    const buf = await file.arrayBuffer();
    return parseEnrichmentWorkbookBuffer(buf);
  }
  if (lower.endsWith(".csv")) {
    const text = await file.text();
    return parseEnrichmentTextContent(text, "csv");
  }
  if (lower.endsWith(".txt")) {
    const text = await file.text();
    return parseEnrichmentTextContent(text, "txt");
  }
  return {
    ok: false,
    fileFormat: "csv",
    headerError: "Unsupported file type. Upload an .xlsx, .csv, or .txt file.",
    totalUploadedRows: 0,
    validRows: [],
    errorRows: [],
    duplicateCount: 0,
    invalidCount: 0,
    detectedColumnsSummary: [],
    sheetsProcessed: 0,
  };
}
