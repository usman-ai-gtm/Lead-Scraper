import * as XLSX from "xlsx";
import { sanitizeSpreadsheetCell, escapeCsvCell } from "@/lib/export-formatter";
import { buildStandardPdfBuffer } from "@/lib/pdf-table-export";

export type BuyerExportScope =
  | "all"
  | "selected"
  | "filtered"
  | "pakistan_only"
  | "international_only"
  | "interested"
  | "with_phone"
  | "with_email";

export const BUYER_EXPORT_HEADERS = [
  "Prospect ID",
  "Company Name",
  "Qualification Type",
  "Qualification Score",
  "Confidence",
  "CRM Pipeline Stage",
  "Primary Phone",
  "Normalized Phone",
  "Pakistan Phone?",
  "Primary Email",
  "Website",
  "Country",
  "City",
  "Geography Scope",
  "Buyer Category",
  "Acquisition Signals",
  "Qualification Reason",
  "Primary Source URL",
  "Discovery Provider",
  "Follow-up Date",
  "Owner Notes",
  "Discovered At",
] as const;

export function buildBuyerProspectFilterSql(ownerUserId: number, f: {
  search?: string | null;
  geography_scope?: string | null;
  country?: string | null;
  qualification_type?: string | null;
  crm_status?: string | null;
  has_phone?: string | null;
  has_email?: string | null;
}) {
  const clauses: string[] = ["owner_user_id = $1"];
  const values: any[] = [ownerUserId];
  let idx = 2;

  if (f.search && f.search.trim()) {
    clauses.push(
      `(company_name ILIKE $${idx} OR COALESCE(website,'') ILIKE $${idx} OR COALESCE(primary_email,'') ILIKE $${idx} OR COALESCE(primary_phone,'') ILIKE $${idx} OR COALESCE(acquisition_signals,'') ILIKE $${idx})`
    );
    values.push(`%${f.search.trim()}%`);
    idx++;
  }
  if (f.geography_scope && f.geography_scope.trim()) {
    clauses.push(`geography_scope = $${idx}`);
    values.push(f.geography_scope.trim().toUpperCase());
    idx++;
  }
  if (f.country && f.country.trim()) {
    clauses.push(`LOWER(COALESCE(country,'')) = LOWER($${idx})`);
    values.push(f.country.trim());
    idx++;
  }
  if (f.qualification_type && f.qualification_type.trim()) {
    clauses.push(`qualification_type = $${idx}`);
    values.push(f.qualification_type.trim());
    idx++;
  }
  if (f.crm_status && f.crm_status.trim()) {
    clauses.push(`crm_status = $${idx}`);
    values.push(f.crm_status.trim());
    idx++;
  }
  if (f.has_phone === "true") {
    clauses.push(`NULLIF(TRIM(COALESCE(primary_phone,'')),'') IS NOT NULL`);
  }
  if (f.has_email === "true") {
    clauses.push(`NULLIF(TRIM(COALESCE(primary_email,'')),'') IS NOT NULL`);
  }

  return { whereSql: clauses.join(" AND "), values, nextIdx: idx };
}

function safeUrl(raw?: string | null): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  return sanitizeSpreadsheetCell(s);
}

export function generateBuyerExportBuffer(
  prospects: any[],
  format: "csv" | "xlsx" | "pdf"
): { buffer: Buffer; mimeType: string; extension: string } {
  const rows = [
    Array.from(BUYER_EXPORT_HEADERS),
    ...prospects.map((p) => [
      String(p.id),
      sanitizeSpreadsheetCell(p.company_name || ""),
      sanitizeSpreadsheetCell(p.qualification_type || ""),
      String(p.qualification_score ?? 0),
      sanitizeSpreadsheetCell(p.confidence_level || ""),
      sanitizeSpreadsheetCell(p.crm_status || "New"),
      sanitizeSpreadsheetCell(p.primary_phone || ""),
      sanitizeSpreadsheetCell(p.normalized_phone || ""),
      p.is_pakistan_phone ? "YES" : "NO",
      sanitizeSpreadsheetCell(p.primary_email || ""),
      safeUrl(p.website),
      sanitizeSpreadsheetCell(p.country || ""),
      sanitizeSpreadsheetCell(p.city || ""),
      sanitizeSpreadsheetCell(p.geography_scope || ""),
      sanitizeSpreadsheetCell(p.company_category || ""),
      sanitizeSpreadsheetCell(p.acquisition_signals || ""),
      sanitizeSpreadsheetCell(p.qualification_reason || ""),
      safeUrl(p.primary_source_url),
      sanitizeSpreadsheetCell(p.discovery_provider || ""),
      sanitizeSpreadsheetCell(p.follow_up_date ? String(p.follow_up_date).slice(0, 10) : ""),
      sanitizeSpreadsheetCell(p.notes || ""),
      sanitizeSpreadsheetCell(p.discovered_at ? new Date(p.discovered_at).toISOString() : ""),
    ]),
  ];

  if (format === "csv") {
    const csvText = rows.map((r) => r.map((c) => escapeCsvCell(c)).join(",")).join("\r\n");
    return {
      buffer: Buffer.from("\uFEFF" + csvText, "utf8"),
      mimeType: "text/csv; charset=utf-8",
      extension: "csv",
    };
  }

  if (format === "pdf") {
    const pdfRows = prospects.map((p) => ({
      company: p.company_name || "-",
      qualification: `${p.qualification_type || "-"} (${p.qualification_score ?? 0})`,
      stage: p.crm_status || "New",
      phone: p.normalized_phone || p.primary_phone || "No public phone",
      email: p.primary_email || "-",
      website: p.website || "-",
      geo: [p.city, p.country || p.geography_scope].filter(Boolean).join(", ") || "-",
      category: p.company_category || "-",
    }));
    const buffer = buildStandardPdfBuffer({
      title: "USMAN AI GTM — Software Buyer Discovery Prospects",
      subtitle: "Verified Public Acquisition Signals, Phones, Emails & CRM Pipeline Stages",
      filenamePrefix: "buyer_prospects",
      orientation: "landscape",
      columns: [
        { header: "Company Name", key: "company", width: 42 },
        { header: "Qualification", key: "qualification", width: 44 },
        { header: "CRM Stage", key: "stage", width: 22 },
        { header: "Phone", key: "phone", width: 32 },
        { header: "Email", key: "email", width: 40 },
        { header: "Website", key: "website", width: 40 },
        { header: "Geography", key: "geo", width: 28 },
        { header: "Category", key: "category", width: 34 },
      ],
      rows: pdfRows,
    });
    return {
      buffer,
      mimeType: "application/pdf",
      extension: "pdf",
    };
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = BUYER_EXPORT_HEADERS.map((h) => ({ wch: Math.max(16, Math.min(42, h.length + 6)) }));
  XLSX.utils.book_append_sheet(wb, ws, "Software Buyer Prospects");
  return {
    buffer: XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer,
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    extension: "xlsx",
  };
}
