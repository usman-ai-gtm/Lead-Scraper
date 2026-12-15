import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { verifyStrictOwnerModule, getOwnerModuleSql } from "@/lib/owner-only-auth";
import { sanitizeSpreadsheetCell, escapeCsvCell } from "@/lib/export-formatter";
import { buildStandardPdfBuffer } from "@/lib/pdf-table-export";

export const dynamic = "force-dynamic";

async function handleExport(req: Request, payload: any) {
  const auth = await verifyStrictOwnerModule(req, "all_other_resources_research");
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getOwnerModuleSql()!;
  const ownerId = auth.ownerUser.id;
  const fmtRaw = String(payload.format || "xlsx").toLowerCase();
  const format = fmtRaw === "pdf" ? "pdf" : fmtRaw === "csv" ? "csv" : "xlsx";
  const sourcePlatform = String(payload.source_platform || "").trim();

  const clauses = ["owner_user_id = $1"];
  const values: any[] = [ownerId];
  let idx = 2;
  if (sourcePlatform && sourcePlatform !== "ALL") {
    clauses.push(`LOWER(source_platform) = LOWER($${idx})`);
    values.push(sourcePlatform);
    idx++;
  }
  if (payload.has_email) clauses.push("email_status = 'PUBLIC_FOUND'");
  if (payload.has_phone) clauses.push("phone_status != 'MISSING'");

  const rows = await sql.query(
    `SELECT * FROM owner_other_research_results WHERE ${clauses.join(" AND ")} ORDER BY id DESC`,
    values
  );

  const stamp = new Date().toISOString().slice(0, 10);

  if (format === "pdf") {
    const pdfBuf = buildStandardPdfBuffer({
      title: "USMAN AI GTM — All Other Resources Research Report",
      subtitle: sourcePlatform && sourcePlatform !== "ALL" ? `Source Filter: ${sourcePlatform}` : "All Supported Web & Social Sources",
      filenamePrefix: "other_resources_research",
      orientation: "landscape",
      columns: [
        { header: "Business / Profile", key: "business_name", width: 42 },
        { header: "Platform", key: "source_platform", width: 22 },
        { header: "Website", key: "website", width: 42 },
        { header: "Public Email", key: "public_email", width: 40 },
        { header: "Public Phone", key: "public_phone", width: 28 },
        { header: "Social URL", key: "social_profile_url", width: 42 },
        { header: "Location", key: "location_text", width: 26 },
        { header: "Source URL", key: "source_url", width: 40 },
      ],
      rows: (rows || []).map((r: any) => ({
        business_name: r.business_name || "-",
        source_platform: r.source_platform || "-",
        website: r.website || "-",
        public_email: r.public_email || "Missing",
        public_phone: r.normalized_phone || r.public_phone || "Missing",
        social_profile_url: r.social_profile_url || "-",
        location_text: r.location_text || [r.city, r.country].filter(Boolean).join(", ") || "-",
        source_url: r.source_url || "-",
      })),
    });
    return new NextResponse(new Uint8Array(pdfBuf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="other_resources_${stamp}.pdf"`,
      },
    });
  }

  const headers = [
    "ID",
    "Business Name",
    "Source Platform",
    "Public Website",
    "Public Email",
    "Email Status",
    "Public Phone",
    "Normalized Phone",
    "Phone Status",
    "Social Profile URL",
    "Location",
    "Keyword",
    "Category",
    "Industry",
    "Description",
    "Source URL",
    "Discovered At",
  ];

  const dataRows = (rows || []).map((r: any) => [
    r.id,
    sanitizeSpreadsheetCell(r.business_name),
    sanitizeSpreadsheetCell(r.source_platform),
    sanitizeSpreadsheetCell(r.website || ""),
    sanitizeSpreadsheetCell(r.public_email || ""),
    r.email_status || "MISSING",
    sanitizeSpreadsheetCell(r.public_phone || ""),
    sanitizeSpreadsheetCell(r.normalized_phone || ""),
    r.phone_status || "MISSING",
    sanitizeSpreadsheetCell(r.social_profile_url || ""),
    sanitizeSpreadsheetCell(r.location_text || ""),
    sanitizeSpreadsheetCell(r.keyword || ""),
    sanitizeSpreadsheetCell(r.business_category || ""),
    sanitizeSpreadsheetCell(r.industry || ""),
    sanitizeSpreadsheetCell(r.description || ""),
    sanitizeSpreadsheetCell(r.source_url || ""),
    r.discovered_at ? new Date(r.discovered_at).toISOString() : "",
  ]);

  if (format === "csv") {
    const csv = [headers.map((h) => escapeCsvCell(h)).join(","), ...dataRows.map((row: any[]) => row.map((v) => escapeCsvCell(v)).join(","))].join("\r\n");
    return new NextResponse("\uFEFF" + csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="other_resources_${stamp}.csv"`,
      },
    });
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...dataRows]);
  XLSX.utils.book_append_sheet(wb, ws, "All Other Resources");
  const xlsxBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new NextResponse(new Uint8Array(xlsxBuf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="other_resources_${stamp}.xlsx"`,
    },
  });
}

export async function POST(req: Request) {
  return handleExport(req, await req.json().catch(() => ({})));
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  return handleExport(req, {
    format: sp.get("format") || "xlsx",
    source_platform: sp.get("source_platform") || "ALL",
    has_email: sp.get("has_email") === "true",
    has_phone: sp.get("has_phone") === "true",
  });
}
