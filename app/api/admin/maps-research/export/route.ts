import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { getNeonSql } from "@/lib/neon-db";
import { verifyStrictMasterOwner } from "@/lib/maps-research-auth";
import { sanitizeSpreadsheetCell, escapeCsvCell } from "@/lib/export-formatter";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const url = new URL(req.url);
  const format = (url.searchParams.get("format") || "xlsx").toLowerCase();
  const scope = (url.searchParams.get("scope") || "session").toLowerCase(); // session | all
  const sessionId = url.searchParams.get("session_id");
  const keywordItemId = url.searchParams.get("keyword_item_id");

  const sql = getNeonSql()!;
  let urls: any[] = [];
  let items: any[] = [];
  let session: any = null;

  if (scope === "all") {
    urls = await sql.query(
      `SELECT u.* FROM maps_keyword_urls u
       JOIN maps_keyword_sessions s ON s.id = u.session_id
       WHERE s.owner_user_id = $1
       ORDER BY u.id DESC`,
      [auth.ownerUser.id]
    );
    items = await sql.query(
      `SELECT i.* FROM maps_keyword_items i
       JOIN maps_keyword_sessions s ON s.id = i.session_id
       WHERE s.owner_user_id = $1
       ORDER BY i.id ASC`,
      [auth.ownerUser.id]
    );
  } else {
    if (!sessionId) return NextResponse.json({ detail: "session_id required" }, { status: 400 });
    const sRows = await sql.query(
      "SELECT * FROM maps_keyword_sessions WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
      [sessionId, auth.ownerUser.id]
    );
    if (!sRows || sRows.length === 0) {
      return NextResponse.json({ detail: "Session not found" }, { status: 404 });
    }
    session = sRows[0];
    if (keywordItemId) {
      urls = await sql.query(
        "SELECT * FROM maps_keyword_urls WHERE session_id = $1 AND keyword_item_id = $2 ORDER BY id ASC",
        [sessionId, Number(keywordItemId)]
      );
      items = await sql.query(
        "SELECT * FROM maps_keyword_items WHERE session_id = $1 AND id = $2 ORDER BY sort_order ASC",
        [sessionId, Number(keywordItemId)]
      );
    } else {
      [urls, items] = await Promise.all([
        sql.query("SELECT * FROM maps_keyword_urls WHERE session_id = $1 ORDER BY id ASC", [sessionId]),
        sql.query("SELECT * FROM maps_keyword_items WHERE session_id = $1 ORDER BY sort_order ASC", [sessionId]),
      ]);
    }
  }

  if (format === "csv") {
    const header = [
      "Record ID",
      "Business Name",
      "Keyword",
      "Location",
      "Country",
      "Full Google Maps URL",
      "Original URL",
      "Collected Date",
      "Collected Time",
      "Status",
    ];
    const lines = [
      header.map(escapeCsvCell).join(","),
      ...urls.map((r: any) =>
        [
          r.id,
          sanitizeSpreadsheetCell(r.business_name || ""),
          sanitizeSpreadsheetCell(r.keyword),
          sanitizeSpreadsheetCell(r.location),
          sanitizeSpreadsheetCell(r.country),
          r.full_maps_url,
          r.original_url,
          r.collected_date,
          r.collected_time,
          r.status,
        ]
          .map(escapeCsvCell)
          .join(",")
      ),
    ];
    const csvBuf = Buffer.from("\uFEFF" + lines.join("\r\n"), "utf8");
    return new NextResponse(new Uint8Array(csvBuf), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="google_maps_full_urls_${sessionId || "all"}.csv"`,
      },
    });
  }

  // XLSX Workbook with 3 sheets
  const wb = XLSX.utils.book_new();

  // Sheet 1: All Google Maps URLs (clickable links!)
  const s1Header = [
    "Record ID",
    "Business Name",
    "Keyword",
    "Location",
    "Country",
    "Full Google Maps URL",
    "Original URL",
    "Collected Date",
    "Collected Time",
    "Status",
  ];
  const s1Rows = urls.map((r: any) => [
    r.id,
    sanitizeSpreadsheetCell(r.business_name || ""),
    sanitizeSpreadsheetCell(r.keyword),
    sanitizeSpreadsheetCell(r.location),
    sanitizeSpreadsheetCell(r.country),
    r.full_maps_url,
    r.original_url,
    r.collected_date,
    r.collected_time,
    r.status,
  ]);
  const ws1 = XLSX.utils.aoa_to_sheet([s1Header, ...s1Rows]);
  ws1["!cols"] = [
    { wch: 12 }, { wch: 30 }, { wch: 24 }, { wch: 18 }, { wch: 16 },
    { wch: 55 }, { wch: 55 }, { wch: 16 }, { wch: 14 }, { wch: 12 },
  ];
  ws1["!autofilter"] = { ref: `A1:J${Math.max(1, s1Rows.length + 1)}` };
  for (let i = 0; i < s1Rows.length; i++) {
    const rowNum = i + 2;
    for (const [colIdx, colLetter] of [[5, "F"], [6, "G"]] as const) {
      const val = String(s1Rows[i][colIdx] || "");
      if (val.startsWith("http")) {
        const ref = `${colLetter}${rowNum}`;
        if (ws1[ref]) ws1[ref].l = { Target: val, Tooltip: val };
      }
    }
  }
  XLSX.utils.book_append_sheet(wb, ws1, "All Google Maps URLs");

  // Sheet 2: Keyword Summary
  const s2Header = [
    "Keyword",
    "Location",
    "Country",
    "Target Results",
    "Actual Results",
    "URLs Saved",
    "Duplicate URLs Skipped",
    "Status",
  ];
  const s2Rows = items.map((it: any) => [
    sanitizeSpreadsheetCell(it.keyword),
    sanitizeSpreadsheetCell(it.location),
    sanitizeSpreadsheetCell(it.country),
    it.max_results,
    it.collected_count,
    it.collected_count,
    it.duplicates_skipped,
    it.status,
  ]);
  const ws2 = XLSX.utils.aoa_to_sheet([s2Header, ...s2Rows]);
  ws2["!cols"] = s2Header.map(() => ({ wch: 20 }));
  XLSX.utils.book_append_sheet(wb, ws2, "Keyword Summary");

  // Sheet 3: Research Session
  const s3Rows = [
    ["Field", "Value"],
    ["Session ID", session?.id || "ALL_SESSIONS"],
    ["Start time", session?.started_at || ""],
    ["End time", session?.ended_at || ""],
    ["Total keywords", session?.total_keywords ?? items.length],
    ["Completed keywords", session?.completed_keywords ?? items.filter((i: any) => i.status === "COMPLETED").length],
    [
      "Remaining keywords",
      (session?.total_keywords ?? items.length) -
        (session?.completed_keywords ?? items.filter((i: any) => i.status === "COMPLETED").length),
    ],
    ["Total URLs", urls.length],
    ["Errors", session?.errors_count ?? 0],
    ["Session status", session?.status || "EXPORTED"],
  ];
  const ws3 = XLSX.utils.aoa_to_sheet(s3Rows);
  ws3["!cols"] = [{ wch: 24 }, { wch: 45 }];
  XLSX.utils.book_append_sheet(wb, ws3, "Research Session");

  const xlsxBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  return new NextResponse(new Uint8Array(xlsxBuf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="google_maps_full_urls_${sessionId || "all"}.xlsx"`,
    },
  });
}
