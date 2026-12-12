import * as XLSX from "xlsx";
import { sanitizeSpreadsheetCell } from "@/lib/export-formatter";
import { EnrichmentFilterKey, ENRICHMENT_FILTERS } from "@/lib/enrichment-filters";

export const ENRICHMENT_EXPORT_HEADERS = [
  "Business Name",
  "Email",
  "Email Verification Status",
  "Phone Number",
  "Normalized Phone",
  "Website",
  "Contact Page URL",
  "Business Address",
  "City",
  "State / Region",
  "Country",
  "Business Category",
  "Google Maps URL",
  "Original Keyword",
  "Email Source URL",
  "Phone Source URL",
  "Extraction Status",
  "Extraction Date",
  "Negative Review Summary",
  "Review Confidence",
  "Opportunity Analysis",
  "Personalized Subject",
  "Personalized Email Body",
  "Review Source URL",
  "Rating",
  "Review Count",
  "Photo URL",
] as const;

function formatUtcOrPktDate(raw?: string | null): string {
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return (
    d.toLocaleString("en-GB", {
      timeZone: "Asia/Karachi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }) + " PKT"
  );
}

function safeUrlCell(raw?: string | null): string {
  const val = String(raw || "").trim();
  if (!val) return "";
  if (/^https?:\/\//i.test(val)) return val;
  return sanitizeSpreadsheetCell(val);
}

export function mapEnrichmentItemToRowArray(item: any): any[] {
  const bName = String(item.business_name || item.source_business_name || "").trim();
  const email = String(item.email || "").trim();
  const emailStatus = String(item.email_verification_status || (email ? "Found" : "Missing")).trim();
  const phone = String(item.phone || "").trim();
  const normPhone = String(item.normalized_phone || "").trim();
  const website = safeUrlCell(item.website);
  const contactPage = safeUrlCell(item.contact_page_url);
  const address = String(item.address || "").trim();
  const city = String(item.city || "").trim();
  const stateRegion = String(item.state_region || "").trim();
  const country = String(item.country || "").trim();
  const category = String(item.business_category || "").trim();
  const mapsUrl = safeUrlCell(item.google_maps_url);
  const origKw = String(item.original_keyword || "").trim();
  const emailSrc = safeUrlCell(item.email_source_url);
  const phoneSrc = safeUrlCell(item.phone_source_url);
  const extStatus = String(item.extraction_status || item.job_status || "").trim();
  const extDate = formatUtcOrPktDate(item.extracted_at || item.updated_at);
  const revSummary = String(item.review_summary || "").trim();
  const revConf = String(item.review_confidence || "Unavailable").trim();
  const oppAnalysis = String(item.opportunity_analysis || "").trim();
  const emailSubj = String(item.personalized_subject || "").trim();
  const emailBody = String(item.personalized_body || "").trim();
  const revSrc = safeUrlCell(item.review_source_url);

  return [
    sanitizeSpreadsheetCell(bName),
    sanitizeSpreadsheetCell(email),
    sanitizeSpreadsheetCell(emailStatus),
    sanitizeSpreadsheetCell(phone),
    sanitizeSpreadsheetCell(normPhone),
    website,
    contactPage,
    sanitizeSpreadsheetCell(address),
    sanitizeSpreadsheetCell(city),
    sanitizeSpreadsheetCell(stateRegion),
    sanitizeSpreadsheetCell(country),
    sanitizeSpreadsheetCell(category),
    mapsUrl,
    sanitizeSpreadsheetCell(origKw),
    emailSrc,
    phoneSrc,
    sanitizeSpreadsheetCell(extStatus),
    sanitizeSpreadsheetCell(extDate),
    sanitizeSpreadsheetCell(revSummary),
    sanitizeSpreadsheetCell(revConf),
    sanitizeSpreadsheetCell(oppAnalysis),
    sanitizeSpreadsheetCell(emailSubj),
    sanitizeSpreadsheetCell(emailBody),
    revSrc,
    item.rating != null ? Number(item.rating) : "",
    item.review_count != null ? Number(item.review_count) : "",
    safeUrlCell(item.photo_url),
  ];
}

export function buildEnrichmentExportWorkbook(
  items: any[],
  meta: {
    batchId: string;
    batchName: string;
    originalFilename?: string;
    filterKey: EnrichmentFilterKey;
  }
): XLSX.WorkBook {
  const filterMeta = ENRICHMENT_FILTERS.find((f) => f.key === meta.filterKey) || ENRICHMENT_FILTERS[0];
  const aoa: any[][] = [[...ENRICHMENT_EXPORT_HEADERS]];
  for (const item of items) {
    aoa.push(mapEnrichmentItemToRowArray(item));
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [
    { wch: 30 }, // Business Name
    { wch: 30 }, // Email
    { wch: 22 }, // Email Verification Status
    { wch: 18 }, // Phone Number
    { wch: 18 }, // Normalized Phone
    { wch: 34 }, // Website
    { wch: 36 }, // Contact Page URL
    { wch: 38 }, // Business Address
    { wch: 16 }, // City
    { wch: 14 }, // State / Region
    { wch: 16 }, // Country
    { wch: 24 }, // Business Category
    { wch: 46 }, // Google Maps URL
    { wch: 28 }, // Original Keyword
    { wch: 36 }, // Email Source URL
    { wch: 42 }, // Phone Source URL
    { wch: 24 }, // Extraction Status
    { wch: 20 }, // Extraction Date
    { wch: 44 }, // Negative Review Summary
    { wch: 16 }, // Review Confidence
    { wch: 48 }, // Opportunity Analysis
    { wch: 40 }, // Personalized Subject
    { wch: 62 }, // Personalized Email Body
    { wch: 44 }, // Review Source URL
  ];

  // Freeze header row and enable AutoFilter across 24 columns
  ws["!views"] = [{ state: "frozen", ySplit: 1 }];
  ws["!autofilter"] = { ref: `A1:X${Math.max(1, aoa.length)}` };

  // Attach genuine Excel clickable hyperlinks on URL columns:
  // F (col 5): Website, G (col 6): Contact Page URL, M (col 12): Google Maps URL,
  // O (col 14): Email Source URL, P (col 15): Phone Source URL, X (col 23): Review Source URL
  const hyperlinkCols: Array<[number, string]> = [
    [5, "F"],
    [6, "G"],
    [12, "M"],
    [14, "O"],
    [15, "P"],
    [23, "X"],
  ];
  for (let rowIdx = 1; rowIdx < aoa.length; rowIdx++) {
    const excelRow = rowIdx + 1;
    const row = aoa[rowIdx];
    for (const [colIdx, colLetter] of hyperlinkCols) {
      const val = String(row[colIdx] || "").trim();
      if (/^https?:\/\//i.test(val)) {
        const ref = `${colLetter}${excelRow}`;
        if (ws[ref]) {
          ws[ref].l = { Target: val, Tooltip: val };
        }
      }
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Enriched Businesses");

  const summaryRows = [
    ["Platform", "USMAN AI GTM — Business Contact Enrichment Studio"],
    ["Batch ID", meta.batchId],
    ["Batch Name", sanitizeSpreadsheetCell(meta.batchName)],
    ["Original Source File", sanitizeSpreadsheetCell(meta.originalFilename || "")],
    ["Applied Filter", filterMeta.label],
    ["Filter Logic", filterMeta.description],
    ["Exported Record Count", items.length],
    ["Exported Timestamp", formatUtcOrPktDate(new Date().toISOString())],
    [
      "Verification Notice",
      "Email verification statuses reflect genuine syntax, public source extraction, and DNS MX checks only. No emails were guessed or sent.",
    ],
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary["!cols"] = [{ wch: 24 }, { wch: 80 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, "Export Summary");

  return wb;
}

export function buildEnrichmentXlsxUint8Array(
  items: any[],
  meta: {
    batchId: string;
    batchName: string;
    originalFilename?: string;
    filterKey: EnrichmentFilterKey;
  }
): Uint8Array {
  const wb = buildEnrichmentExportWorkbook(items, meta);
  const out = XLSX.write(wb, { type: "array", bookType: "xlsx", compression: true });
  return new Uint8Array(out);
}

export function buildImportErrorsXlsxUint8Array(
  errors: Array<{
    source_sheet?: string;
    source_row_number?: number;
    raw_url?: string;
    raw_business_name?: string;
    original_keyword?: string;
    error_type?: string;
    reason?: string;
  }>,
  batchName: string
): Uint8Array {
  const headers = [
    "Worksheet / Source",
    "Row #",
    "Error Type",
    "Reason",
    "Raw URL",
    "Business Name",
    "Original Keyword",
  ];
  const aoa: any[][] = [
    headers,
    ...errors.map((e) => [
      sanitizeSpreadsheetCell(e.source_sheet || ""),
      Number(e.source_row_number || 0),
      sanitizeSpreadsheetCell(e.error_type || ""),
      sanitizeSpreadsheetCell(e.reason || ""),
      sanitizeSpreadsheetCell(e.raw_url || ""),
      sanitizeSpreadsheetCell(e.raw_business_name || ""),
      sanitizeSpreadsheetCell(e.original_keyword || ""),
    ]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [
    { wch: 24 },
    { wch: 10 },
    { wch: 18 },
    { wch: 48 },
    { wch: 56 },
    { wch: 28 },
    { wch: 30 },
  ];
  ws["!views"] = [{ state: "frozen", ySplit: 1 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Import Errors");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx", compression: true }));
}
