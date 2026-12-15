import * as XLSX from "xlsx";
import { sanitizeSpreadsheetCell, escapeCsvCell } from "@/lib/export-formatter";
import { buildStandardPdfBuffer } from "@/lib/pdf-table-export";

export type ContactsExportFormat = "google_contacts_csv" | "csv" | "xlsx" | "pdf";
export type ContactsExportScope = "all" | "selected" | "filtered";

// Exact Google Contacts CSV columns matching Google Contacts importer & spec Section F
export const GOOGLE_CONTACTS_CSV_HEADERS = [
  "Name",
  "Given Name",
  "Organization Name",
  "Phone 1 - Type",
  "Phone 1 - Value",
  "Email 1 - Type",
  "Email 1 - Value",
  "Website",
  "Address",
  "Notes",
] as const;

export const STANDARD_CONTACTS_EXPORT_HEADERS = [
  "GTM ID",
  "GTM Display Name",
  "Business Name",
  "Normalized Phone (E.164)",
  "Original Phone Number",
  "Country Code",
  "Country",
  "Business Email",
  "Website",
  "Business Category",
  "Address",
  "City",
  "Google Maps URL",
  "LinkedIn URL",
  "Primary Source",
  "All Sources",
  "Associated Businesses Count",
  "Valid Phone",
  "Notes",
  "Created At",
  "Updated At",
] as const;

function safeUrl(raw?: string | null): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  return sanitizeSpreadsheetCell(s);
}

export function generateContactsExportFile(
  contacts: any[],
  format: ContactsExportFormat
): { buffer: Buffer; mimeType: string; extension: string; filenamePrefix: string } {
  if (format === "google_contacts_csv") {
    const rows = [
      Array.from(GOOGLE_CONTACTS_CSV_HEADERS),
      ...contacts.map((c) => {
        const gtmId = String(c.gtm_id || "").trim();
        const bizName = String(c.business_name || "").trim();
        const fullContactName = bizName ? `${gtmId} ${bizName}` : gtmId;
        const phoneVal = String(c.normalized_phone || c.raw_phone || "").trim();
        const emailVal = String(c.email || "").trim();
        const addressCombined = [c.address, c.city, c.country_name].filter(Boolean).join(", ");
        const noteParts = [
          `GTM ID: ${gtmId}`,
          c.category ? `Category: ${c.category}` : "",
          c.primary_source ? `Source: ${c.primary_source}` : "",
          Number(c.business_count || 1) > 1 ? `Shared by ${c.business_count} businesses` : "",
          c.google_maps_url ? `Maps: ${c.google_maps_url}` : "",
          c.linkedin_url ? `LinkedIn: ${c.linkedin_url}` : "",
          c.notes ? String(c.notes) : "",
        ]
          .filter(Boolean)
          .join(" | ");

        return [
          sanitizeSpreadsheetCell(fullContactName),
          sanitizeSpreadsheetCell(gtmId),
          sanitizeSpreadsheetCell(bizName),
          "Work",
          sanitizeSpreadsheetCell(phoneVal),
          emailVal ? "Work" : "",
          sanitizeSpreadsheetCell(emailVal),
          safeUrl(c.website),
          sanitizeSpreadsheetCell(addressCombined),
          sanitizeSpreadsheetCell(noteParts),
        ];
      }),
    ];

    const csvText = rows.map((r) => r.map((cell) => escapeCsvCell(cell)).join(",")).join("\r\n");
    return {
      buffer: Buffer.from("\uFEFF" + csvText, "utf8"),
      mimeType: "text/csv; charset=utf-8",
      extension: "csv",
      filenamePrefix: "google_contacts_gtm",
    };
  }

  const standardRows = [
    Array.from(STANDARD_CONTACTS_EXPORT_HEADERS),
    ...contacts.map((c) => [
      sanitizeSpreadsheetCell(c.gtm_id || ""),
      sanitizeSpreadsheetCell(c.gtm_display_name || ""),
      sanitizeSpreadsheetCell(c.business_name || ""),
      sanitizeSpreadsheetCell(c.normalized_phone || ""),
      sanitizeSpreadsheetCell(c.raw_phone || ""),
      sanitizeSpreadsheetCell(c.country_code || ""),
      sanitizeSpreadsheetCell(c.country_name || c.country_iso || ""),
      sanitizeSpreadsheetCell(c.email || ""),
      safeUrl(c.website),
      sanitizeSpreadsheetCell(c.category || ""),
      sanitizeSpreadsheetCell(c.address || ""),
      sanitizeSpreadsheetCell(c.city || ""),
      safeUrl(c.google_maps_url),
      safeUrl(c.linkedin_url),
      sanitizeSpreadsheetCell(c.primary_source || ""),
      sanitizeSpreadsheetCell(Array.isArray(c.source_flags) ? c.source_flags.join(", ") : ""),
      String(c.business_count || 1),
      c.is_valid_phone ? "YES" : "NO",
      sanitizeSpreadsheetCell(c.notes || ""),
      sanitizeSpreadsheetCell(c.created_at ? new Date(c.created_at).toISOString() : ""),
      sanitizeSpreadsheetCell(c.updated_at ? new Date(c.updated_at).toISOString() : ""),
    ]),
  ];

  if (format === "csv") {
    const csvText = standardRows.map((r) => r.map((cell) => escapeCsvCell(cell)).join(",")).join("\r\n");
    return {
      buffer: Buffer.from("\uFEFF" + csvText, "utf8"),
      mimeType: "text/csv; charset=utf-8",
      extension: "csv",
      filenamePrefix: "usman_gtm_contacts",
    };
  }

  if (format === "pdf") {
    const pdfRows = contacts.map((c) => ({
      gtm_id: c.gtm_id || "-",
      business_name: c.business_name || "-",
      phone: c.normalized_phone || c.raw_phone || "-",
      country: c.country_name || c.country_iso || "-",
      email: c.email || "-",
      website: c.website || "-",
      category: c.category || "-",
      primary_source: c.primary_source || "-",
      business_count: String(c.business_count || 1),
    }));
    const buffer = buildStandardPdfBuffer({
      title: "USMAN AI GTM — Google Contacts Management Directory",
      subtitle: "Sequential GTM Contacts & Multi-Source Business Relations",
      filenamePrefix: "usman_gtm_contacts",
      orientation: "landscape",
      columns: [
        { header: "GTM ID", key: "gtm_id", width: 20 },
        { header: "Business Name", key: "business_name", width: 45 },
        { header: "Phone", key: "phone", width: 32 },
        { header: "Country", key: "country", width: 24 },
        { header: "Email", key: "email", width: 42 },
        { header: "Website", key: "website", width: 42 },
        { header: "Category", key: "category", width: 28 },
        { header: "Source", key: "primary_source", width: 28 },
        { header: "Links", key: "business_count", width: 12 },
      ],
      rows: pdfRows,
    });
    return {
      buffer,
      mimeType: "application/pdf",
      extension: "pdf",
      filenamePrefix: "usman_gtm_contacts",
    };
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(standardRows);
  ws["!cols"] = STANDARD_CONTACTS_EXPORT_HEADERS.map((h) => ({ wch: Math.max(16, Math.min(40, h.length + 6)) }));
  XLSX.utils.book_append_sheet(wb, ws, "GTM Contacts");
  const xlsxBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return {
    buffer: xlsxBuf,
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    extension: "xlsx",
    filenamePrefix: "usman_gtm_contacts",
  };
}
