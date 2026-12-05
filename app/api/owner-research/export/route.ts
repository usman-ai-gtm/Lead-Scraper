import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { checkPrivateFeatureAccess } from "@/lib/private-features";
import { sanitizeSpreadsheetCell } from "@/lib/export-formatter";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const access = await checkPrivateFeatureAccess(user, "owner_live_research_studio");
  if (!access.allowed) return NextResponse.json({ detail: "Forbidden" }, { status: 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const url = new URL(req.url);
  const sessionId = url.searchParams.get("session_id");
  if (!sessionId) return NextResponse.json({ detail: "session_id required" }, { status: 400 });

  const sql = getNeonSql()!;
  const sessions = await sql.query("SELECT * FROM live_research_sessions WHERE id = $1 LIMIT 1", [sessionId]);
  if (!sessions || sessions.length === 0) {
    return NextResponse.json({ detail: "Session not found" }, { status: 404 });
  }
  const session = sessions[0];
  const results = await sql.query("SELECT * FROM live_research_results WHERE session_id = $1 ORDER BY id ASC", [sessionId]);

  const wb = XLSX.utils.book_new();

  // Sheet 1: Research Summary
  const summaryRows = [
    ["Field", "Value"],
    ["Session ID", session.id],
    ["Keyword", sanitizeSpreadsheetCell(session.keyword)],
    ["Countries", sanitizeSpreadsheetCell(JSON.stringify(session.countries || []))],
    ["Cities", sanitizeSpreadsheetCell(JSON.stringify(session.cities || []))],
    ["Requested Quantity", session.requested_quantity],
    ["Actual Results", results.length],
    ["Status", session.status],
    ["Started At", session.started_at],
    ["Completed At", session.completed_at || ""],
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary["!cols"] = [{ wch: 24 }, { wch: 60 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, "Research Summary");

  // Sheet 2: Business Results (with record_uid for safe re-import)
  const headers = [
    "record_uid",
    "business_name",
    "category",
    "phone",
    "email",
    "website",
    "domain",
    "address",
    "city",
    "country",
    "maps_url",
    "source_url",
    "source_provider",
    "verification_status",
    "researched_at",
  ];
  const dataRows = results.map((r: any) => [
    r.record_uid,
    sanitizeSpreadsheetCell(r.business_name),
    sanitizeSpreadsheetCell(r.category || ""),
    sanitizeSpreadsheetCell(r.phone || ""),
    sanitizeSpreadsheetCell(r.email || ""),
    r.website || "",
    sanitizeSpreadsheetCell(r.domain || ""),
    sanitizeSpreadsheetCell(r.address || ""),
    sanitizeSpreadsheetCell(r.city || ""),
    sanitizeSpreadsheetCell(r.country || ""),
    r.maps_url || "",
    r.source_url || "",
    sanitizeSpreadsheetCell(r.source_provider || ""),
    sanitizeSpreadsheetCell(r.verification_status || "Unknown"),
    r.researched_at || "",
  ]);

  const wsResults = XLSX.utils.aoa_to_sheet([headers, ...dataRows]);
  wsResults["!cols"] = headers.map((h) => ({ wch: h.includes("url") || h === "address" ? 36 : 22 }));
  wsResults["!autofilter"] = { ref: `A1:O${Math.max(1, dataRows.length + 1)}` };
  // Make URLs clickable inside Excel
  for (let i = 0; i < dataRows.length; i++) {
    const rowNum = i + 2;
    for (const [colIdx, colLetter] of [
      [5, "F"],
      [10, "K"],
      [11, "L"],
    ] as const) {
      const val = String(dataRows[i][colIdx] || "");
      if (val.startsWith("http")) {
        const cellRef = `${colLetter}${rowNum}`;
        if (wsResults[cellRef]) {
          wsResults[cellRef].l = { Target: val, Tooltip: val };
        }
      }
    }
  }
  XLSX.utils.book_append_sheet(wb, wsResults, "Business Results");

  // Sheet 3: Source Links
  const sourceRows = [
    ["record_uid", "business_name", "source_provider", "source_url", "maps_url"],
    ...results.map((r: any) => [
      r.record_uid,
      sanitizeSpreadsheetCell(r.business_name),
      sanitizeSpreadsheetCell(r.source_provider || ""),
      r.source_url || "",
      r.maps_url || "",
    ]),
  ];
  const wsSources = XLSX.utils.aoa_to_sheet(sourceRows);
  wsSources["!cols"] = [{ wch: 20 }, { wch: 30 }, { wch: 24 }, { wch: 45 }, { wch: 45 }];
  XLSX.utils.book_append_sheet(wb, wsSources, "Source Links");

  // Sheet 4: Search Configuration
  const configRows = [
    ["Parameter", "Value"],
    ["Sources", JSON.stringify(session.sources || [])],
    ["Countries", JSON.stringify(session.countries || [])],
    ["Cities", JSON.stringify(session.cities || [])],
    ["Requested Quantity", session.requested_quantity],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(configRows), "Search Configuration");

  // Sheet 5: Verification Details
  const verifRows = [
    ["record_uid", "business_name", "verification_status", "verification_checks", "is_user_edited"],
    ...results.map((r: any) => [
      r.record_uid,
      sanitizeSpreadsheetCell(r.business_name),
      r.verification_status || "Unknown",
      JSON.stringify(r.verification_checks || []),
      r.is_user_edited ? "Yes" : "No",
    ]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(verifRows), "Verification Details");

  // Sheet 6: Search Errors
  const errList: string[] = Array.isArray(session.errors_json) ? session.errors_json : [];
  const errRows = [["Error / Skipped Record"], ...(errList.length > 0 ? errList.map((e) => [e]) : [["None"]])];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(errRows), "Search Errors");

  const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  const filename = `research_${session.keyword.replace(/[^a-z0-9]+/gi, "_")}_${session.id}.xlsx`;

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
