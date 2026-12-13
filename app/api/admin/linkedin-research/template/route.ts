import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import * as XLSX from "xlsx";
import { verifyStrictLinkedInOwner } from "@/lib/linkedin-auth";
import { escapeCsvCell } from "@/lib/export-formatter";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

const SAMPLE_KEYWORDS = [
  ["Dentist New York", "15"],
  ["Marketing Agency Owner London", "15"],
  ["SaaS Founder California", "15"],
  ["Real Estate Broker Dubai", "15"],
  ["Digital Marketing Director Toronto", "15"],
  ["Restaurant Owner Chicago", "15"],
];

export async function GET(req: Request) {
  noStore();
  const auth = await verifyStrictLinkedInOwner(req, "linkedin_research_studio");
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  }

  const url = new URL(req.url);
  const format = String(url.searchParams.get("format") || "xlsx").toLowerCase();
  const headers = ["Keyword", "Max_Results"];

  if (format === "csv") {
    const csv = [headers, ...SAMPLE_KEYWORDS]
      .map((row) => row.map(escapeCsvCell).join(","))
      .join("\n");
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="linkedin_keyword_template.csv"',
      },
    });
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...SAMPLE_KEYWORDS]);
  ws["!cols"] = [{ wch: 42 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, ws, "Keywords");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="linkedin_keyword_template.xlsx"',
    },
  });
}
