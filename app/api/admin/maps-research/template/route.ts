import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { verifyStrictMasterOwner } from "@/lib/maps-research-auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const url = new URL(req.url);
  const format = (url.searchParams.get("format") || "csv").toLowerCase();

  const headers = ["keyword", "location", "country", "max_results", "status", "collected_count"];
  const sampleRows = [
    ["Dentists", "New York", "United States", 100, "PENDING", 0],
    ["Real Estate Agents", "Chicago", "United States", 200, "PENDING", 0],
    ["Restaurants", "Houston", "United States", 100, "PENDING", 0],
    ["Digital Marketing Agencies", "London", "United Kingdom", 150, "PENDING", 0],
  ];

  if (format === "xlsx") {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
    ws["!cols"] = [{ wch: 28 }, { wch: 20 }, { wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 16 }];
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
