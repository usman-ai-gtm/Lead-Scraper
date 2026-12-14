import { normalizePhoneNumberStrict } from "@/lib/whatsapp-verify-phone";
import { getOwnerModuleSql } from "@/lib/owner-only-auth";

export type ContactSourceKind =
  | "GOOGLE_MAPS_RESEARCH"
  | "GOOGLE_MAPS_LEADS"
  | "BUSINESS_ENRICHMENT"
  | "LINKEDIN"
  | "LEAD_GENERATION"
  | "LIVE_RESEARCH"
  | "FILE_IMPORT"
  | "MANUAL";

export interface IncomingOwnerContactItem {
  source_table:
    | "enrichment_items"
    | "leads"
    | "live_research_results"
    | "linkedin_enrichment_items"
    | "contacts"
    | "file_upload"
    | "manual";
  source_record_id: string;
  source_category: "GOOGLE_MAPS" | "LINKEDIN" | "LEAD_GEN" | "BUSINESS_ENRICHMENT" | "LIVE_RESEARCH" | "FILE_IMPORT" | "MANUAL";
  primary_source: ContactSourceKind;
  business_name?: string | null;
  raw_phone: string;
  explicit_country?: string | null;
  country?: string | null;
  city?: string | null;
  address?: string | null;
  category?: string | null;
  website?: string | null;
  email?: string | null;
  google_maps_url?: string | null;
  linkedin_url?: string | null;
  enrichment_meta?: Record<string, any>;
}

export function formatGtmNumber(n: number | string): string {
  const s = String(n);
  return s.length < 2 ? `GTM 0${s}` : `GTM ${s}`;
}

export function formatGtmDisplayName(gtmId: string, businessName?: string | null): string {
  const b = String(businessName || "").trim();
  return b ? `${gtmId} ${b}` : gtmId;
}

export function classifyLeadSource(rawSource?: string | null): {
  sourceCategory: IncomingOwnerContactItem["source_category"];
  primarySource: ContactSourceKind;
} {
  const s = String(rawSource || "").toLowerCase();
  if (s.includes("linkedin")) {
    return { sourceCategory: "LINKEDIN", primarySource: "LINKEDIN" };
  }
  if (s.includes("maps") || s.includes("places")) {
    return { sourceCategory: "GOOGLE_MAPS", primarySource: "GOOGLE_MAPS_LEADS" };
  }
  if (s.includes("manual")) {
    return { sourceCategory: "MANUAL", primarySource: "MANUAL" };
  }
  return { sourceCategory: "LEAD_GEN", primarySource: "LEAD_GENERATION" };
}

/**
 * Concurrency-safe batch ingestion into owner_contacts + owner_contact_business_relations.
 * - Never burns GTM sequence IDs for existing normalized phone numbers.
 * - Never reuses GTM IDs or mutates existing GTM IDs.
 * - Preserves ALL associated business rows & source references on phone deduplication.
 */
export async function ingestOwnerContactsBatch(
  sql: any,
  params: {
    ownerUserId: number;
    workspaceId: number;
    items: IncomingOwnerContactItem[];
  }
): Promise<{
  processedRows: number;
  newContactsCreated: number;
  mergedIntoExisting: number;
  relationsUpserted: number;
  invalidNumbersCount: number;
}> {
  if (!params.items || params.items.length === 0) {
    return {
      processedRows: 0,
      newContactsCreated: 0,
      mergedIntoExisting: 0,
      relationsUpserted: 0,
      invalidNumbersCount: 0,
    };
  }

  const normalizedRows: Array<{
    item: IncomingOwnerContactItem;
    dedupKey: string;
    normPhone: string | null;
    countryCode: string | null;
    countryIso: string | null;
    isValid: boolean;
    error: string | null;
  }> = [];

  let invalidNumbersCount = 0;

  for (const item of params.items) {
    const raw = String(item.raw_phone || "").trim();
    if (!raw) continue;
    const countryHint = String(item.country || item.explicit_country || "").trim() || null;
    const norm = normalizePhoneNumberStrict(raw, countryHint);
    if (!norm.valid) invalidNumbersCount++;
    normalizedRows.push({
      item,
      dedupKey: norm.duplicateGroupKey,
      normPhone: norm.normalizedE164,
      countryCode: norm.countryCallingCode,
      countryIso: norm.countryIso,
      isValid: norm.valid,
      error: norm.error,
    });
  }

  if (normalizedRows.length === 0) {
    return {
      processedRows: 0,
      newContactsCreated: 0,
      mergedIntoExisting: 0,
      relationsUpserted: 0,
      invalidNumbersCount: 0,
    };
  }

  // Group candidates by dedupKey to keep unique contacts clean before DB check
  const groupedByKey = new Map<string, typeof normalizedRows>();
  for (const row of normalizedRows) {
    if (!groupedByKey.has(row.dedupKey)) groupedByKey.set(row.dedupKey, []);
    groupedByKey.get(row.dedupKey)!.push(row);
  }

  const allKeys = Array.from(groupedByKey.keys());
  const existingMap = new Map<string, any>();

  // Query existing canonical owner_contacts in chunks to avoid parameter limits
  for (let i = 0; i < allKeys.length; i += 800) {
    const chunkKeys = allKeys.slice(i, i + 800);
    const existingRows = await sql.query(
      `SELECT id, gtm_number, gtm_id, dedup_key, business_name, website, email, address, city,
              category, google_maps_url, linkedin_url, source_flags
       FROM owner_contacts
       WHERE owner_user_id = $1 AND dedup_key = ANY($2::text[])`,
      [params.ownerUserId, chunkKeys]
    );
    for (const r of existingRows || []) {
      existingMap.set(String(r.dedup_key), r);
    }
  }

  const toCreatePayload: any[] = [];
  const toUpdatePayload: any[] = [];

  for (const [dedupKey, rows] of Array.from(groupedByKey.entries())) {
    const lead = rows[0];
    // Aggregate best non-empty metadata across rows in group
    let bestBizName = "";
    let bestWebsite = "";
    let bestEmail = "";
    let bestAddress = "";
    let bestCity = "";
    let bestCategory = "";
    let bestCountryName = "";
    let bestMapsUrl = "";
    let bestLinkedinUrl = "";
    let mergedMeta: Record<string, any> = {};
    const flagSet = new Set<string>();

    for (const r of rows) {
      if (!bestBizName && r.item.business_name) bestBizName = String(r.item.business_name).trim();
      if (!bestWebsite && r.item.website) bestWebsite = String(r.item.website).trim();
      if (!bestEmail && r.item.email) bestEmail = String(r.item.email).trim().toLowerCase();
      if (!bestAddress && r.item.address) bestAddress = String(r.item.address).trim();
      if (!bestCity && r.item.city) bestCity = String(r.item.city).trim();
      if (!bestCategory && r.item.category) bestCategory = String(r.item.category).trim();
      if (!bestCountryName && r.item.country) bestCountryName = String(r.item.country).trim();
      if (!bestMapsUrl && r.item.google_maps_url) bestMapsUrl = String(r.item.google_maps_url).trim();
      if (!bestLinkedinUrl && r.item.linkedin_url) bestLinkedinUrl = String(r.item.linkedin_url).trim();
      flagSet.add(r.item.primary_source);
      if (r.item.enrichment_meta) {
        mergedMeta = { ...mergedMeta, ...r.item.enrichment_meta };
      }
    }

    const existing = existingMap.get(dedupKey);
    if (!existing) {
      const hasEmail = Boolean(bestEmail);
      const hasWebsite = Boolean(bestWebsite);
      const hasMissing = !bestBizName || !bestEmail || !bestWebsite || !bestAddress;
      toCreatePayload.push({
        owner_user_id: params.ownerUserId,
        workspace_id: params.workspaceId,
        business_name: bestBizName ? bestBizName.slice(0, 260) : null,
        raw_phone: lead.item.raw_phone.slice(0, 100),
        normalized_phone: lead.normPhone,
        dedup_key: dedupKey,
        country_code: lead.countryCode,
        country_iso: lead.countryIso,
        country_name: (bestCountryName || lead.countryIso || "").slice(0, 120) || null,
        is_valid_phone: lead.isValid,
        phone_validation_error: lead.error,
        website: bestWebsite || null,
        email: bestEmail || null,
        address: bestAddress || null,
        city: bestCity || null,
        category: bestCategory || null,
        google_maps_url: bestMapsUrl || null,
        linkedin_url: bestLinkedinUrl || null,
        primary_source: lead.item.primary_source,
        source_flags: JSON.stringify(Array.from(flagSet)),
        enrichment_info_json: JSON.stringify(mergedMeta),
        has_email: hasEmail,
        has_website: hasWebsite,
        has_missing_info: hasMissing,
      });
    } else {
      const mergedFlags = Array.from(
        new Set([...(Array.isArray(existing.source_flags) ? existing.source_flags : []), ...Array.from(flagSet)])
      );
      toUpdatePayload.push({
        id: Number(existing.id),
        business_name: bestBizName || existing.business_name || null,
        website: existing.website || bestWebsite || null,
        email: existing.email || bestEmail || null,
        address: existing.address || bestAddress || null,
        city: existing.city || bestCity || null,
        category: existing.category || bestCategory || null,
        google_maps_url: existing.google_maps_url || bestMapsUrl || null,
        linkedin_url: existing.linkedin_url || bestLinkedinUrl || null,
        source_flags: JSON.stringify(mergedFlags),
      });
    }
  }

  let newContactsCreated = 0;
  // Insert truly NEW contacts allocating monotonic GTM numbers only after confirming non-existence
  for (let i = 0; i < toCreatePayload.length; i += 400) {
    const chunk = toCreatePayload.slice(i, i + 400);
    const inserted = await sql.query(
      `WITH seq_rows AS (
         SELECT x.*, nextval('owner_contacts_gtm_seq') AS alloc_gtm_num
         FROM jsonb_to_recordset($1::jsonb) AS x(
           owner_user_id integer,
           workspace_id integer,
           business_name text,
           raw_phone text,
           normalized_phone text,
           dedup_key text,
           country_code text,
           country_iso text,
           country_name text,
           is_valid_phone boolean,
           phone_validation_error text,
           website text,
           email text,
           address text,
           city text,
           category text,
           google_maps_url text,
           linkedin_url text,
           primary_source text,
           source_flags jsonb,
           enrichment_info_json jsonb,
           has_email boolean,
           has_website boolean,
           has_missing_info boolean
         )
       )
       INSERT INTO owner_contacts (
         owner_user_id, workspace_id, gtm_number, gtm_id, gtm_display_name,
         business_name, raw_phone, normalized_phone, dedup_key,
         country_code, country_iso, country_name, is_valid_phone, phone_validation_error,
         website, email, address, city, category, google_maps_url, linkedin_url,
         primary_source, source_flags, enrichment_info_json,
         has_email, has_website, has_missing_info
       )
       SELECT
         owner_user_id, workspace_id, alloc_gtm_num,
         CASE WHEN alloc_gtm_num < 10 THEN 'GTM 0' || alloc_gtm_num::text ELSE 'GTM ' || alloc_gtm_num::text END,
         CASE
           WHEN COALESCE(NULLIF(TRIM(business_name),''), '') != '' THEN
             (CASE WHEN alloc_gtm_num < 10 THEN 'GTM 0' || alloc_gtm_num::text ELSE 'GTM ' || alloc_gtm_num::text END) || ' ' || TRIM(business_name)
           ELSE (CASE WHEN alloc_gtm_num < 10 THEN 'GTM 0' || alloc_gtm_num::text ELSE 'GTM ' || alloc_gtm_num::text END)
         END,
         business_name, raw_phone, normalized_phone, dedup_key,
         country_code, country_iso, country_name, is_valid_phone, phone_validation_error,
         website, email, address, city, category, google_maps_url, linkedin_url,
         primary_source, source_flags, enrichment_info_json,
         has_email, has_website, has_missing_info
       FROM seq_rows
       ON CONFLICT (owner_user_id, dedup_key) DO NOTHING
       RETURNING id, dedup_key, gtm_number, gtm_id, business_name`,
      [JSON.stringify(chunk)]
    );

    newContactsCreated += (inserted || []).length;
    for (const r of inserted || []) {
      existingMap.set(String(r.dedup_key), r);
    }

    // Fetch any keys that raced with another request so existingMap stays 100% populated
    if ((inserted || []).length < chunk.length) {
      const racedKeys = chunk.map((c: any) => c.dedup_key).filter((k: string) => !existingMap.has(k));
      if (racedKeys.length > 0) {
        const refetched = await sql.query(
          `SELECT id, dedup_key, gtm_number, gtm_id FROM owner_contacts WHERE owner_user_id = $1 AND dedup_key = ANY($2::text[])`,
          [params.ownerUserId, racedKeys]
        );
        for (const rf of refetched || []) {
          existingMap.set(String(rf.dedup_key), rf);
        }
      }
    }
  }

  // Update existing canonical contacts with newly discovered missing contact fields
  for (let i = 0; i < toUpdatePayload.length; i += 300) {
    const chunk = toUpdatePayload.slice(i, i + 300);
    await sql.query(
      `UPDATE owner_contacts c
       SET business_name = COALESCE(NULLIF(c.business_name,''), u.business_name),
           gtm_display_name = CASE
             WHEN COALESCE(NULLIF(c.business_name,''), u.business_name, '') != ''
             THEN c.gtm_id || ' ' || COALESCE(NULLIF(c.business_name,''), u.business_name)
             ELSE c.gtm_id
           END,
           website = COALESCE(NULLIF(c.website,''), u.website),
           email = COALESCE(NULLIF(c.email,''), u.email),
           address = COALESCE(NULLIF(c.address,''), u.address),
           city = COALESCE(NULLIF(c.city,''), u.city),
           category = COALESCE(NULLIF(c.category,''), u.category),
           google_maps_url = COALESCE(NULLIF(c.google_maps_url,''), u.google_maps_url),
           linkedin_url = COALESCE(NULLIF(c.linkedin_url,''), u.linkedin_url),
           source_flags = u.source_flags,
           has_email = COALESCE(NULLIF(c.email,''), u.email) IS NOT NULL,
           has_website = COALESCE(NULLIF(c.website,''), u.website) IS NOT NULL,
           updated_at = NOW()
       FROM jsonb_to_recordset($1::jsonb) AS u(
         id bigint,
         business_name text,
         website text,
         email text,
         address text,
         city text,
         category text,
         google_maps_url text,
         linkedin_url text,
         source_flags jsonb
       )
       WHERE c.id = u.id`,
      [JSON.stringify(chunk)]
    );
  }

  // Deduplicate & upsert ALL associated business relations (preserving 100% of unique business-to-phone links)
  const relMap = new Map<string, any>();
  const touchedContactIds = new Set<number>();
  for (const row of normalizedRows) {
    const parent = existingMap.get(row.dedupKey);
    if (!parent) continue;
    const cid = Number(parent.id);
    touchedContactIds.add(cid);
    const relKey = `${params.ownerUserId}:${row.item.source_table}:${row.item.source_record_id}`;
    if (relMap.has(relKey)) continue;
    relMap.set(relKey, {
      contact_id: cid,
      owner_user_id: params.ownerUserId,
      source_table: row.item.source_table,
      source_record_id: String(row.item.source_record_id),
      source_category: row.item.source_category,
      business_name: row.item.business_name ? String(row.item.business_name).slice(0, 260) : null,
      raw_phone: String(row.item.raw_phone).slice(0, 100),
      normalized_phone: row.normPhone,
      country: row.item.country ? String(row.item.country).slice(0, 120) : null,
      city: row.item.city ? String(row.item.city).slice(0, 140) : null,
      address: row.item.address ? String(row.item.address).slice(0, 350) : null,
      category: row.item.category ? String(row.item.category).slice(0, 180) : null,
      website: row.item.website || null,
      email: row.item.email || null,
      google_maps_url: row.item.google_maps_url || null,
      linkedin_url: row.item.linkedin_url || null,
      enrichment_meta: JSON.stringify(row.item.enrichment_meta || {}),
    });
  }
  const relPayload = Array.from(relMap.values());

  let relationsUpserted = 0;
  for (let i = 0; i < relPayload.length; i += 450) {
    const chunk = relPayload.slice(i, i + 450);
    await sql.query(
      `INSERT INTO owner_contact_business_relations (
         contact_id, owner_user_id, source_table, source_record_id, source_category,
         business_name, raw_phone, normalized_phone, country, city, address, category,
         website, email, google_maps_url, linkedin_url, enrichment_meta
       )
       SELECT
         contact_id, owner_user_id, source_table, source_record_id, source_category,
         business_name, raw_phone, normalized_phone, country, city, address, category,
         website, email, google_maps_url, linkedin_url, enrichment_meta
       FROM jsonb_to_recordset($1::jsonb) AS x(
         contact_id bigint,
         owner_user_id integer,
         source_table text,
         source_record_id text,
         source_category text,
         business_name text,
         raw_phone text,
         normalized_phone text,
         country text,
         city text,
         address text,
         category text,
         website text,
         email text,
         google_maps_url text,
         linkedin_url text,
         enrichment_meta jsonb
       )
       ON CONFLICT (owner_user_id, source_table, source_record_id) DO UPDATE SET
         contact_id = EXCLUDED.contact_id,
         business_name = COALESCE(EXCLUDED.business_name, owner_contact_business_relations.business_name),
         website = COALESCE(EXCLUDED.website, owner_contact_business_relations.website),
         email = COALESCE(EXCLUDED.email, owner_contact_business_relations.email),
         google_maps_url = COALESCE(EXCLUDED.google_maps_url, owner_contact_business_relations.google_maps_url),
         linkedin_url = COALESCE(EXCLUDED.linkedin_url, owner_contact_business_relations.linkedin_url),
         updated_at = NOW()`,
      [JSON.stringify(chunk)]
    );
    relationsUpserted += chunk.length;
  }

  // Recompute business_count & flags on touched contacts cleanly
  const touchedArr = Array.from(touchedContactIds);
  for (let i = 0; i < touchedArr.length; i += 500) {
    const chunkIds = touchedArr.slice(i, i + 500);
    await sql.query(
      `UPDATE owner_contacts c
       SET business_count = GREATEST(1, (
             SELECT COUNT(*)::int FROM owner_contact_business_relations r WHERE r.contact_id = c.id
           )),
           has_email = (NULLIF(TRIM(COALESCE(c.email,'')),'') IS NOT NULL),
           has_website = (NULLIF(TRIM(COALESCE(c.website,'')),'') IS NOT NULL),
           has_missing_info = (
             NULLIF(TRIM(COALESCE(c.business_name,'')),'') IS NULL OR
             NULLIF(TRIM(COALESCE(c.email,'')),'') IS NULL OR
             NULLIF(TRIM(COALESCE(c.website,'')),'') IS NULL OR
             NULLIF(TRIM(COALESCE(c.address,'')),'') IS NULL
           ),
           updated_at = NOW()
       WHERE c.id = ANY($1::bigint[])`,
      [chunkIds]
    );
  }

  return {
    processedRows: normalizedRows.length,
    newContactsCreated,
    mergedIntoExisting: toUpdatePayload.length + Math.max(0, normalizedRows.length - newContactsCreated - toUpdatePayload.length),
    relationsUpserted,
    invalidNumbersCount,
  };
}

/**
 * Watermark-driven incremental synchronization across all existing USMAN AI GTM sources:
 * - enrichment_items (Google Maps Research & Business Contact Enrichment Studio)
 * - leads (Google Maps Leads, LinkedIn Leads, Lead Generation, Website Research)
 * - live_research_results (Owner Live Research Studio)
 * - linkedin_enrichment_items (LinkedIn Profile Enrichment where phones exist)
 * - contacts (Workspace CRM Contacts)
 */
export async function syncOwnerContactsFromSources(
  sql: any,
  params: {
    ownerUserId: number;
    workspaceId: number;
    mode?: "INCREMENTAL" | "FULL_CHUNK";
    chunkLimit?: number;
  }
): Promise<{
  totalProcessed: number;
  newContacts: number;
  mergedDuplicates: number;
  invalidCount: number;
  hasMore: boolean;
  perSource: Record<string, any>;
}> {
  const mode = params.mode || "INCREMENTAL";
  const chunkLimit = Math.max(50, Math.min(1800, Number(params.chunkLimit || (mode === "FULL_CHUNK" ? 1200 : 350))));

  const sourceKeys = [
    "enrichment_items",
    "leads",
    "live_research_results",
    "linkedin_enrichment_items",
    "contacts",
  ];

  // Ensure watermark rows exist
  for (const sk of sourceKeys) {
    await sql.query(
      `INSERT INTO owner_contact_sources (owner_user_id, source_key, last_synced_record_id, last_status)
       VALUES ($1, $2, 0, 'IDLE')
       ON CONFLICT (owner_user_id, source_key) DO NOTHING`,
      [params.ownerUserId, sk]
    );
  }

  const wmRows = await sql.query(
    `SELECT * FROM owner_contact_sources WHERE owner_user_id = $1`,
    [params.ownerUserId]
  );
  const wmMap = new Map<string, any>((wmRows || []).map((r: any) => [String(r.source_key), r]));

  let totalProcessed = 0;
  let newContacts = 0;
  let mergedDuplicates = 0;
  let invalidCount = 0;
  let hasMore = false;
  const perSource: Record<string, any> = {};

  // 1. enrichment_items (Maps Research + Business Contact Enrichment — primary key indexed, zero slow joins)
  {
    const wm = wmMap.get("enrichment_items");
    const lastId = Number(wm?.last_synced_record_id || 0);
    const lastUpdated = wm?.last_synced_updated_at || null;
    try {
      const rows = await sql.query(
        `SELECT id, batch_id, business_name, source_business_name, source_meta, phone, normalized_phone,
                website, email, address, city, state_region, country, business_category,
                google_maps_url, original_keyword, rating, review_count, phone_status,
                email_verification_status, updated_at
         FROM enrichment_items
         WHERE owner_user_id = $1
           AND (NULLIF(TRIM(COALESCE(normalized_phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(phone,'')),'') IS NOT NULL)
           AND (
             id > $2
             ${lastUpdated ? "OR (updated_at > $3::timestamptz AND id <= $2)" : ""}
           )
         ORDER BY id ASC
         LIMIT $${lastUpdated ? 4 : 3}`,
        lastUpdated
          ? [params.ownerUserId, lastId, lastUpdated, chunkLimit + 1]
          : [params.ownerUserId, lastId, chunkLimit + 1]
      );
      const hasMoreSrc = (rows || []).length > chunkLimit;
      if (hasMoreSrc) hasMore = true;
      const slice = (rows || []).slice(0, chunkLimit);

      if (slice.length > 0) {
        const candidates: IncomingOwnerContactItem[] = slice.map((r: any) => {
          const isMapsOrigin = Boolean(r.google_maps_url || r.source_meta?.session_id || r.source_meta?.original_maps_session_id);
          return {
            source_table: "enrichment_items",
            source_record_id: `enrich:${r.id}`,
            source_category: isMapsOrigin ? "GOOGLE_MAPS" : "BUSINESS_ENRICHMENT",
            primary_source: isMapsOrigin ? "GOOGLE_MAPS_RESEARCH" : "BUSINESS_ENRICHMENT",
            business_name: r.business_name || r.source_business_name,
            raw_phone: r.normalized_phone || r.phone,
            country: r.country,
            city: [r.city, r.state_region].filter(Boolean).join(", ") || null,
            address: r.address,
            category: r.business_category,
            website: r.website,
            email: r.email,
            google_maps_url: r.google_maps_url,
            enrichment_meta: {
              batch_id: r.batch_id,
              maps_session_id: r.source_meta?.session_id || r.source_meta?.original_maps_session_id || null,
              keyword: r.original_keyword || null,
              rating: r.rating ?? null,
              review_count: r.review_count ?? null,
              phone_status: r.phone_status || null,
              email_status: r.email_verification_status || null,
            },
          };
        });

        const res = await ingestOwnerContactsBatch(sql, {
          ownerUserId: params.ownerUserId,
          workspaceId: params.workspaceId,
          items: candidates,
        });
        totalProcessed += res.processedRows;
        newContacts += res.newContactsCreated;
        mergedDuplicates += res.mergedIntoExisting;
        invalidCount += res.invalidNumbersCount;

        const maxId = slice.reduce((m: number, r: any) => Math.max(m, Number(r.id)), lastId);
        await sql.query(
          `UPDATE owner_contact_sources
           SET last_synced_record_id = $2,
               last_synced_updated_at = NOW(),
               records_synced_total = records_synced_total + $3,
               last_status = 'SUCCESS',
               last_error = NULL,
               last_sync_at = NOW(),
               updated_at = NOW()
           WHERE owner_user_id = $1 AND source_key = 'enrichment_items'`,
          [params.ownerUserId, maxId, slice.length]
        );
        perSource.enrichment_items = { processed: slice.length, has_more: hasMoreSrc, ...res };
      } else {
        await sql.query(
          `UPDATE owner_contact_sources SET last_status = 'SUCCESS', last_error = NULL, last_sync_at = NOW()
           WHERE owner_user_id = $1 AND source_key = 'enrichment_items'`,
          [params.ownerUserId]
        );
        perSource.enrichment_items = { processed: 0, has_more: false };
      }
    } catch (err: any) {
      await sql.query(
        `UPDATE owner_contact_sources SET last_status = 'ERROR', last_error = $2, last_sync_at = NOW()
         WHERE owner_user_id = $1 AND source_key = 'enrichment_items'`,
        [params.ownerUserId, String(err?.message || "Sync error").slice(0, 400)]
      );
      perSource.enrichment_items = { error: err?.message || "Sync failed" };
    }
  }

  // 2. leads (Maps Leads, LinkedIn Leads, Business Lead Gen)
  {
    const wm = wmMap.get("leads");
    const lastId = Number(wm?.last_synced_record_id || 0);
    const lastUpdated = wm?.last_synced_updated_at || null;
    try {
      const rows = await sql.query(
        `SELECT id, workspace_id, business_name, category, industry, address, city, state, country,
                phone, normalized_phone, website, email, source, source_url, search_keyword, linkedin,
                rating, review_count, email_status, updated_at
         FROM leads
         WHERE workspace_id = $1
           AND (NULLIF(TRIM(COALESCE(normalized_phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(phone,'')),'') IS NOT NULL)
           AND (
             id > $2
             ${lastUpdated ? "OR (updated_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' AND updated_at::timestamptz > $3::timestamptz AND id <= $2)" : ""}
           )
         ORDER BY id ASC
         LIMIT 500`,
        lastUpdated ? [params.workspaceId, lastId, lastUpdated] : [params.workspaceId, lastId]
      );
      if ((rows || []).length > 0) {
        const candidates: IncomingOwnerContactItem[] = rows.map((r: any) => {
          const cls = classifyLeadSource(r.source);
          return {
            source_table: "leads",
            source_record_id: `lead:${r.id}`,
            source_category: cls.sourceCategory,
            primary_source: cls.primarySource,
            business_name: r.business_name,
            raw_phone: r.normalized_phone || r.phone,
            country: r.country,
            city: [r.city, r.state].filter(Boolean).join(", ") || null,
            address: r.address,
            category: r.category || r.industry,
            website: r.website,
            email: r.email,
            google_maps_url: r.source_url && String(r.source_url).includes("google.com/maps") ? r.source_url : null,
            linkedin_url: r.linkedin || (r.source_url && String(r.source_url).includes("linkedin.com") ? r.source_url : null),
            enrichment_meta: {
              lead_id: r.id,
              lead_source: r.source || null,
              keyword: r.search_keyword || null,
              rating: r.rating ?? null,
              review_count: r.review_count ?? null,
              email_status: r.email_status || null,
            },
          };
        });
        const res = await ingestOwnerContactsBatch(sql, {
          ownerUserId: params.ownerUserId,
          workspaceId: params.workspaceId,
          items: candidates,
        });
        totalProcessed += res.processedRows;
        newContacts += res.newContactsCreated;
        mergedDuplicates += res.mergedIntoExisting;
        invalidCount += res.invalidNumbersCount;

        const maxId = rows.reduce((m: number, r: any) => Math.max(m, Number(r.id)), lastId);
        await sql.query(
          `UPDATE owner_contact_sources
           SET last_synced_record_id = $2, last_synced_updated_at = NOW(),
               records_synced_total = records_synced_total + $3,
               last_status = 'SUCCESS', last_error = NULL, last_sync_at = NOW(), updated_at = NOW()
           WHERE owner_user_id = $1 AND source_key = 'leads'`,
          [params.ownerUserId, maxId, rows.length]
        );
        perSource.leads = { processed: rows.length, ...res };
      } else {
        await sql.query(
          `UPDATE owner_contact_sources SET last_status = 'SUCCESS', last_error = NULL, last_sync_at = NOW()
           WHERE owner_user_id = $1 AND source_key = 'leads'`,
          [params.ownerUserId]
        );
        perSource.leads = { processed: 0 };
      }
    } catch (err: any) {
      await sql.query(
        `UPDATE owner_contact_sources SET last_status = 'ERROR', last_error = $2, last_sync_at = NOW()
         WHERE owner_user_id = $1 AND source_key = 'leads'`,
        [params.ownerUserId, String(err?.message || "Sync error").slice(0, 400)]
      );
      perSource.leads = { error: err?.message };
    }
  }

  // 3. live_research_results
  {
    const wm = wmMap.get("live_research_results");
    const lastId = Number(wm?.last_synced_record_id || 0);
    try {
      const rows = await sql.query(
        `SELECT r.id, r.session_id, r.business_name, r.category, r.phone, r.email, r.website,
                r.address, r.city, r.country, r.maps_url, r.source_url, r.source_provider
         FROM live_research_results r
         WHERE r.id > $1 AND NULLIF(TRIM(COALESCE(r.phone,'')),'') IS NOT NULL
         ORDER BY r.id ASC LIMIT 300`,
        [lastId]
      );
      if ((rows || []).length > 0) {
        const candidates: IncomingOwnerContactItem[] = rows.map((r: any) => ({
          source_table: "live_research_results",
          source_record_id: `live_res:${r.id}`,
          source_category: "LIVE_RESEARCH",
          primary_source: "LIVE_RESEARCH",
          business_name: r.business_name,
          raw_phone: r.phone,
          country: r.country,
          city: r.city,
          address: r.address,
          category: r.category,
          website: r.website,
          email: r.email,
          google_maps_url: r.maps_url,
          enrichment_meta: { session_id: r.session_id, provider: r.source_provider, source_url: r.source_url },
        }));
        const res = await ingestOwnerContactsBatch(sql, {
          ownerUserId: params.ownerUserId,
          workspaceId: params.workspaceId,
          items: candidates,
        });
        totalProcessed += res.processedRows;
        newContacts += res.newContactsCreated;
        mergedDuplicates += res.mergedIntoExisting;
        invalidCount += res.invalidNumbersCount;
        const maxId = rows.reduce((m: number, r: any) => Math.max(m, Number(r.id)), lastId);
        await sql.query(
          `UPDATE owner_contact_sources
           SET last_synced_record_id = $2, last_synced_updated_at = NOW(),
               records_synced_total = records_synced_total + $3,
               last_status = 'SUCCESS', last_error = NULL, last_sync_at = NOW()
           WHERE owner_user_id = $1 AND source_key = 'live_research_results'`,
          [params.ownerUserId, maxId, rows.length]
        );
        perSource.live_research_results = { processed: rows.length, ...res };
      } else {
        await sql.query(
          `UPDATE owner_contact_sources SET last_status = 'SUCCESS', last_sync_at = NOW()
           WHERE owner_user_id = $1 AND source_key = 'live_research_results'`,
          [params.ownerUserId]
        );
      }
    } catch {}
  }

  // 4. linkedin_enrichment_items (where phone numbers appear in enrichment_sources_json)
  {
    const wm = wmMap.get("linkedin_enrichment_items");
    const lastId = Number(wm?.last_synced_record_id || 0);
    try {
      const rows = await sql.query(
        `SELECT id, batch_id, full_name, company_name, industry, location, company_website,
                email, linkedin_url, enrichment_sources_json
         FROM linkedin_enrichment_items
         WHERE owner_user_id = $1 AND id > $2
           AND NULLIF(TRIM(COALESCE(enrichment_sources_json->>'phone', enrichment_sources_json->>'company_phone', '')), '') IS NOT NULL
         ORDER BY id ASC LIMIT 300`,
        [params.ownerUserId, lastId]
      );
      if ((rows || []).length > 0) {
        const candidates: IncomingOwnerContactItem[] = rows.map((r: any) => ({
          source_table: "linkedin_enrichment_items",
          source_record_id: `li_enrich:${r.id}`,
          source_category: "LINKEDIN",
          primary_source: "LINKEDIN",
          business_name: r.company_name || r.full_name,
          raw_phone: r.enrichment_sources_json?.phone || r.enrichment_sources_json?.company_phone,
          city: r.location,
          category: r.industry,
          website: r.company_website,
          email: r.email,
          linkedin_url: r.linkedin_url,
          enrichment_meta: { batch_id: r.batch_id, full_name: r.full_name },
        }));
        const res = await ingestOwnerContactsBatch(sql, {
          ownerUserId: params.ownerUserId,
          workspaceId: params.workspaceId,
          items: candidates,
        });
        totalProcessed += res.processedRows;
        newContacts += res.newContactsCreated;
        mergedDuplicates += res.mergedIntoExisting;
        invalidCount += res.invalidNumbersCount;
        const maxId = rows.reduce((m: number, r: any) => Math.max(m, Number(r.id)), lastId);
        await sql.query(
          `UPDATE owner_contact_sources
           SET last_synced_record_id = $2, last_synced_updated_at = NOW(),
               records_synced_total = records_synced_total + $3,
               last_status = 'SUCCESS', last_error = NULL, last_sync_at = NOW()
           WHERE owner_user_id = $1 AND source_key = 'linkedin_enrichment_items'`,
          [params.ownerUserId, maxId, rows.length]
        );
        perSource.linkedin_enrichment_items = { processed: rows.length, ...res };
      } else {
        await sql.query(
          `UPDATE owner_contact_sources SET last_status = 'SUCCESS', last_sync_at = NOW()
           WHERE owner_user_id = $1 AND source_key = 'linkedin_enrichment_items'`,
          [params.ownerUserId]
        );
      }
    } catch {}
  }

  // 5. contacts (workspace contacts table)
  {
    const wm = wmMap.get("contacts");
    const lastId = Number(wm?.last_synced_record_id || 0);
    try {
      const rows = await sql.query(
        `SELECT id, workspace_id, full_name, title, email, phone, mobile_phone, linkedin_url
         FROM contacts
         WHERE workspace_id = $1 AND id > $2
           AND (NULLIF(TRIM(COALESCE(phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(mobile_phone,'')),'') IS NOT NULL)
         ORDER BY id ASC LIMIT 300`,
        [params.workspaceId, lastId]
      );
      if ((rows || []).length > 0) {
        const candidates: IncomingOwnerContactItem[] = rows.map((r: any) => ({
          source_table: "contacts",
          source_record_id: `contact:${r.id}`,
          source_category: r.linkedin_url ? "LINKEDIN" : "LEAD_GEN",
          primary_source: r.linkedin_url ? "LINKEDIN" : "LEAD_GENERATION",
          business_name: r.full_name,
          raw_phone: r.mobile_phone || r.phone,
          category: r.title,
          email: r.email,
          linkedin_url: r.linkedin_url,
        }));
        const res = await ingestOwnerContactsBatch(sql, {
          ownerUserId: params.ownerUserId,
          workspaceId: params.workspaceId,
          items: candidates,
        });
        totalProcessed += res.processedRows;
        newContacts += res.newContactsCreated;
        mergedDuplicates += res.mergedIntoExisting;
        invalidCount += res.invalidNumbersCount;
        const maxId = rows.reduce((m: number, r: any) => Math.max(m, Number(r.id)), lastId);
        await sql.query(
          `UPDATE owner_contact_sources
           SET last_synced_record_id = $2, last_synced_updated_at = NOW(),
               records_synced_total = records_synced_total + $3,
               last_status = 'SUCCESS', last_error = NULL, last_sync_at = NOW()
           WHERE owner_user_id = $1 AND source_key = 'contacts'`,
          [params.ownerUserId, maxId, rows.length]
        );
        perSource.contacts = { processed: rows.length, ...res };
      } else {
        await sql.query(
          `UPDATE owner_contact_sources SET last_status = 'SUCCESS', last_sync_at = NOW()
           WHERE owner_user_id = $1 AND source_key = 'contacts'`,
          [params.ownerUserId]
        );
      }
    } catch {}
  }

  if (totalProcessed > 0) {
    await sql
      .query(
        `INSERT INTO owner_contact_sync_logs (
           owner_user_id, source_key, event_type, status, new_contacts, updated_relations, duplicates_merged, invalid_count, message, meta_json
         ) VALUES ($1, 'ALL_SOURCES', $2, 'SUCCESS', $3, $4, $5, $6, $7, $8::jsonb)`,
        [
          params.ownerUserId,
          mode === "INCREMENTAL" ? "AUTO_INCREMENTAL_SYNC" : "MANUAL_FULL_SYNC",
          newContacts,
          totalProcessed,
          mergedDuplicates,
          invalidCount,
          `Synchronized ${totalProcessed} phone-bearing source record(s): ${newContacts} new GTM contact(s), ${mergedDuplicates} deduplicated relation(s).`,
          JSON.stringify({ hasMore, perSource }),
        ]
      )
      .catch(() => {});
  }

  return {
    totalProcessed,
    newContacts,
    mergedDuplicates,
    invalidCount,
    hasMore,
    perSource,
  };
}

/**
 * Lightweight fire-and-forget helper so newly discovered Master Owner leads
 * synchronize immediately without slowing down Find Leads / Maps / Enrichment routes.
 */
export async function triggerAutoSyncSingleContactSafe(
  ownerUserId: number,
  workspaceId: number,
  candidate: IncomingOwnerContactItem
) {
  try {
    const sql = getOwnerModuleSql();
    if (!sql || !candidate.raw_phone) return;
    await ingestOwnerContactsBatch(sql, {
      ownerUserId,
      workspaceId,
      items: [candidate],
    });
  } catch {}
}
