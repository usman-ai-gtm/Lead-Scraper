import { NextResponse } from "next/server";
import { getEnrichmentSql, verifyWorkspaceToolOrOwnerAccess } from "@/lib/enrichment-auth";
import {
  buildEnrichmentWhereSql,
  ENRICHMENT_FILTERS,
  normalizeEnrichmentFilterKey,
} from "@/lib/enrichment-filters";
import {
  buildEnrichmentXlsxUint8Array,
  buildImportErrorsXlsxUint8Array,
  ENRICHMENT_EXPORT_HEADERS,
  mapEnrichmentItemToRowArray,
} from "@/lib/enrichment-xlsx";
import { buildEnrichmentPdfUint8Array } from "@/lib/enrichment-pdf";
import { escapeCsvCell } from "@/lib/export-formatter";

export const dynamic = "force-dynamic";

function chunkUint8Stream(bytes: Uint8Array, chunkSize = 65536): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        controller.enqueue(bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize)));
      }
      controller.close();
    },
  });
}

export async function GET(req: Request) {
  const auth = await verifyWorkspaceToolOrOwnerAccess(req, "contact_enrichment", "business_contact_enrichment_studio");
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const url = new URL(req.url);
  const batchId = String(url.searchParams.get("batch_id") || "").trim();
  if (!batchId) {
    return NextResponse.json({ detail: "batch_id is required" }, { status: auth.status || 400 });
  }

  const sql = getEnrichmentSql()!;
  const bRows = await sql.query(
    "SELECT * FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [batchId, auth.ownerUser.id]
  );
  if (!bRows || bRows.length === 0) {
    return NextResponse.json({ detail: "Batch not found" }, { status: 404 });
  }
  const batch = bRows[0];

  const type = String(url.searchParams.get("type") || "results").toLowerCase();
  const format = String(url.searchParams.get("format") || "xlsx").toLowerCase();

  // 1. Download Import Error Report
  if (type === "import_errors") {
    const allErrors: any[] = [];
    let lastErrId = 0;
    while (true) {
      const chunk = await sql.query(
        `SELECT * FROM enrichment_import_errors
         WHERE batch_id = $1 AND owner_user_id = $2 AND id > $3
         ORDER BY id ASC LIMIT 2500`,
        [batchId, auth.ownerUser.id, lastErrId]
      );
      if (!chunk || chunk.length === 0) break;
      allErrors.push(...chunk);
      lastErrId = Number(chunk[chunk.length - 1].id);
      if (chunk.length < 2500) break;
    }

    if (format === "csv") {
      const csvHeaders = [
        "Worksheet / Source",
        "Row #",
        "Error Type",
        "Reason",
        "Raw URL",
        "Business Name",
        "Original Keyword",
      ];
      const lines = [
        csvHeaders.map(escapeCsvCell).join(","),
        ...allErrors.map((e) =>
          [
            e.source_sheet || "",
            e.source_row_number || 0,
            e.error_type || "",
            e.reason || "",
            e.raw_url || "",
            e.raw_business_name || "",
            e.original_keyword || "",
          ]
            .map(escapeCsvCell)
            .join(",")
        ),
      ];
      const csvBuf = Buffer.from("\uFEFF" + lines.join("\r\n"), "utf8");
      return new NextResponse(chunkUint8Stream(new Uint8Array(csvBuf)), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="enrichment_import_errors_${batchId}.csv"`,
        },
      });
    }

    const xlsxBytes = buildImportErrorsXlsxUint8Array(allErrors, batch.name);
    return new NextResponse(chunkUint8Stream(xlsxBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="enrichment_import_errors_${batchId}.xlsx"`,
      },
    });
  }

  // 2. Filtered Business Results Export (Supports Cursor JSON Stream OR Streaming XLSX / CSV)
  const filterKey = normalizeEnrichmentFilterKey(url.searchParams.get("filter"));
  const searchQuery = String(url.searchParams.get("search") || "").trim();
  const statusFilter = String(url.searchParams.get("job_status") || "ALL").trim().toUpperCase();
  const filterMeta = ENRICHMENT_FILTERS.find((f) => f.key === filterKey) || ENRICHMENT_FILTERS[0];

  // Cursor-based paginated JSON feed for ultra-large batches (30,003+ rows) without serverless timeout
  if (format === "json") {
    const cursorId = Math.max(0, Number(url.searchParams.get("cursor") || 0));
    const limit = Math.max(100, Math.min(2500, Number(url.searchParams.get("limit") || 2000)));
    const whereClause = buildEnrichmentWhereSql({
      batchId,
      filterKey,
      searchQuery,
      statusFilter,
      cursorId,
    });
    const limitIdx = whereClause.values.length + 1;
    const rows = await sql.query(
      `SELECT id, business_name, source_business_name, email, email_verification_status,
              phone, normalized_phone, website, contact_page_url, address, city,
              state_region, country, business_category, google_maps_url, original_keyword,
              email_source_url, phone_source_url, extraction_status, job_status,
              extracted_at, updated_at, has_phone, has_email, has_website,
              review_total_examined, review_negative_count, review_themes, review_problems,
              review_summary, review_confidence, review_status, review_evidence, review_source_url,
              opportunity_analysis, recommended_modules, personalized_subject, personalized_body,
              personalization_confidence, has_review_insights, has_personalized_email
       FROM enrichment_items
       WHERE ${whereClause.sql}
       ORDER BY id ASC
       LIMIT $${limitIdx}`,
      [...whereClause.values, limit]
    );
    const nextCursor = rows.length === limit ? Number(rows[rows.length - 1].id) : null;
    return NextResponse.json({
      batch_id: batchId,
      filter: filterKey,
      count: rows.length,
      next_cursor: nextCursor,
      rows,
    });
  }

  const safeSlug = filterMeta.filenameSlug;

  // PDF Export supports chunked parts for ultra-large batches without browser/serverless OOM
  if (format === "pdf") {
    const partSize = Math.max(50, Math.min(2000, Number(url.searchParams.get("part_size") || 1200)));
    const part = Math.max(1, Number(url.searchParams.get("part") || 1));
    const offset = (part - 1) * partSize;
    const whereClause = buildEnrichmentWhereSql({
      batchId,
      filterKey,
      searchQuery,
      statusFilter,
    });
    const cntRows = await sql.query(
      `SELECT COUNT(*)::int AS cnt FROM enrichment_items WHERE ${whereClause.sql}`,
      whereClause.values
    );
    const totalMatching = Number(cntRows[0]?.cnt || 0);
    const totalParts = Math.max(1, Math.ceil(totalMatching / partSize));
    const limitIdx = whereClause.values.length + 1;
    const offsetIdx = whereClause.values.length + 2;

    const pdfRows = await sql.query(
      `SELECT id, business_name, source_business_name, email, email_verification_status,
              phone, normalized_phone, website, contact_page_url, address, city,
              state_region, country, business_category, google_maps_url, original_keyword,
              review_summary, review_confidence, review_status, review_source_url,
              opportunity_analysis, personalized_subject, personalized_body
       FROM enrichment_items
       WHERE ${whereClause.sql}
       ORDER BY id ASC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...whereClause.values, partSize, offset]
    );

    const pdfBytes = buildEnrichmentPdfUint8Array(pdfRows, {
      batchId,
      batchName: batch.name,
      originalFilename: batch.original_filename,
      filterKey,
      partNumber: part,
      totalParts,
      totalMatching,
    });
    const partTag = totalParts > 1 ? `_part${part}of${totalParts}` : "";
    return new NextResponse(chunkUint8Stream(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="business_enrichment_${safeSlug}_${batchId}${partTag}.pdf"`,
      },
    });
  }

  // Direct Server Fetch in 2,500-row keyset pages
  const allMatching: any[] = [];
  let cursor = 0;
  while (true) {
    const whereClause = buildEnrichmentWhereSql({
      batchId,
      filterKey,
      searchQuery,
      statusFilter,
      cursorId: cursor,
    });
    const limitIdx = whereClause.values.length + 1;
    const chunk = await sql.query(
      `SELECT id, business_name, source_business_name, email, email_verification_status,
              phone, normalized_phone, website, contact_page_url, address, city,
              state_region, country, business_category, google_maps_url, original_keyword,
              email_source_url, phone_source_url, extraction_status, job_status,
              extracted_at, updated_at, has_phone, has_email, has_website,
              review_summary, review_confidence, review_status, review_source_url,
              opportunity_analysis, personalized_subject, personalized_body
       FROM enrichment_items
       WHERE ${whereClause.sql}
       ORDER BY id ASC
       LIMIT $${limitIdx}`,
      [...whereClause.values, 2500]
    );
    if (!chunk || chunk.length === 0) break;
    allMatching.push(...chunk);
    cursor = Number(chunk[chunk.length - 1].id);
    if (chunk.length < 2500) break;
  }

  if (format === "csv") {
    const lines = [
      ENRICHMENT_EXPORT_HEADERS.map(escapeCsvCell).join(","),
      ...allMatching.map((r) => mapEnrichmentItemToRowArray(r).map(escapeCsvCell).join(",")),
    ];
    const csvBuf = Buffer.from("\uFEFF" + lines.join("\r\n"), "utf8");
    return new NextResponse(chunkUint8Stream(new Uint8Array(csvBuf)), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="business_enrichment_${safeSlug}_${batchId}.csv"`,
      },
    });
  }

  const xlsxBytes = buildEnrichmentXlsxUint8Array(allMatching, {
    batchId,
    batchName: batch.name,
    originalFilename: batch.original_filename,
    filterKey,
  });

  return new NextResponse(chunkUint8Stream(xlsxBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="business_enrichment_${safeSlug}_${batchId}.xlsx"`,
    },
  });
}
