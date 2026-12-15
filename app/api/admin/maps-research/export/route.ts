import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { getNeonSql } from "@/lib/neon-db";
import { verifyStrictMasterOwner } from "@/lib/maps-research-auth";
import { sanitizeSpreadsheetCell, escapeCsvCell } from "@/lib/export-formatter";
import { buildStandardPdfBuffer } from "@/lib/pdf-table-export";

export const dynamic = "force-dynamic";

function makeSafeSheetName(rawKeyword: string, usedNames: Set<string>): string {
  // Excel sheet tab constraints: max 31 chars, cannot contain \ / ? * [ ] :
  let base = String(rawKeyword || "Keyword")
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!base) base = "Keyword";
  let candidate =
    base.length <= 31 ? base : `${base.slice(0, 14).trim()}…${base.slice(-15).trim()}`.slice(0, 31);
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = ` (${counter++})`;
    candidate = candidate.slice(0, 31 - suffix.length) + suffix;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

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
       ORDER BY u.keyword_item_id ASC, u.id ASC`,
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
        sql.query("SELECT * FROM maps_keyword_urls WHERE session_id = $1 ORDER BY keyword_item_id ASC, id ASC", [sessionId]),
        sql.query("SELECT * FROM maps_keyword_items WHERE session_id = $1 ORDER BY sort_order ASC", [sessionId]),
      ]);
    }
  }

  if (format === "pdf") {
    const pdfRows = urls.map((r: any, idx: number) => ({
      num: String(idx + 1),
      keyword: r.keyword || "-",
      full_maps_url: r.full_maps_url || "-",
      collected_at: [r.collected_date, r.collected_time].filter(Boolean).join(" ") || "-",
      status: r.status || "COLLECTED",
    }));
    const pdfBuf = buildStandardPdfBuffer({
      title: `Google Maps Research Studio — ${session?.name || "All Sessions"}`,
      subtitle: `${items.length} Keyword(s) · ${urls.length} Full Maps URL(s)`,
      filenamePrefix: "google_maps_urls",
      orientation: "landscape",
      columns: [
        { header: "#", key: "num", width: 12 },
        { header: "Keyword", key: "keyword", width: 60 },
        { header: "Full Google Maps URL", key: "full_maps_url", width: 130 },
        { header: "Collected At", key: "collected_at", width: 38 },
        { header: "Status", key: "status", width: 22 },
      ],
      rows: pdfRows,
    });
    return new NextResponse(new Uint8Array(pdfBuf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="google_maps_urls_${sessionId || "all"}.pdf"`,
      },
    });
  }

  if (format === "csv") {
    const header = [
      "Record ID",
      "Keyword",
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
          sanitizeSpreadsheetCell(r.keyword),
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
        "Content-Disposition": `attachment; filename="google_maps_urls_${sessionId || "all"}.csv"`,
      },
    });
  }

  // XLSX Workbook: Summary sheet + ONE WORKSHEET PER KEYWORD in exact order!
  const wb = XLSX.utils.book_new();
  const usedSheetNames = new Set<string>(["summary"]);

  // Group URLs by keyword_item_id (plus cross-keyword associations via extra_keywords if any)
  const urlsByKwId = new Map<number, any[]>();
  for (const u of urls) {
    const kId = Number(u.keyword_item_id);
    if (!urlsByKwId.has(kId)) urlsByKwId.set(kId, []);
    urlsByKwId.get(kId)!.push(u);
  }

  // Precompute tab names so Summary sheet links directly to each keyword tab name
  const itemSheetNames = new Map<number, string>();
  for (const it of items) {
    itemSheetNames.set(Number(it.id), makeSafeSheetName(it.keyword, usedSheetNames));
  }

  // Sheet 1: Summary
  const summaryMetaRows = [
    ["Session ID", session?.id || "ALL_SESSIONS"],
    ["Session Name", sanitizeSpreadsheetCell(session?.name || "All Historical Sessions")],
    ["Session Status", session?.status || "EXPORTED"],
    ["Session Date", session?.created_at ? new Date(session.created_at).toISOString() : new Date().toISOString()],
    ["Total Keywords", items.length],
    ["Total URLs Collected", urls.length],
    [],
    ["Original Keyword", "Worksheet Tab Name", "Collected URL Count", "Duplicates Skipped", "Status"],
    ...items.map((it: any) => [
      sanitizeSpreadsheetCell(it.keyword),
      itemSheetNames.get(Number(it.id)) || "",
      (urlsByKwId.get(Number(it.id)) || []).length,
      it.duplicates_skipped ?? 0,
      it.status,
    ]),
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryMetaRows);
  wsSummary["!cols"] = [{ wch: 48 }, { wch: 32 }, { wch: 20 }, { wch: 20 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, "Summary");

  // Sheet 2..N: One Worksheet per Keyword in exact preserved order!
  for (const it of items) {
    const sheetName = itemSheetNames.get(Number(it.id))!;
    const kwUrls = urlsByKwId.get(Number(it.id)) || [];
    const headerInfo = [
      ["Original Keyword", sanitizeSpreadsheetCell(it.keyword), "Status", it.status, "URLs Saved", kwUrls.length],
      [],
      ["#", "Full Google Maps URL", "Original URL", "Collected Date", "Collected Time", "Status"],
    ];
    const dataRows = kwUrls.map((r: any, idx: number) => [
      idx + 1,
      r.full_maps_url,
      r.original_url,
      r.collected_date,
      r.collected_time,
      r.status,
    ]);
    const ws = XLSX.utils.aoa_to_sheet([...headerInfo, ...dataRows]);
    ws["!cols"] = [{ wch: 8 }, { wch: 68 }, { wch: 68 }, { wch: 16 }, { wch: 14 }, { wch: 12 }];

    // Clickable Excel hyperlinks on column B (Full Google Maps URL) & C (Original URL)
    for (let i = 0; i < dataRows.length; i++) {
      const excelRow = i + 4; // rows 1..3 are info + blank + header
      for (const [colIdx, colLetter] of [[1, "B"], [2, "C"]] as const) {
        const val = String(dataRows[i][colIdx] || "");
        if (val.startsWith("http")) {
          const ref = `${colLetter}${excelRow}`;
          if (ws[ref]) ws[ref].l = { Target: val, Tooltip: val };
        }
      }
    }

    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  }

  const xlsxBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  return new NextResponse(new Uint8Array(xlsxBuf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="google_maps_per_keyword_urls_${sessionId || "all"}.xlsx"`,
    },
  });
}
