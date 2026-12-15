import * as XLSX from "xlsx";
import { escapeCsvCell } from "@/lib/export-formatter";
import { buildStandardPdfBuffer } from "@/lib/pdf-table-export";

export const LINKEDIN_URL_EXPORT_COLUMNS = [
  { key: "canonical_url", label: "LinkedIn Profile URL" },
  { key: "parsed_name", label: "Full Name (Indexed)" },
  { key: "parsed_headline", label: "Headline (Indexed)" },
  { key: "parsed_company", label: "Company (Indexed)" },
  { key: "parsed_location", label: "Location (Indexed)" },
  { key: "keyword", label: "Keyword" },
  { key: "search_query", label: "Search Query" },
  { key: "search_provider", label: "Search Provider" },
  { key: "import_source", label: "Source Type" },
  { key: "created_at", label: "Collected At" },
] as const;

export const LINKEDIN_ENRICHMENT_EXPORT_COLUMNS = [
  { key: "full_name", label: "Full Name" },
  { key: "linkedin_url", label: "LinkedIn Profile URL" },
  { key: "headline", label: "Professional Headline" },
  { key: "job_title", label: "Current Job Title" },
  { key: "company_name", label: "Current Company" },
  { key: "industry", label: "Industry" },
  { key: "location", label: "Public Location" },
  { key: "about_summary", label: "Professional Summary" },
  { key: "company_website", label: "Public Business Website" },
  { key: "email", label: "Public Business Email" },
  { key: "email_type", label: "Email Type" },
  { key: "email_verification_status", label: "Verification Status" },
  { key: "email_is_linkedin_public", label: "Email Found On LinkedIn Index" },
  { key: "profile_source_url", label: "Profile Source URL" },
  { key: "email_source_url", label: "Email Source URL" },
  { key: "provider_used", label: "Provider Used" },
  { key: "confidence_level", label: "Confidence Level" },
  { key: "enrichment_level", label: "Enrichment Level" },
  { key: "job_status", label: "Processing Status" },
  { key: "original_keyword", label: "Original Keyword" },
  { key: "collected_at", label: "Collection Date" },
  { key: "last_error", label: "Notes / Error" },
] as const;

export function buildTabularExportPayload(params: {
  rows: Record<string, any>[];
  availableColumns: ReadonlyArray<{ key: string; label: string }>;
  selectedFields?: string[] | null;
  format: "xlsx" | "csv" | "json" | "pdf";
  sheetName: string;
  pdfTitle?: string;
}): {
  contentType: string;
  body: string | Uint8Array;
} {
  const cols =
    params.selectedFields && params.selectedFields.length > 0
      ? params.availableColumns.filter((c) => params.selectedFields!.includes(c.key))
      : [...params.availableColumns];
  const effectiveCols = cols.length > 0 ? cols : [...params.availableColumns];

  if (params.format === "json") {
    const jsonRows = params.rows.map((r) => {
      const obj: Record<string, any> = {};
      for (const c of effectiveCols) {
        obj[c.key] = r[c.key] ?? null;
      }
      return obj;
    });
    return {
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ count: jsonRows.length, exported_at: new Date().toISOString(), records: jsonRows }, null, 2),
    };
  }

  const headerRow = effectiveCols.map((c) => c.label);
  const dataRows = params.rows.map((r) =>
    effectiveCols.map((c) => {
      const val = r[c.key];
      if (val === null || val === undefined) return "";
      if (val instanceof Date) return val.toISOString();
      if (typeof val === "boolean") return val ? "Yes" : "No";
      return String(val);
    })
  );

  if (params.format === "csv") {
    const csvLines = [headerRow, ...dataRows].map((row) => row.map(escapeCsvCell).join(","));
    return {
      contentType: "text/csv; charset=utf-8",
      body: csvLines.join("\n"),
    };
  }

  if (params.format === "pdf") {
    const pdfCols = effectiveCols.slice(0, 7).map((c) => ({
      header: c.label.slice(0, 22),
      key: c.key,
      width: Math.max(22, Math.floor(250 / Math.min(7, effectiveCols.length))),
    }));
    const pdfRows = params.rows.map((r) => {
      const obj: Record<string, any> = {};
      for (const c of effectiveCols.slice(0, 7)) {
        const val = r[c.key];
        obj[c.key] = val === null || val === undefined ? "-" : val instanceof Date ? val.toISOString() : typeof val === "boolean" ? (val ? "Yes" : "No") : String(val);
      }
      return obj;
    });
    const pdfBuf = buildStandardPdfBuffer({
      title: params.pdfTitle || `USMAN AI GTM — ${params.sheetName.replace(/_/g, " ")}`,
      subtitle: `Exported ${params.rows.length} record(s)`,
      filenamePrefix: params.sheetName.toLowerCase(),
      orientation: "landscape",
      columns: pdfCols,
      rows: pdfRows,
    });
    return {
      contentType: "application/pdf",
      body: new Uint8Array(pdfBuf),
    };
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headerRow, ...dataRows]);
  ws["!cols"] = effectiveCols.map((c) => ({ wch: Math.max(16, Math.min(44, c.label.length + 10)) }));
  XLSX.utils.book_append_sheet(wb, ws, params.sheetName.slice(0, 31));
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  return {
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    body: new Uint8Array(buf),
  };
}
