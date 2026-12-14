import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { randomUUID } from "node:crypto";
import { verifyStrictOwnerModule, getOwnerModuleSql } from "@/lib/owner-only-auth";
import {
  syncOwnerContactsFromSources,
  ingestOwnerContactsBatch,
} from "@/lib/whatsapp-contacts-sync";
import { buildOwnerContactsFilterSql } from "@/lib/whatsapp-contacts-queries";
import { normalizePhoneNumberStrict } from "@/lib/whatsapp-verify-phone";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

export async function GET(req: Request) {
  noStore();
  const auth = await verifyStrictOwnerModule(req, "whatsapp_contacts_management");
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getOwnerModuleSql()!;
  const ownerId = auth.ownerUser.id;
  const workspaceId = auth.workspaceId || 5;
  const url = new URL(req.url);
  const sp = url.searchParams;

  // Lightweight automatic incremental synchronization on studio open when requested
  let autoSyncResult: any = null;
  if (sp.get("auto_sync") === "1") {
    autoSyncResult = await syncOwnerContactsFromSources(sql, {
      ownerUserId: ownerId,
      workspaceId,
      mode: "INCREMENTAL",
      chunkLimit: 250,
    }).catch(() => null);
  }

  const page = Math.max(1, Number(sp.get("page") || 1));
  const limit = Math.max(10, Math.min(100, Number(sp.get("limit") || 50)));
  const offset = (page - 1) * limit;

  const { whereSql, values, nextIdx } = buildOwnerContactsFilterSql(ownerId, {
    search: sp.get("search"),
    country: sp.get("country"),
    category: sp.get("category"),
    source: sp.get("source"),
    quick: sp.get("quick"),
  });

  const [
    statsRows,
    relStatsRows,
    sourceWatermarkRows,
    pendingSourceEstimateRows,
    countRes,
    contactRows,
    countryFacets,
    categoryFacets,
    sourceFacets,
    syncLogs,
  ] = await Promise.all([
    sql.query(
      `SELECT
         COUNT(*)::int AS total_unique_contacts,
         COUNT(*) FILTER (WHERE primary_source IN ('GOOGLE_MAPS_RESEARCH','GOOGLE_MAPS_LEADS') OR source_flags ? 'GOOGLE_MAPS_RESEARCH' OR source_flags ? 'GOOGLE_MAPS_LEADS')::int AS total_google_maps_contacts,
         COUNT(*) FILTER (WHERE primary_source = 'LINKEDIN' OR source_flags ? 'LINKEDIN')::int AS total_linkedin_contacts,
         COUNT(*) FILTER (WHERE primary_source = 'MANUAL' OR source_flags ? 'MANUAL')::int AS total_manual_contacts,
         COUNT(*) FILTER (WHERE has_email = TRUE)::int AS contacts_with_email,
         COUNT(*) FILTER (WHERE has_website = TRUE)::int AS contacts_with_website,
         COUNT(*) FILTER (WHERE is_valid_phone = FALSE)::int AS invalid_numbers,
         COUNT(*) FILTER (WHERE business_count > 1)::int AS shared_phone_contacts
       FROM owner_contacts
       WHERE owner_user_id = $1`,
      [ownerId]
    ),
    sql.query(
      `SELECT
         COUNT(*)::int AS total_business_associations,
         GREATEST(0, COUNT(*)::int - (SELECT COUNT(*)::int FROM owner_contacts WHERE owner_user_id = $1))::int AS duplicate_associations
       FROM owner_contact_business_relations
       WHERE owner_user_id = $1`,
      [ownerId]
    ),
    sql.query(
      `SELECT * FROM owner_contact_sources WHERE owner_user_id = $1 ORDER BY id ASC`,
      [ownerId]
    ),
    sql.query(
      `SELECT
         (SELECT COUNT(*)::int FROM enrichment_items e
          WHERE e.owner_user_id = $1
            AND (NULLIF(TRIM(COALESCE(e.normalized_phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(e.phone,'')),'') IS NOT NULL)
            AND e.id > COALESCE((SELECT last_synced_record_id FROM owner_contact_sources WHERE owner_user_id = $1 AND source_key = 'enrichment_items'), 0))::int AS pending_enrichment_phones,
         (SELECT COUNT(*)::int FROM leads l
          WHERE l.workspace_id = $2
            AND (NULLIF(TRIM(COALESCE(l.normalized_phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(l.phone,'')),'') IS NOT NULL)
            AND l.id > COALESCE((SELECT last_synced_record_id FROM owner_contact_sources WHERE owner_user_id = $1 AND source_key = 'leads'), 0))::int AS pending_leads_phones`,
      [ownerId, workspaceId]
    ),
    sql.query(`SELECT COUNT(*)::int AS cnt FROM owner_contacts WHERE ${whereSql}`, values),
    sql.query(
      `SELECT * FROM owner_contacts WHERE ${whereSql} ORDER BY gtm_number ASC LIMIT $${nextIdx} OFFSET $${nextIdx + 1}`,
      [...values, limit, offset]
    ),
    sql.query(
      `SELECT DISTINCT COALESCE(NULLIF(country_name,''), country_iso) AS val
       FROM owner_contacts WHERE owner_user_id = $1 AND COALESCE(NULLIF(country_name,''), country_iso) IS NOT NULL
       ORDER BY val ASC LIMIT 80`,
      [ownerId]
    ),
    sql.query(
      `SELECT DISTINCT category AS val
       FROM owner_contacts WHERE owner_user_id = $1 AND category IS NOT NULL AND category != ''
       ORDER BY val ASC LIMIT 80`,
      [ownerId]
    ),
    sql.query(
      `SELECT DISTINCT primary_source AS val FROM owner_contacts WHERE owner_user_id = $1 ORDER BY val ASC`,
      [ownerId]
    ),
    sql.query(
      `SELECT * FROM owner_contact_sync_logs WHERE owner_user_id = $1 ORDER BY id DESC LIMIT 30`,
      [ownerId]
    ),
  ]);

  const st = statsRows?.[0] || {};
  const rl = relStatsRows?.[0] || {};
  const pendingEst = pendingSourceEstimateRows?.[0] || {};
  const lastSyncDates = (sourceWatermarkRows || [])
    .map((r: any) => (r.last_sync_at ? new Date(r.last_sync_at).getTime() : 0))
    .filter((n: number) => n > 0);
  const lastSyncTime = lastSyncDates.length > 0 ? new Date(Math.max(...lastSyncDates)).toISOString() : null;

  return NextResponse.json({
    stats: {
      total_unique_contacts: Number(st.total_unique_contacts || 0),
      total_google_maps_contacts: Number(st.total_google_maps_contacts || 0),
      total_linkedin_contacts: Number(st.total_linkedin_contacts || 0),
      total_manual_contacts: Number(st.total_manual_contacts || 0),
      contacts_with_email: Number(st.contacts_with_email || 0),
      contacts_with_website: Number(st.contacts_with_website || 0),
      duplicate_associations: Number(rl.duplicate_associations || 0),
      shared_phone_contacts: Number(st.shared_phone_contacts || 0),
      invalid_numbers: Number(st.invalid_numbers || 0),
      last_sync_at: lastSyncTime,
      pending_unsynced_estimate:
        Number(pendingEst.pending_enrichment_phones || 0) + Number(pendingEst.pending_leads_phones || 0),
    },
    auto_sync_result: autoSyncResult,
    source_watermarks: sourceWatermarkRows || [],
    contacts: contactRows || [],
    pagination: {
      page,
      limit,
      total_matching: Number(countRes?.[0]?.cnt || 0),
      total_pages: Math.max(1, Math.ceil(Number(countRes?.[0]?.cnt || 0) / limit)),
    },
    facets: {
      countries: (countryFacets || []).map((r: any) => r.val),
      categories: (categoryFacets || []).map((r: any) => r.val),
      sources: (sourceFacets || []).map((r: any) => r.val),
    },
    sync_logs: syncLogs || [],
  });
}

export async function POST(req: Request) {
  const auth = await verifyStrictOwnerModule(req, "whatsapp_contacts_management");
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON body" }, { status: 400 });
  }

  const sql = getOwnerModuleSql()!;
  const ownerId = auth.ownerUser.id;
  const workspaceId = auth.workspaceId || 5;
  const action = String(body.action || "").trim();

  // 1. Full Contact Details (all business associations & source references)
  if (action === "get_details") {
    const contactId = Number(body.contact_id || 0);
    if (!contactId) return NextResponse.json({ detail: "contact_id is required" }, { status: 400 });

    const [cRows, relRows] = await Promise.all([
      sql.query("SELECT * FROM owner_contacts WHERE id = $1 AND owner_user_id = $2 LIMIT 1", [contactId, ownerId]),
      sql.query(
        "SELECT * FROM owner_contact_business_relations WHERE contact_id = $1 AND owner_user_id = $2 ORDER BY id ASC",
        [contactId, ownerId]
      ),
    ]);
    if (!cRows?.length) return NextResponse.json({ detail: "Contact not found" }, { status: 404 });

    return NextResponse.json({
      contact: cRows[0],
      business_relations: relRows || [],
    });
  }

  // 2. Manual Contact Addition
  if (action === "add_manual") {
    const rawPhone = String(body.phone || body.raw_phone || "").trim();
    const businessName = String(body.business_name || "").trim();
    const country = body.country ? String(body.country).trim() : null;
    if (!rawPhone || !businessName) {
      return NextResponse.json({ detail: "Business Name and Phone Number are required." }, { status: 400 });
    }

    const norm = normalizePhoneNumberStrict(rawPhone, country);
    if (!norm.valid && body.allow_invalid !== true) {
      return NextResponse.json(
        {
          detail: norm.error || "Invalid or ambiguous phone number format. Select Country if local number lacks +Code.",
          validation: norm,
        },
        { status: 400 }
      );
    }

    const res = await ingestOwnerContactsBatch(sql, {
      ownerUserId: ownerId,
      workspaceId,
      items: [
        {
          source_table: "manual",
          source_record_id: `manual:${Date.now()}:${randomUUID().slice(0, 6)}`,
          source_category: "MANUAL",
          primary_source: "MANUAL",
          business_name: businessName,
          raw_phone: rawPhone,
          explicit_country: country,
          country: country || norm.countryIso,
          city: body.city ? String(body.city).trim() : null,
          address: body.address ? String(body.address).trim() : null,
          category: body.category ? String(body.category).trim() : null,
          website: body.website ? String(body.website).trim() : null,
          email: body.email ? String(body.email).trim().toLowerCase() : null,
        },
      ],
    });

    const createdRow = await sql.query(
      "SELECT * FROM owner_contacts WHERE owner_user_id = $1 AND dedup_key = $2 LIMIT 1",
      [ownerId, norm.duplicateGroupKey]
    );

    await sql
      .query(
        `INSERT INTO owner_contact_sync_logs (owner_user_id, source_key, event_type, status, new_contacts, duplicates_merged, message)
         VALUES ($1, 'manual', 'MANUAL_ADD', 'SUCCESS', $2, $3, $4)`,
        [
          ownerId,
          res.newContactsCreated,
          res.mergedIntoExisting,
          `Manual contact saved: ${createdRow?.[0]?.gtm_display_name || businessName} (${norm.normalizedE164 || rawPhone}).`,
        ]
      )
      .catch(() => {});

    return NextResponse.json({
      saved: true,
      contact: createdRow?.[0] || null,
      summary: res,
    });
  }

  // 3. Update existing contact metadata safely (preserving GTM ID!)
  if (action === "update_contact") {
    const contactId = Number(body.contact_id || 0);
    if (!contactId) return NextResponse.json({ detail: "contact_id is required" }, { status: 400 });

    const existingRows = await sql.query(
      "SELECT * FROM owner_contacts WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
      [contactId, ownerId]
    );
    if (!existingRows?.length) return NextResponse.json({ detail: "Contact not found" }, { status: 404 });
    const existing = existingRows[0];

    const newBizName = body.business_name !== undefined ? String(body.business_name).trim() : existing.business_name;
    const gtmDisplayName = newBizName ? `${existing.gtm_id} ${newBizName}` : existing.gtm_id;
    const newWebsite = body.website !== undefined ? String(body.website).trim() : existing.website;
    const newEmail = body.email !== undefined ? String(body.email).trim().toLowerCase() : existing.email;
    const newAddress = body.address !== undefined ? String(body.address).trim() : existing.address;
    const newCity = body.city !== undefined ? String(body.city).trim() : existing.city;
    const newCategory = body.category !== undefined ? String(body.category).trim() : existing.category;
    const newCountry = body.country_name !== undefined ? String(body.country_name).trim() : existing.country_name;
    const newNotes = body.notes !== undefined ? String(body.notes).trim() : existing.notes;

    const upd = await sql.query(
      `UPDATE owner_contacts
       SET business_name = $2,
           gtm_display_name = $3,
           website = $4,
           email = $5,
           address = $6,
           city = $7,
           category = $8,
           country_name = $9,
           notes = $10,
           has_email = (NULLIF(TRIM(COALESCE($5,'')),'') IS NOT NULL),
           has_website = (NULLIF(TRIM(COALESCE($4,'')),'') IS NOT NULL),
           has_missing_info = (
             NULLIF(TRIM(COALESCE($2,'')),'') IS NULL OR
             NULLIF(TRIM(COALESCE($5,'')),'') IS NULL OR
             NULLIF(TRIM(COALESCE($4,'')),'') IS NULL OR
             NULLIF(TRIM(COALESCE($6,'')),'') IS NULL
           ),
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $11
       RETURNING *`,
      [contactId, newBizName, gtmDisplayName, newWebsite, newEmail, newAddress, newCity, newCategory, newCountry, newNotes, ownerId]
    );

    return NextResponse.json({ updated: true, contact: upd?.[0] });
  }

  // 4. Delete contact only from Master Owner WhatsApp Contacts directory (never touches original lead tables!)
  if (action === "delete_contact") {
    const contactId = Number(body.contact_id || 0);
    if (!contactId) return NextResponse.json({ detail: "contact_id is required" }, { status: 400 });
    await sql.query("DELETE FROM owner_contacts WHERE id = $1 AND owner_user_id = $2", [contactId, ownerId]);
    return NextResponse.json({ deleted: true });
  }

  return NextResponse.json({ detail: `Unsupported action: ${action}` }, { status: 400 });
}
