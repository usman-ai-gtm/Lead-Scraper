import * as XLSX from "xlsx";
import { sanitizeSpreadsheetCell, escapeCsvCell } from "@/lib/export-formatter";

export type WaExportScope =
  | "available_only"
  | "not_available_only"
  | "unknown_only"
  | "invalid_only"
  | "failed_only"
  | "all"
  | "selected";

export const WA_VERIFY_EXPORT_HEADERS = [
  "Business Name",
  "Business Category",
  "Country",
  "City / Location",
  "Original Phone Number",
  "Normalized Phone Number",
  "WhatsApp Verification Status",
  "Verification Method",
  "Verification Date",
  "WhatsApp Chat Link",
  "WhatsApp Business Display Name",
  "Business Description",
  "Business Website",
  "Business Email",
  "Public Business Address",
  "Profile Picture URL",
  "Google Maps URL",
  "LinkedIn Profile URL",
  "Original Data Source",
  "Verification Error / Notes",
] as const;

function formatExportDate(raw?: string | null): string {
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

function safeUrl(raw?: string | null): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  return sanitizeSpreadsheetCell(s);
}

export function buildWaExportScopeWhereClause(
  scope: WaExportScope,
  selectedIds: number[] = [],
  startParamIndex = 2
): { sql: string; values: any[] } {
  switch (scope) {
    case "available_only":
      // CRITICAL: Never allow UNKNOWN, PENDING, INVALID_NUMBER, or FAILED into Available export
      return { sql: "whatsapp_status = 'WHATSAPP_AVAILABLE'", values: [] };
    case "not_available_only":
      return { sql: "whatsapp_status = 'WHATSAPP_NOT_AVAILABLE'", values: [] };
    case "unknown_only":
      return { sql: "whatsapp_status = 'UNKNOWN'", values: [] };
    case "invalid_only":
      return { sql: "whatsapp_status = 'INVALID_NUMBER'", values: [] };
    case "failed_only":
      return { sql: "whatsapp_status = 'VERIFICATION_FAILED'", values: [] };
    case "selected": {
      const clean = selectedIds.filter((n) => Number.isFinite(n) && n > 0);
      if (clean.length === 0) {
        return { sql: "1 = 0", values: [] };
      }
      return { sql: `id = ANY($${startParamIndex}::bigint[])`, values: [clean] };
    }
    case "all":
    default:
      return { sql: "1 = 1", values: [] };
  }
}

export function mapWaRecordToExportRow(rec: any): string[] {
  const sourceLabel = [
    rec.source_type,
    rec.source_filename || rec.source_session_id || rec.source_batch_id || "",
  ]
    .filter(Boolean)
    .join(" — ");

  const errorOrNotes = [rec.number_validation_error, rec.error_details, rec.notes]
    .filter(Boolean)
    .join(" | ");

  const picCell = rec.wa_profile_picture_url
    ? safeUrl(rec.wa_profile_picture_url)
    : sanitizeSpreadsheetCell(
        rec.wa_profile_picture_status || "Profile Picture Not Available Through Authorized Sources."
      );

  return [
    sanitizeSpreadsheetCell(rec.business_name || ""),
    sanitizeSpreadsheetCell(rec.business_category || ""),
    sanitizeSpreadsheetCell(rec.country || rec.country_iso || ""),
    sanitizeSpreadsheetCell(rec.location || ""),
    sanitizeSpreadsheetCell(rec.original_phone || ""),
    sanitizeSpreadsheetCell(rec.normalized_phone || ""),
    sanitizeSpreadsheetCell(rec.whatsapp_status || "PENDING"),
    sanitizeSpreadsheetCell(rec.verification_method || rec.verification_provider || ""),
    sanitizeSpreadsheetCell(formatExportDate(rec.verified_at)),
    safeUrl(rec.wa_me_link || ""),
    sanitizeSpreadsheetCell(rec.wa_business_display_name || ""),
    sanitizeSpreadsheetCell(rec.wa_business_description || ""),
    safeUrl(rec.wa_business_website || rec.website || ""),
    sanitizeSpreadsheetCell(rec.wa_business_email || rec.business_email || ""),
    sanitizeSpreadsheetCell(rec.wa_business_address || ""),
    picCell,
    safeUrl(rec.google_maps_url || ""),
    safeUrl(rec.linkedin_profile_url || ""),
    sanitizeSpreadsheetCell(sourceLabel),
    sanitizeSpreadsheetCell(errorOrNotes),
  ];
}

export function generateWaExportBuffer(
  records: any[],
  format: "xlsx" | "csv",
  batchName = "whatsapp_verification"
): { buffer: Buffer; mimeType: string; extension: string } {
  const rows = [Array.from(WA_VERIFY_EXPORT_HEADERS), ...records.map(mapWaRecordToExportRow)];

  if (format === "csv") {
    const csvLines = rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(",")).join("\r\n");
    return {
      buffer: Buffer.from("\uFEFF" + csvLines, "utf8"),
      mimeType: "text/csv; charset=utf-8",
      extension: "csv",
    };
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = WA_VERIFY_EXPORT_HEADERS.map((h) => ({ wch: Math.max(18, Math.min(42, h.length + 6)) }));
  XLSX.utils.book_append_sheet(wb, ws, "WhatsApp Verification");
  const xlsxOut = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return {
    buffer: xlsxOut,
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    extension: "xlsx",
  };
}
