import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { verifyStrictLinkedInOwner, getLinkedInSql } from "@/lib/linkedin-auth";
import { normalizeLinkedInFilterKey, getLinkedInFilterWhereSql } from "@/lib/linkedin-filters";
import { buildTabularExportPayload, LINKEDIN_ENRICHMENT_EXPORT_COLUMNS } from "@/lib/linkedin-exports";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const auth = await verifyStrictLinkedInOwner(req, "linkedin_profile_enrichment");
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  }

  const sql = getLinkedInSql()!;
  const url = new URL(req.url);
  const batchId = String(url.searchParams.get("batch_id") || "").trim();
  const rawFormat = String(url.searchParams.get("format") || "xlsx").toLowerCase();
  const format: "xlsx" | "csv" | "json" | "pdf" =
    rawFormat === "csv" ? "csv" : rawFormat === "json" ? "json" : rawFormat === "pdf" ? "pdf" : "xlsx";
  const filterKey = normalizeLinkedInFilterKey(url.searchParams.get("filter"));
  const scope = String(url.searchParams.get("scope") || "filter").toLowerCase();
  const search = String(url.searchParams.get("search") || "").trim();
  const fieldsParam = String(url.searchParams.get("fields") || "").trim();
  const selectedFields = fieldsParam ? fieldsParam.split(",").map((s) => s.trim()).filter(Boolean) : null;

  if (!batchId) {
    return NextResponse.json({ detail: "batch_id query parameter is required." }, { status: 400 });
  }

  const batchRows = await sql.query(
    "SELECT id, name FROM linkedin_enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [batchId, auth.ownerUser.id]
  );
  if (!batchRows?.[0]) {
    return NextResponse.json({ detail: "LinkedIn Enrichment batch not found." }, { status: 404 });
  }

  let whereSql = getLinkedInFilterWhereSql(filterKey, "i");
  if (scope === "business_emails") {
    whereSql = `${whereSql} AND i.has_email = TRUE AND i.email_type = 'BUSINESS'`;
  } else if (scope === "verified_emails") {
    whereSql = `${whereSql} AND i.has_email = TRUE AND i.email_verification_status = 'Valid'`;
  } else if (scope === "failed") {
    whereSql = `${whereSql} AND (i.job_status = 'FAILED' OR i.enrichment_level = 'FAILED')`;
  }

  const params: any[] = [batchId];
  let searchSql = "";
  if (search) {
    params.push(`%${search}%`);
    searchSql = `AND (COALESCE(i.full_name,'') ILIKE $2 OR COALESCE(i.company_name,'') ILIKE $2 OR COALESCE(i.email,'') ILIKE $2 OR COALESCE(i.linkedin_url,'') ILIKE $2)`;
  }

  const rows = await sql.query(
    `SELECT i.* FROM linkedin_enrichment_items i
     WHERE i.batch_id = $1 AND ${whereSql} ${searchSql}
     ORDER BY i.id ASC`,
    params
  );

  const payload = buildTabularExportPayload({
    rows: rows || [],
    availableColumns: LINKEDIN_ENRICHMENT_EXPORT_COLUMNS,
    selectedFields,
    format,
    sheetName: "LinkedIn_Enriched_Profiles",
    pdfTitle: `LinkedIn Enrichment Batch — ${batchRows[0].name}`,
  });

  const slug = String(batchRows[0].name || "linkedin_enriched").replace(/[^a-z0-9]+/gi, "_").toLowerCase().slice(0, 36);
  return new Response(payload.body as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": payload.contentType,
      "Content-Disposition": `attachment; filename="${slug}_${filterKey}_${scope}.${format}"`,
    },
  });
}
