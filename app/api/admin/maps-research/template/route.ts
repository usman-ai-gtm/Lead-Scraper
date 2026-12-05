import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { verifyStrictMasterOwner } from "@/lib/maps-research-auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const url = new URL(req.url);
  const format = (url.searchParams.get("format") || "csv").toLowerCase();

  const headers = ["keyword", "status", "collected_count"];
  const sampleRows = [
    ["Appointment setting agency in Philadelphia PA", "PENDING", 0],
    ["Appointment setting agency in Portland", "PENDING", 0],
    ["Appointment setting agency in London UK", "PENDING", 0],
    ["Appointment setting agency in Leeds UK", "PENDING", 0],
  ];

  if (format === "xlsx") {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
    ws["!cols"] = [{ wch: 48 }, { wch: 16 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, ws, "Keywords");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="google_maps_keyword_template.xlsx"',
      },
    });
  }

  const csvContent =
    "\uFEFF" +
    [headers, ...sampleRows]
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\r\n");

  return new NextResponse(csvContent, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="google_maps_keyword_template.csv"',
    },
  });
}
