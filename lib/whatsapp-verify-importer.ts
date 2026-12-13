import { randomUUID } from "node:crypto";
import { normalizePhoneNumberStrict } from "@/lib/whatsapp-verify-phone";
import { recomputeWaBatchStats, logWaVerificationEvent } from "@/lib/whatsapp-verify-auth";

export interface IncomingWaRecordCandidate {
  source_type: "MAPS_RESEARCH" | "ENRICHMENT_BATCH" | "FILE_UPLOAD" | "MANUAL" | "LEADS_DB";
  source_session_id?: string | null;
  source_batch_id?: string | null;
  source_filename?: string | null;
  source_record_id?: string | null;
  source_row_number?: number | null;
  business_name?: string | null;
  business_category?: string | null;
  country?: string | null;
  location?: string | null;
  google_maps_url?: string | null;
  linkedin_profile_url?: string | null;
  website?: string | null;
  business_email?: string | null;
  original_phone: string;
  explicit_country_fallback?: string | null;
}

export async function createOrAppendWaBatchRecords(
  sql: any,
  params: {
    ownerUserId: number;
    workspaceId: number;
    targetBatchId?: string | null;
    batchName: string;
    sourceType: string;
    sourceRefId?: string | null;
    verificationProvider?: string;
    candidates: IncomingWaRecordCandidate[];
    skipExistingSourceIds?: boolean;
  }
): Promise<{
  batch: any;
  insertedCount: number;
  skippedAlreadyImportedCount: number;
  validNormalizedCount: number;
  invalidCount: number;
  duplicateWithinAndCrossCount: number;
}> {
  let batchId = params.targetBatchId ? String(params.targetBatchId).trim() : "";
  if (!batchId) {
    batchId = `WAV-${Date.now()}-${randomUUID().slice(0, 6)}`;
    await sql.query(
      `INSERT INTO wa_verification_batches (
         id, owner_user_id, workspace_id, name, source_type, source_ref_id,
         status, verification_provider, batch_size, concurrency_limit, request_delay_ms
       ) VALUES ($1, $2, $3, $4, $5, $6, 'READY', $7, 10, 2, 600)`,
      [
        batchId,
        params.ownerUserId,
        params.workspaceId,
        params.batchName.slice(0, 200),
        params.sourceType,
        params.sourceRefId || null,
        params.verificationProvider || "e164_numbering_intel",
      ]
    );
  }

  // Load existing source_record_id keys & canonical first record per normalized_phone for duplicate awareness
  const [existingSources, existingPhones] = await Promise.all([
    params.skipExistingSourceIds !== false
      ? sql.query(
          `SELECT source_type, source_record_id
           FROM wa_verification_records
           WHERE owner_user_id = $1 AND source_record_id IS NOT NULL`,
          [params.ownerUserId]
        )
      : Promise.resolve([]),
    sql.query(
      `SELECT DISTINCT ON (normalized_phone) id, normalized_phone
       FROM wa_verification_records
       WHERE owner_user_id = $1 AND normalized_phone IS NOT NULL
       ORDER BY normalized_phone, id ASC`,
      [params.ownerUserId]
    ),
  ]);

  const seenSourceSet = new Set<string>(
    (existingSources || []).map((r: any) => `${r.source_type}:${r.source_record_id}`)
  );
  const existingPhoneMasterMap = new Map<string, number>();
  for (const r of existingPhones || []) {
    if (r.normalized_phone) existingPhoneMasterMap.set(String(r.normalized_phone), Number(r.id));
  }

  const seenPhonesThisImport = new Set<string>();
  const rowsToInsert: any[] = [];
  let skippedAlreadyImportedCount = 0;
  let validNormalizedCount = 0;
  let invalidCount = 0;
  let duplicateCount = 0;

  for (const c of params.candidates) {
    const rawPhone = String(c.original_phone || "").trim();
    if (!rawPhone) continue;

    if (c.source_record_id) {
      const sk = `${c.source_type}:${c.source_record_id}`;
      if (seenSourceSet.has(sk)) {
        skippedAlreadyImportedCount++;
        continue;
      }
      seenSourceSet.add(sk);
    }

    const explicitCountry = String(c.country || c.explicit_country_fallback || "").trim() || null;
    const norm = normalizePhoneNumberStrict(rawPhone, explicitCountry);

    let isDuplicate = false;
    let duplicateOfRecordId: number | null = null;
    const dupKey = norm.duplicateGroupKey;

    if (norm.valid && norm.normalizedE164) {
      validNormalizedCount++;
      if (existingPhoneMasterMap.has(norm.normalizedE164)) {
        isDuplicate = true;
        duplicateOfRecordId = existingPhoneMasterMap.get(norm.normalizedE164) || null;
        duplicateCount++;
      } else if (seenPhonesThisImport.has(norm.normalizedE164)) {
        isDuplicate = true;
        duplicateCount++;
      } else {
        seenPhonesThisImport.add(norm.normalizedE164);
      }
    } else {
      invalidCount++;
      if (seenPhonesThisImport.has(dupKey)) {
        isDuplicate = true;
        duplicateCount++;
      } else {
        seenPhonesThisImport.add(dupKey);
      }
    }

    rowsToInsert.push({
      batch_id: batchId,
      owner_user_id: params.ownerUserId,
      workspace_id: params.workspaceId,
      source_type: c.source_type,
      source_session_id: c.source_session_id || null,
      source_batch_id: c.source_batch_id || null,
      source_filename: c.source_filename || null,
      source_record_id: c.source_record_id || null,
      source_row_number: c.source_row_number || null,
      business_name: c.business_name ? String(c.business_name).slice(0, 260) : null,
      business_category: c.business_category ? String(c.business_category).slice(0, 180) : null,
      country: c.country ? String(c.country).slice(0, 120) : null,
      country_iso: norm.countryIso,
      location: c.location ? String(c.location).slice(0, 240) : null,
      google_maps_url: c.google_maps_url || null,
      linkedin_profile_url: c.linkedin_profile_url || null,
      website: c.website || null,
      business_email: c.business_email || null,
      original_phone: rawPhone.slice(0, 100),
      normalized_phone: norm.normalizedE164,
      phone_digits: norm.phoneDigits,
      wa_me_link: norm.waMeLink,
      numbering_valid: norm.valid,
      number_validation_error: norm.error,
      is_duplicate: isDuplicate,
      duplicate_of_record_id: duplicateOfRecordId,
      duplicate_group_key: dupKey,
      whatsapp_status: norm.valid ? "PENDING" : "INVALID_NUMBER",
      job_status: norm.valid ? "PENDING" : "COMPLETED",
      confidence_classification: norm.valid ? "QUEUED" : "NUMBERING_INVALID",
      error_details: norm.valid ? null : norm.error,
      verified_at: norm.valid ? null : new Date().toISOString(),
    });
  }

  // Chunked JSONB bulk insert (safe up to 30,000+ rows)
  const CHUNK_SIZE = 450;
  for (let i = 0; i < rowsToInsert.length; i += CHUNK_SIZE) {
    const chunk = rowsToInsert.slice(i, i + CHUNK_SIZE);
    await sql.query(
      `INSERT INTO wa_verification_records (
         batch_id, owner_user_id, workspace_id, source_type,
         source_session_id, source_batch_id, source_filename, source_record_id, source_row_number,
         business_name, business_category, country, country_iso, location,
         google_maps_url, linkedin_profile_url, website, business_email,
         original_phone, normalized_phone, phone_digits, wa_me_link,
         numbering_valid, number_validation_error, is_duplicate, duplicate_of_record_id, duplicate_group_key,
         whatsapp_status, job_status, confidence_classification, error_details, verified_at
       )
       SELECT
         x.batch_id, x.owner_user_id, x.workspace_id, x.source_type,
         x.source_session_id, x.source_batch_id, x.source_filename, x.source_record_id, x.source_row_number,
         x.business_name, x.business_category, x.country, x.country_iso, x.location,
         x.google_maps_url, x.linkedin_profile_url, x.website, x.business_email,
         x.original_phone, x.normalized_phone, x.phone_digits, x.wa_me_link,
         x.numbering_valid, x.number_validation_error, x.is_duplicate, x.duplicate_of_record_id, x.duplicate_group_key,
         x.whatsapp_status, x.job_status, x.confidence_classification, x.error_details, x.verified_at::timestamptz
       FROM jsonb_to_recordset($1::jsonb) AS x(
         batch_id text,
         owner_user_id integer,
         workspace_id integer,
         source_type text,
         source_session_id text,
         source_batch_id text,
         source_filename text,
         source_record_id text,
         source_row_number integer,
         business_name text,
         business_category text,
         country text,
         country_iso text,
         location text,
         google_maps_url text,
         linkedin_profile_url text,
         website text,
         business_email text,
         original_phone text,
         normalized_phone text,
         phone_digits text,
         wa_me_link text,
         numbering_valid boolean,
         number_validation_error text,
         is_duplicate boolean,
         duplicate_of_record_id bigint,
         duplicate_group_key text,
         whatsapp_status text,
         job_status text,
         confidence_classification text,
         error_details text,
         verified_at text
       )`,
      [JSON.stringify(chunk)]
    );
  }

  // Link in-batch duplicates that share the same normalized_phone to the earliest record in that batch
  if (rowsToInsert.length > 0) {
    await sql
      .query(
        `WITH firsts AS (
           SELECT DISTINCT ON (normalized_phone) normalized_phone, id
           FROM wa_verification_records
           WHERE batch_id = $1 AND normalized_phone IS NOT NULL
           ORDER BY normalized_phone, id ASC
         )
         UPDATE wa_verification_records r
         SET duplicate_of_record_id = f.id
         FROM firsts f
         WHERE r.batch_id = $1
           AND r.is_duplicate = TRUE
           AND r.duplicate_of_record_id IS NULL
           AND r.normalized_phone = f.normalized_phone
           AND r.id != f.id`,
        [batchId]
      )
      .catch(() => {});
  }

  const batch = await recomputeWaBatchStats(sql, batchId);
  await logWaVerificationEvent(sql, {
    batchId,
    ownerUserId: params.ownerUserId,
    eventType: "BATCH_IMPORT",
    status: "SUCCESS",
    message: `Imported ${rowsToInsert.length} record(s) from ${params.sourceType} (${validNormalizedCount} valid E.164, ${invalidCount} invalid/ambiguous, ${duplicateCount} duplicates, ${skippedAlreadyImportedCount} already-imported skipped).`,
    meta: {
      source_type: params.sourceType,
      inserted: rowsToInsert.length,
      skipped: skippedAlreadyImportedCount,
      valid: validNormalizedCount,
      invalid: invalidCount,
      duplicates: duplicateCount,
    },
  });

  return {
    batch,
    insertedCount: rowsToInsert.length,
    skippedAlreadyImportedCount,
    validNormalizedCount,
    invalidCount,
    duplicateWithinAndCrossCount: duplicateCount,
  };
}
