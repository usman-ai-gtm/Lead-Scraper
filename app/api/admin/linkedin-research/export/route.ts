import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { verifyStrictLinkedInOwner, getLinkedInSql } from "@/lib/linkedin-auth";
import { buildTabularExportPayload, LINKEDIN_URL_EXPORT_COLUMNS } from "@/lib/linkedin-exports";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const auth = await verifyStrictLinkedInOwner(req, "linkedin_research_studio");
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  }

  const sql = getLinkedInSql()!;
  const url = new URL(req.url);
  const sessionId = String(url.searchParams.get("session_id") || "").trim();
  const rawFormat = String(url.searchParams.get("format") || "xlsx").toLowerCase();
  const format: "xlsx" | "csv" | "json" | "pdf" =
    rawFormat === "csv" ? "csv" : rawFormat === "json" ? "json" : rawFormat === "pdf" ? "pdf" : "xlsx";
  const fieldsParam = String(url.searchParams.get("fields") || "").trim();
  const selectedFields = fieldsParam ? fieldsParam.split(",").map((s) => s.trim()).filter(Boolean) : null;

  if (!sessionId) {
    return NextResponse.json({ detail: "session_id query parameter is required." }, { status: 400 });
  }

  const sessRows = await sql.query(
    "SELECT id, name FROM linkedin_research_sessions WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [sessionId, auth.ownerUser.id]
  );
  if (!sessRows?.[0]) {
    return NextResponse.json({ detail: "LinkedIn Research session not found." }, { status: 404 });
  }

  const rows = await sql.query(
    `SELECT id, canonical_url, raw_url, normalized_profile_key, keyword, search_query,
            search_provider, parsed_name, parsed_headline, parsed_company, parsed_location,
            import_source, status, created_at
     FROM linkedin_profile_urls
     WHERE session_id = $1 AND owner_user_id = $2
     ORDER BY id ASC`,
    [sessionId, auth.ownerUser.id]
  );

  const payload = buildTabularExportPayload({
    rows: rows || [],
    availableColumns: LINKEDIN_URL_EXPORT_COLUMNS,
    selectedFields,
    format,
    sheetName: "LinkedIn_Profile_URLs",
    pdfTitle: `LinkedIn Research Studio — ${sessRows[0].name}`,
  });

  const slug = String(sessRows[0].name || "linkedin_research").replace(/[^a-z0-9]+/gi, "_").toLowerCase().slice(0, 40);
  const ext = format;
  return new Response(payload.body as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": payload.contentType,
      "Content-Disposition": `attachment; filename="${slug}_profile_urls.${ext}"`,
    },
  });
}
