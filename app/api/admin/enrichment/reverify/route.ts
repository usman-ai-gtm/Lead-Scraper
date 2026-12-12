import { NextResponse } from "next/server";
import {
  getEnrichmentSql,
  verifyWorkspaceToolOrOwnerAccess,
  recomputeEnrichmentBatchStats,
} from "@/lib/enrichment-auth";
import {
  cleanDomain,
  normalizeBusinessPhoneHonest,
  parseStructuredAddress,
  researchOfficialWebsite,
} from "@/lib/enrichment-website-researcher";
import {
  generatePersonalizedColdEmail,
} from "@/lib/enrichment-intelligence";

export const dynamic = "force-dynamic";

/**
 * Re-researches or verifies Official Websites + DNS MX checks for specific items
 * that already have a known website URL (capped at 5 items per serverless call).
 */
export async function POST(req: Request) {
  const auth = await verifyWorkspaceToolOrOwnerAccess(req, "contact_enrichment", "business_contact_enrichment_studio");
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const batchId = String(body.batch_id || "").trim();
  if (!batchId) return NextResponse.json({ detail: "batch_id is required" }, { status: 400 });

  const sql = getEnrichmentSql()!;
  const ownerId = auth.ownerUser.id;
  const bRows = await sql.query(
    "SELECT * FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [batchId, ownerId]
  );
  if (!bRows || bRows.length === 0) {
    return NextResponse.json({ detail: "Batch not found" }, { status: 404 });
  }

  const action = String(body.action || "").trim();

  // Save edited personalized email draft for one record
  if (action === "save_email_draft") {
    const itemId = Number(body.item_id || 0);
    if (!itemId) return NextResponse.json({ detail: "item_id required" }, { status: 400 });
    const subject = String(body.personalized_subject || "").trim().slice(0, 300);
    const emailBody = String(body.personalized_body || "").trim().slice(0, 4000);
    const upd = await sql.query(
      `UPDATE enrichment_items
       SET personalized_subject = NULLIF($1, ''),
           personalized_body = NULLIF($2, ''),
           has_personalized_email = (NULLIF($1, '') IS NOT NULL AND NULLIF($2, '') IS NOT NULL),
           personalization_confidence = CASE WHEN NULLIF($1, '') IS NOT NULL AND NULLIF($2, '') IS NOT NULL THEN 'High' ELSE personalization_confidence END,
           updated_at = NOW()
       WHERE id = $3 AND batch_id = $4 AND owner_user_id = $5
       RETURNING *`,
      [subject, emailBody, itemId, batchId, ownerId]
    );
    return NextResponse.json({ updated: true, item: upd[0] || null });
  }

  // Generate personalized cold emails in bulk for already-enriched items missing email copy (up to 150/call)
  if (action === "generate_emails") {
    const specificItemId = body.item_id ? Number(body.item_id) : null;
    const rowsToGen = specificItemId
      ? await sql.query(
          "SELECT * FROM enrichment_items WHERE id = $1 AND batch_id = $2 AND owner_user_id = $3 LIMIT 1",
          [specificItemId, batchId, ownerId]
        )
      : await sql.query(
          `SELECT * FROM enrichment_items
           WHERE batch_id = $1 AND owner_user_id = $2
             AND (job_status = 'COMPLETED' OR business_name IS NOT NULL OR has_email = TRUE)
             AND (has_personalized_email = FALSE OR personalized_subject IS NULL)
           ORDER BY id ASC LIMIT 150`,
          [batchId, ownerId]
        );

    const updated: any[] = [];
    for (const row of rowsToGen) {
      const emailGen = generatePersonalizedColdEmail(row);
      const upd = await sql.query(
        `UPDATE enrichment_items
         SET personalized_subject = $1,
             personalized_body = $2,
             personalization_confidence = $3,
             has_personalized_email = TRUE,
             updated_at = NOW()
         WHERE id = $4 AND batch_id = $5
         RETURNING *`,
        [
          emailGen.personalized_subject,
          emailGen.personalized_body,
          emailGen.personalization_confidence,
          row.id,
          batchId,
        ]
      );
      if (upd[0]) updated.push(upd[0]);
    }
    const stats = await recomputeEnrichmentBatchStats(sql, batchId);
    return NextResponse.json({
      generated_count: updated.length,
      updated_items: updated,
      batch: stats.batch,
      filter_counts: stats.filterCounts,
    });
  }

  const specificItemId = body.item_id ? Number(body.item_id) : null;
  const limit = Math.max(1, Math.min(5, Number(body.limit || 5)));

  const items = specificItemId
    ? await sql.query(
        "SELECT * FROM enrichment_items WHERE id = $1 AND batch_id = $2 AND owner_user_id = $3 LIMIT 1",
        [specificItemId, batchId, ownerId]
      )
    : await sql.query(
        `SELECT * FROM enrichment_items
         WHERE batch_id = $1 AND owner_user_id = $2 AND has_website = TRUE AND website_stage_status = 'PENDING'
         ORDER BY id ASC LIMIT $3`,
        [batchId, ownerId, limit]
      );

  const updatedItems: any[] = [];

  for (const item of items) {
    if (!item.website) continue;
    const research = await researchOfficialWebsite(item.website, {
      countryHint: item.country || "",
      maxSubpages: 4,
      timeoutMs: 6500,
      resolveMx: true,
    });

    const primaryEmail = research.emails[0] || null;
    const bestSitePhone = research.phones[0] || null;

    let finalPhone = item.phone || "";
    let finalNormPhone = item.normalized_phone || "";
    let finalPhoneStatus = item.phone_status || "Missing";
    let finalPhoneSource = item.phone_source_url || "";

    if (!finalPhone && bestSitePhone) {
      finalPhone = bestSitePhone.raw;
      finalNormPhone = bestSitePhone.normalized;
      finalPhoneStatus = bestSitePhone.status;
      finalPhoneSource = bestSitePhone.sourceUrl;
    } else if (finalPhone && !finalNormPhone) {
      const reNorm = normalizeBusinessPhoneHonest(finalPhone, item.country || "", finalPhoneSource);
      if (reNorm.normalized) {
        finalNormPhone = reNorm.normalized;
        finalPhoneStatus = reNorm.status;
      }
    }

    const parsedWebAddr = !item.address && research.address ? parseStructuredAddress(research.address) : null;
    const finalBusinessName = item.business_name || research.businessName || item.source_business_name || null;

    const extStatus = research.blocked
      ? "Blocked / Verification Required"
      : primaryEmail
      ? "Enriched"
      : "Maps + Website (No Email)";

    const jobStatus = item.maps_stage_status === "DONE" || specificItemId ? "COMPLETED" : item.job_status;

    const emailDraft = generatePersonalizedColdEmail({
      ...item,
      business_name: finalBusinessName,
      city: parsedWebAddr?.city || item.city,
      country: parsedWebAddr?.country || item.country,
      website_domain: cleanDomain(item.website) || item.website_domain,
    });

    const rowRes = await sql.query(
      `UPDATE enrichment_items
       SET website_stage_status = $1,
           website_domain = COALESCE(website_domain, $2),
           business_name = COALESCE($3, business_name),
           phone = NULLIF($4, ''),
           normalized_phone = NULLIF($5, ''),
           phone_status = $6,
           phone_source_url = NULLIF($7, ''),
           address = COALESCE(address, NULLIF($8, '')),
           city = COALESCE(city, NULLIF($9, '')),
           state_region = COALESCE(state_region, NULLIF($10, '')),
           country = COALESCE(country, NULLIF($11, '')),
           email = COALESCE(NULLIF($12, ''), email),
           additional_emails = CASE WHEN jsonb_array_length($13::jsonb) > 0 THEN $13::jsonb ELSE additional_emails END,
           email_verification_status = CASE WHEN NULLIF($12, '') IS NOT NULL THEN $14 ELSE email_verification_status END,
           email_syntax_valid = CASE WHEN NULLIF($12, '') IS NOT NULL THEN $15 ELSE email_syntax_valid END,
           email_domain = COALESCE(NULLIF($16, ''), email_domain),
           email_mx_checked = CASE WHEN NULLIF($12, '') IS NOT NULL THEN $17 ELSE email_mx_checked END,
           email_mx_valid = CASE WHEN NULLIF($12, '') IS NOT NULL THEN $18 ELSE email_mx_valid END,
           email_source_url = COALESCE(NULLIF($19, ''), email_source_url),
           contact_page_url = COALESCE(NULLIF($20, ''), contact_page_url),
           has_phone = (NULLIF($4, '') IS NOT NULL),
           has_email = (COALESCE(NULLIF($12, ''), email) IS NOT NULL),
           extraction_status = $21,
           last_error = $22,
           job_status = $23,
           personalized_subject = COALESCE(personalized_subject, $26),
           personalized_body = COALESCE(personalized_body, $27),
           personalization_confidence = CASE WHEN personalized_subject IS NULL THEN $28 ELSE personalization_confidence END,
           has_personalized_email = TRUE,
           extracted_at = NOW(),
           updated_at = NOW()
       WHERE id = $24 AND batch_id = $25
       RETURNING *`,
      [
        research.stageStatus,
        cleanDomain(item.website) || null,
        finalBusinessName,
        finalPhone,
        finalNormPhone,
        finalPhoneStatus,
        finalPhoneSource,
        parsedWebAddr?.address || "",
        parsedWebAddr?.city || "",
        parsedWebAddr?.state_region || "",
        parsedWebAddr?.country || "",
        primaryEmail?.email || "",
        JSON.stringify(research.emails.slice(1)),
        primaryEmail?.status || item.email_verification_status || "Missing",
        Boolean(primaryEmail?.syntaxValid),
        primaryEmail?.domain || "",
        Boolean(primaryEmail?.mxChecked),
        Boolean(primaryEmail?.mxValid),
        primaryEmail?.sourceUrl || "",
        research.contactPageUrl || "",
        extStatus,
        research.note || null,
        jobStatus,
        item.id,
        batchId,
        emailDraft.personalized_subject,
        emailDraft.personalized_body,
        emailDraft.personalization_confidence,
      ]
    );
    if (rowRes[0]) updatedItems.push(rowRes[0]);
  }

  const stats = await recomputeEnrichmentBatchStats(sql, batchId);
  return NextResponse.json({
    processed_count: updatedItems.length,
    updated_items: updatedItems,
    batch: stats.batch,
    filter_counts: stats.filterCounts,
  });
}
