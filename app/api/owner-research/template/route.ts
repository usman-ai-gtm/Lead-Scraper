import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { checkPrivateFeatureAccess } from "@/lib/private-features";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const access = await checkPrivateFeatureAccess(user, "owner_live_research_studio");
  if (!access.allowed) return NextResponse.json({ detail: "Forbidden" }, { status: 403 });

  const wb = XLSX.utils.book_new();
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
  ];
  const sample = [
    "",
    "Example Dental Clinic",
    "Dental Clinic",
    "+1-555-0100",
    "info@exampledental.com",
    "https://exampledental.com",
    "exampledental.com",
    "123 Main St",
    "New York",
    "United States",
    "https://maps.google.com/?q=Example+Dental",
    "https://exampledental.com",
    "Manual Entry",
    "Publicly Listed",
  ];
  const ws = XLSX.utils.aoa_to_sheet([headers, sample]);
  ws["!cols"] = headers.map(() => ({ wch: 24 }));
  XLSX.utils.book_append_sheet(wb, ws, "Business Results");

  const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="owner_live_research_template.xlsx"',
    },
  });
}
