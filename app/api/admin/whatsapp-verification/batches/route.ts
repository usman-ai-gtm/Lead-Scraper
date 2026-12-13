import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import {
  verifyStrictWhatsAppOwner,
  getWaVerifySql,
  getOrInitWaWorkerStatus,
  issueWaWorkerToken,
  recomputeWaBatchStats,
  logWaVerificationEvent,
} from "@/lib/whatsapp-verify-auth";
import {
  parseManualPhoneInput,
  parseUploadedPhoneSpreadsheet,
} from "@/lib/whatsapp-verify-phone";
import { listWaProvidersStatus } from "@/lib/whatsapp-verify-providers";
import { createOrAppendWaBatchRecords, IncomingWaRecordCandidate } from "@/lib/whatsapp-verify-importer";
import {
  getOwnerPlatformSettings,
  updateOwnerPlatformSettings,
  DEFAULT_LOCAL_WORKER_DIR,
} from "@/lib/platform-settings-db";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB upload safety guard

function buildRecordFilterWhere(batchId: string, ownerUserId: number, sp: URLSearchParams) {
  const clauses: string[] = ["batch_id = $1", "owner_user_id = $2"];
  const values: any[] = [batchId, ownerUserId];
  let idx = 3;

  const statusesRaw = (sp.get("statuses") || "").trim();
  if (statusesRaw) {
    const allowed = new Set([
      "WHATSAPP_AVAILABLE",
      "WHATSAPP_NOT_AVAILABLE",
      "INVALID_NUMBER",
      "UNKNOWN",
      "VERIFICATION_FAILED",
      "PENDING",
    ]);
    const list = statusesRaw
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter((s) => allowed.has(s));
    if (list.length > 0) {
      clauses.push(`whatsapp_status = ANY($${idx}::text[])`);
      values.push(list);
      idx++;
    }
  }

  const country = (sp.get("country") || "").trim();
  if (country) {
    clauses.push(`(LOWER(COALESCE(country,'')) = LOWER($${idx}) OR UPPER(COALESCE(country_iso,'')) = UPPER($${idx}))`);
    values.push(country);
    idx++;
  }

  const category = (sp.get("business_category") || "").trim();
  if (category) {
    clauses.push(`LOWER(COALESCE(business_category,'')) = LOWER($${idx})`);
    values.push(category);
    idx++;
  }

  const sourceType = (sp.get("source_type") || "").trim();
  if (sourceType) {
    clauses.push(`source_type = $${idx}`);
    values.push(sourceType);
    idx++;
  }

  const sourceSession = (sp.get("source_session_id") || "").trim();
  if (sourceSession) {
    clauses.push(`source_session_id = $${idx}`);
    values.push(sourceSession);
    idx++;
  }

  const sourceFileOrBatch = (sp.get("source_file") || "").trim();
  if (sourceFileOrBatch) {
    clauses.push(`(COALESCE(source_filename,'') = $${idx} OR COALESCE(source_batch_id,'') = $${idx})`);
    values.push(sourceFileOrBatch);
    idx++;
  }

  const dateFrom = (sp.get("date_from") || "").trim();
  if (dateFrom) {
    clauses.push(`verified_at >= $${idx}::date`);
    values.push(dateFrom);
    idx++;
  }

  const dateTo = (sp.get("date_to") || "").trim();
  if (dateTo) {
    clauses.push(`verified_at < ($${idx}::date + INTERVAL '1 day')`);
    values.push(dateTo);
    idx++;
  }

  const search = (sp.get("search") || "").trim();
  if (search) {
    clauses.push(
      `(COALESCE(business_name,'') ILIKE $${idx} OR COALESCE(original_phone,'') ILIKE $${idx} OR COALESCE(normalized_phone,'') ILIKE $${idx} OR COALESCE(location,'') ILIKE $${idx} OR COALESCE(website,'') ILIKE $${idx})`
    );
    values.push(`%${search}%`);
    idx++;
  }

  const dupMode = (sp.get("duplicate_mode") || "ALL").toUpperCase();
  if (dupMode === "UNIQUE_ONLY") {
    clauses.push("is_duplicate = FALSE");
  } else if (dupMode === "DUPLICATES_ONLY") {
    clauses.push("is_duplicate = TRUE");
  }

  return { whereSql: clauses.join(" AND "), values, nextIdx: idx };
}

export async function GET(req: Request) {
  noStore();
  const auth = await verifyStrictWhatsAppOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getWaVerifySql()!;
  const ownerId = auth.ownerUser.id;
  const url = new URL(req.url);
  const sp = url.searchParams;
  const batchIdParam = sp.get("batch_id");
  const page = Math.max(1, Number(sp.get("page") || 1));
  const limit = Math.max(10, Math.min(100, Number(sp.get("limit") || 40)));
  const offset = (page - 1) * limit;

  const [
    batches,
    workerStatus,
    platformSettings,
    providers,
    mapsSessionsRaw,
    enrichBatchesRaw,
    leadsCountRows,
    recentTests,
  ] = await Promise.all([
    sql.query(
      "SELECT * FROM wa_verification_batches WHERE owner_user_id = $1 ORDER BY created_at DESC LIMIT 50",
      [ownerId]
    ),
    getOrInitWaWorkerStatus(sql, ownerId),
    getOwnerPlatformSettings().catch(() => null),
    listWaProvidersStatus(),
    sql
      .query(
        `SELECT s.id, s.name, s.status, s.total_keywords, s.total_urls_saved, s.created_at,
                (SELECT COUNT(DISTINCT m.id)::int
                 FROM maps_keyword_urls m
                 INNER JOIN enrichment_items e ON e.normalized_url_key = m.normalized_key
                 WHERE m.session_id = s.id
                   AND (NULLIF(TRIM(COALESCE(e.phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(e.normalized_phone,'')),'') IS NOT NULL)) AS enriched_phones_count
         FROM maps_keyword_sessions s
         WHERE s.owner_user_id = $1
         ORDER BY s.created_at DESC
         LIMIT 25`,
        [ownerId]
      )
      .catch(() => []),
    sql
      .query(
        `SELECT id, name, status, total_valid_urls, total_processed, with_phone, created_at
         FROM enrichment_batches
         WHERE owner_user_id = $1
         ORDER BY created_at DESC
         LIMIT 25`,
        [ownerId]
      )
      .catch(() => []),
    sql
      .query(
        `SELECT COUNT(*)::int AS total_leads,
                COUNT(*) FILTER (WHERE NULLIF(TRIM(COALESCE(phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(normalized_phone,'')),'') IS NOT NULL)::int AS leads_with_phone
         FROM leads
         WHERE workspace_id = $1`,
        [auth.workspaceId || 5]
      )
      .catch(() => [{ total_leads: 0, leads_with_phone: 0 }]),
    sql
      .query(
        `SELECT * FROM wa_single_number_tests
         WHERE owner_user_id = $1
         ORDER BY tested_at DESC LIMIT 12`,
        [ownerId]
      )
      .catch(() => []),
  ]);

  const targetBatchId = batchIdParam || batches?.[0]?.id || null;
  let activeBatch: any = null;
  let records: any[] = [];
  let totalMatching = 0;
  let logs: any[] = [];
  let facets: any = {
    countries: [],
    categories: [],
    sources: [],
    sessions: [],
    files: [],
  };
  let metrics: any = {
    speed_per_min: null,
    eta_seconds: null,
  };

  if (targetBatchId) {
    activeBatch = (batches || []).find((b: any) => b.id === targetBatchId) || null;
    if (!activeBatch) {
      return NextResponse.json({ detail: "Verification batch not found" }, { status: 404 });
    }

    const { whereSql, values, nextIdx } = buildRecordFilterWhere(targetBatchId, ownerId, sp);

    const [countRes, recRows, logRows, countryFacets, catFacets, srcFacets] = await Promise.all([
      sql.query(`SELECT COUNT(*)::int AS cnt FROM wa_verification_records WHERE ${whereSql}`, values),
      sql.query(
        `SELECT r.*,
                (SELECT COUNT(*)::int FROM wa_verification_records x
                 WHERE x.owner_user_id = r.owner_user_id
                   AND r.duplicate_group_key IS NOT NULL
                   AND x.duplicate_group_key = r.duplicate_group_key) AS associated_business_count
         FROM wa_verification_records r
         WHERE ${whereSql}
         ORDER BY r.id ASC
         LIMIT $${nextIdx} OFFSET $${nextIdx + 1}`,
        [...values, limit, offset]
      ),
      sql.query(
        "SELECT * FROM wa_verification_logs WHERE batch_id = $1 AND owner_user_id = $2 ORDER BY id DESC LIMIT 40",
        [targetBatchId, ownerId]
      ),
      sql.query(
        `SELECT DISTINCT COALESCE(NULLIF(country,''), country_iso) AS val
         FROM wa_verification_records
         WHERE batch_id = $1 AND owner_user_id = $2 AND COALESCE(NULLIF(country,''), country_iso) IS NOT NULL
         ORDER BY val ASC LIMIT 80`,
        [targetBatchId, ownerId]
      ),
      sql.query(
        `SELECT DISTINCT business_category AS val
         FROM wa_verification_records
         WHERE batch_id = $1 AND owner_user_id = $2 AND business_category IS NOT NULL AND business_category != ''
         ORDER BY val ASC LIMIT 80`,
        [targetBatchId, ownerId]
      ),
      sql.query(
        `SELECT DISTINCT source_type, source_session_id, source_filename, source_batch_id
         FROM wa_verification_records
         WHERE batch_id = $1 AND owner_user_id = $2`,
        [targetBatchId, ownerId]
      ),
    ]);

    totalMatching = Number(countRes?.[0]?.cnt || 0);
    records = recRows || [];
    logs = logRows || [];

    const sessionsSet = new Set<string>();
    const filesSet = new Set<string>();
    const sourcesSet = new Set<string>();
    for (const s of srcFacets || []) {
      if (s.source_type) sourcesSet.add(s.source_type);
      if (s.source_session_id) sessionsSet.add(s.source_session_id);
      if (s.source_filename) filesSet.add(s.source_filename);
      else if (s.source_batch_id) filesSet.add(s.source_batch_id);
    }

    facets = {
      countries: (countryFacets || []).map((r: any) => r.val),
      categories: (catFacets || []).map((r: any) => r.val),
      sources: Array.from(sourcesSet),
      sessions: Array.from(sessionsSet),
      files: Array.from(filesSet),
    };

    // Real measurable speed & ETA ONLY (never invented!)
    const runProcessed = Number(activeBatch.run_processed_count || 0);
    const runStarted = activeBatch.run_started_at ? new Date(activeBatch.run_started_at).getTime() : 0;
    if (activeBatch.status === "RUNNING" && runProcessed >= 1 && runStarted > 0) {
      const elapsedSec = (Date.now() - runStarted) / 1000;
      if (elapsedSec >= 3) {
        const ratePerMin = (runProcessed / elapsedSec) * 60;
        const remaining = Number(activeBatch.pending_count || 0);
        metrics = {
          speed_per_min: Math.round(ratePerMin * 10) / 10,
          eta_seconds: ratePerMin > 0 && remaining > 0 ? Math.round((remaining / ratePerMin) * 60) : null,
        };
      }
    }
  } else {
    logs = await sql
      .query("SELECT * FROM wa_verification_logs WHERE owner_user_id = $1 ORDER BY id DESC LIMIT 30", [ownerId])
      .catch(() => []);
  }

  return NextResponse.json({
    batches: batches || [],
    active_batch: activeBatch,
    metrics,
    records,
    pagination: {
      page,
      limit,
      total_matching: totalMatching,
      total_pages: Math.max(1, Math.ceil(totalMatching / limit)),
    },
    facets,
    logs,
    worker_status: workerStatus,
    worker_token: issueWaWorkerToken(auth.ownerUser, Number(workerStatus.token_version || 1)),
    local_worker_dir: platformSettings?.localWorkerDir || DEFAULT_LOCAL_WORKER_DIR,
    providers,
    sources_catalog: {
      maps_sessions: mapsSessionsRaw || [],
      enrichment_batches: enrichBatchesRaw || [],
      leads_summary: leadsCountRows?.[0] || { total_leads: 0, leads_with_phone: 0 },
    },
    recent_single_tests: recentTests || [],
  });
}

export async function POST(req: Request) {
  const auth = await verifyStrictWhatsAppOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getWaVerifySql()!;
  const ownerId = auth.ownerUser.id;
  const workspaceId = auth.workspaceId || 5;
  const contentType = req.headers.get("content-type") || "";

  // Handle Multipart XLSX/XLS/CSV Preview & Import
  if (contentType.includes("multipart/form-data")) {
    const fd = await req.formData().catch(() => null);
    if (!fd) return NextResponse.json({ detail: "Invalid multipart form data" }, { status: 400 });

    const action = String(fd.get("action") || "preview_file");
    const file = fd.get("file") as File | null;
    if (!file) return NextResponse.json({ detail: "Please attach an XLSX, XLS, or CSV file." }, { status: 400 });
    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { detail: `File exceeds maximum allowed size of ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.` },
        { status: 413 }
      );
    }

    const buf = Buffer.from(await file.arrayBuffer());
    const mappingRaw = fd.get("column_mapping") ? String(fd.get("column_mapping")) : "";
    let columnOverride: any = undefined;
    if (mappingRaw) {
      try {
        columnOverride = JSON.parse(mappingRaw);
      } catch {}
    }
    const explicitCountry = fd.get("default_country") ? String(fd.get("default_country")).trim() : null;
    const parsed = parseUploadedPhoneSpreadsheet(buf, file.name, columnOverride, explicitCountry);
    if (!parsed.ok) {
      return NextResponse.json({ detail: parsed.error || "Failed to parse spreadsheet" }, { status: 400 });
    }

    if (action === "preview_file") {
      return NextResponse.json({
        preview: {
          filename: file.name,
          file_format: parsed.fileFormat,
          analysis: parsed.analysis,
          total_uploaded_rows: parsed.totalUploadedRows,
          rows_with_phone: parsed.rowsWithPhone,
          valid_phone_count: parsed.validPhoneCount,
          invalid_or_ambiguous_count: parsed.invalidOrAmbiguousCount,
          duplicate_phone_count: parsed.duplicatePhoneCount,
          sample_rows: parsed.rows.slice(0, 25),
        },
      });
    }

    if (action === "import_file") {
      if (parsed.analysis.confidence === "uncertain" && !parsed.analysis.mapping.phone) {
        return NextResponse.json(
          { detail: "Phone column could not be detected automatically. Please map the Phone column first." },
          { status: 400 }
        );
      }
      if (parsed.rows.length === 0) {
        return NextResponse.json(
          { detail: "No rows containing a phone number were found using the selected Phone column." },
          { status: 400 }
        );
      }

      const batchName = String(fd.get("batch_name") || "").trim() || `File Import — ${file.name}`;
      const targetBatchId = fd.get("target_batch_id") ? String(fd.get("target_batch_id")).trim() : null;
      const providerKey = String(fd.get("verification_provider") || "e164_numbering_intel").trim();

      const candidates: IncomingWaRecordCandidate[] = parsed.rows.map((r) => ({
        source_type: "FILE_UPLOAD",
        source_filename: file.name,
        source_record_id: `${file.name}:row:${r.sourceRowNumber}`,
        source_row_number: r.sourceRowNumber,
        business_name: r.businessName,
        business_category: r.businessCategory,
        country: r.country,
        location: r.location,
        google_maps_url: r.googleMapsUrl,
        linkedin_profile_url: r.linkedinProfileUrl,
        website: r.website,
        business_email: r.email,
        original_phone: r.originalPhone,
        explicit_country_fallback: explicitCountry,
      }));

      const result = await createOrAppendWaBatchRecords(sql, {
        ownerUserId: ownerId,
        workspaceId,
        targetBatchId,
        batchName,
        sourceType: "FILE_UPLOAD",
        sourceRefId: file.name,
        verificationProvider: providerKey,
        candidates,
        skipExistingSourceIds: false,
      });

      return NextResponse.json({
        imported: true,
        ...result,
      });
    }

    return NextResponse.json({ detail: `Unsupported upload action: ${action}` }, { status: 400 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON body" }, { status: 400 });
  }

  const action = String(body.action || "").trim();

  // Worker Token & Setup Dir
  if (action === "rotate_worker_token") {
    const upd = await sql.query(
      `INSERT INTO wa_verify_worker_status (owner_user_id, token_version, worker_status, last_heartbeat_at)
       VALUES ($1, 2, 'DISCONNECTED', NULL)
       ON CONFLICT (owner_user_id) DO UPDATE SET
         token_version = wa_verify_worker_status.token_version + 1,
         worker_status = 'DISCONNECTED',
         last_heartbeat_at = NULL,
         updated_at = NOW()
       RETURNING *`,
      [ownerId]
    );
    const st = upd[0];
    return NextResponse.json({
      rotated: true,
      worker_status: st,
      worker_token: issueWaWorkerToken(auth.ownerUser, Number(st.token_version)),
    });
  }

  if (action === "save_worker_dir") {
    const actorEmail = String(auth.ownerUser.email || auth.ownerUser.username || "master_owner");
    const updated = await updateOwnerPlatformSettings(
      { local_worker_dir: String(body.local_worker_dir || "").trim() },
      actorEmail
    );
    return NextResponse.json({ saved: true, local_worker_dir: updated.localWorkerDir });
  }

  // Associated Businesses Lookup for shared numbers
  if (action === "associated_businesses") {
    const groupKey = String(body.duplicate_group_key || body.normalized_phone || "").trim();
    if (!groupKey) return NextResponse.json({ records: [] });
    const rows = await sql.query(
      `SELECT id, batch_id, business_name, business_category, country, location,
              original_phone, normalized_phone, whatsapp_status, source_type,
              source_session_id, source_filename, google_maps_url, linkedin_profile_url, website
       FROM wa_verification_records
       WHERE owner_user_id = $1 AND duplicate_group_key = $2
       ORDER BY id ASC LIMIT 100`,
      [ownerId, groupKey]
    );
    return NextResponse.json({ records: rows || [] });
  }

  // Preview Records from Google Maps Session / Enrichment Batch / Saved Leads
  if (action === "preview_maps_source") {
    const sourceKind = String(body.source_kind || "maps_session");
    const sourceId = String(body.source_id || "").trim();
    const search = String(body.search || "").trim();
    const page = Math.max(1, Number(body.page || 1));
    const limit = 80;
    const offset = (page - 1) * limit;

    if (sourceKind === "maps_session") {
      if (!sourceId) return NextResponse.json({ detail: "source_id is required" }, { status: 400 });
      const searchCond = search
        ? `AND (COALESCE(e.business_name, m.business_name, '') ILIKE $2 OR COALESCE(e.normalized_phone, e.phone, '') ILIKE $2 OR COALESCE(m.keyword, '') ILIKE $2)`
        : "";
      const params: any[] = search ? [sourceId, `%${search}%`] : [sourceId];

      const [cntRows, rows, alreadyRows] = await Promise.all([
        sql.query(
          `SELECT COUNT(DISTINCT m.id)::int AS total_with_phone
           FROM maps_keyword_urls m
           INNER JOIN enrichment_items e ON e.normalized_url_key = m.normalized_key
           WHERE m.session_id = $1
             AND (NULLIF(TRIM(COALESCE(e.phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(e.normalized_phone,'')),'') IS NOT NULL)
             ${searchCond}`,
          params
        ),
        sql.query(
          `SELECT DISTINCT ON (m.id)
                  m.id AS maps_url_id, m.session_id, m.keyword, m.full_maps_url, m.country AS maps_country, m.location AS maps_location,
                  e.id AS enrich_item_id, e.business_name, e.business_category, e.phone, e.normalized_phone,
                  e.website, e.email, COALESCE(NULLIF(e.country,''), NULLIF(m.country,'')) AS country,
                  COALESCE(NULLIF(e.city,''), NULLIF(m.location,'')) AS location
           FROM maps_keyword_urls m
           INNER JOIN enrichment_items e ON e.normalized_url_key = m.normalized_key
           WHERE m.session_id = $1
             AND (NULLIF(TRIM(COALESCE(e.phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(e.normalized_phone,'')),'') IS NOT NULL)
             ${searchCond}
           ORDER BY m.id ASC
           LIMIT ${limit} OFFSET ${offset}`,
          params
        ),
        sql.query(
          `SELECT source_record_id FROM wa_verification_records
           WHERE owner_user_id = $1 AND source_type = 'MAPS_RESEARCH' AND source_session_id = $2`,
          [ownerId, sourceId]
        ),
      ]);

      const alreadySet = new Set((alreadyRows || []).map((r: any) => String(r.source_record_id)));
      return NextResponse.json({
        total_available: Number(cntRows?.[0]?.total_with_phone || 0),
        already_imported_count: alreadySet.size,
        records: (rows || []).map((r: any) => ({
          source_record_id: `maps:${r.maps_url_id}`,
          business_name: r.business_name,
          business_category: r.business_category,
          country: r.country,
          location: r.location,
          keyword: r.keyword,
          phone: r.normalized_phone || r.phone,
          website: r.website,
          google_maps_url: r.full_maps_url,
          already_imported: alreadySet.has(`maps:${r.maps_url_id}`),
        })),
      });
    }

    if (sourceKind === "enrichment_batch") {
      if (!sourceId) return NextResponse.json({ detail: "source_id is required" }, { status: 400 });
      const searchCond = search
        ? `AND (COALESCE(business_name,'') ILIKE $2 OR COALESCE(normalized_phone, phone, '') ILIKE $2 OR COALESCE(original_keyword,'') ILIKE $2)`
        : "";
      const params: any[] = search ? [sourceId, `%${search}%`] : [sourceId];
      const [cntRows, rows, alreadyRows] = await Promise.all([
        sql.query(
          `SELECT COUNT(*)::int AS total_with_phone
           FROM enrichment_items
           WHERE batch_id = $1 AND owner_user_id = ${ownerId}
             AND (NULLIF(TRIM(COALESCE(phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(normalized_phone,'')),'') IS NOT NULL)
             ${searchCond}`,
          params
        ),
        sql.query(
          `SELECT id, batch_id, business_name, business_category, phone, normalized_phone, website, email,
                  country, city, state_region, address, google_maps_url, original_keyword
           FROM enrichment_items
           WHERE batch_id = $1 AND owner_user_id = ${ownerId}
             AND (NULLIF(TRIM(COALESCE(phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(normalized_phone,'')),'') IS NOT NULL)
             ${searchCond}
           ORDER BY id ASC
           LIMIT ${limit} OFFSET ${offset}`,
          params
        ),
        sql.query(
          `SELECT source_record_id FROM wa_verification_records
           WHERE owner_user_id = $1 AND source_type = 'ENRICHMENT_BATCH' AND source_batch_id = $2`,
          [ownerId, sourceId]
        ),
      ]);
      const alreadySet = new Set((alreadyRows || []).map((r: any) => String(r.source_record_id)));
      return NextResponse.json({
        total_available: Number(cntRows?.[0]?.total_with_phone || 0),
        already_imported_count: alreadySet.size,
        records: (rows || []).map((r: any) => ({
          source_record_id: `enrich:${r.id}`,
          business_name: r.business_name,
          business_category: r.business_category,
          country: r.country,
          location: [r.city, r.state_region].filter(Boolean).join(", ") || r.address,
          keyword: r.original_keyword,
          phone: r.normalized_phone || r.phone,
          website: r.website,
          google_maps_url: r.google_maps_url,
          already_imported: alreadySet.has(`enrich:${r.id}`),
        })),
      });
    }

    if (sourceKind === "leads_db") {
      const searchCond = search
        ? `AND (COALESCE(business_name,'') ILIKE $2 OR COALESCE(normalized_phone, phone, '') ILIKE $2)`
        : "";
      const params: any[] = search ? [workspaceId, `%${search}%`] : [workspaceId];
      const [cntRows, rows, alreadyRows] = await Promise.all([
        sql.query(
          `SELECT COUNT(*)::int AS total_with_phone
           FROM leads WHERE workspace_id = $1
             AND (NULLIF(TRIM(COALESCE(phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(normalized_phone,'')),'') IS NOT NULL)
             ${searchCond}`,
          params
        ),
        sql.query(
          `SELECT id, business_name, category, industry, country, city, state, phone, normalized_phone, website, email, source_url, linkedin
           FROM leads WHERE workspace_id = $1
             AND (NULLIF(TRIM(COALESCE(phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(normalized_phone,'')),'') IS NOT NULL)
             ${searchCond}
           ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}`,
          params
        ),
        sql.query(
          `SELECT source_record_id FROM wa_verification_records
           WHERE owner_user_id = $1 AND source_type = 'LEADS_DB'`,
          [ownerId]
        ),
      ]);
      const alreadySet = new Set((alreadyRows || []).map((r: any) => String(r.source_record_id)));
      return NextResponse.json({
        total_available: Number(cntRows?.[0]?.total_with_phone || 0),
        already_imported_count: alreadySet.size,
        records: (rows || []).map((r: any) => ({
          source_record_id: `lead:${r.id}`,
          business_name: r.business_name,
          business_category: r.category || r.industry,
          country: r.country,
          location: [r.city, r.state].filter(Boolean).join(", "),
          phone: r.normalized_phone || r.phone,
          website: r.website,
          google_maps_url: r.source_url,
          linkedin_profile_url: r.linkedin,
          already_imported: alreadySet.has(`lead:${r.id}`),
        })),
      });
    }

    return NextResponse.json({ detail: "Unsupported source_kind" }, { status: 400 });
  }

  // Import from Google Maps Research Session / Enrichment Batch / Saved Leads
  if (action === "import_maps_source") {
    const sourceKind = String(body.source_kind || "maps_session");
    const sourceId = String(body.source_id || "").trim();
    const importMode = String(body.import_mode || "ALL").toUpperCase(); // ALL | SELECTED
    const selectedIds: string[] = Array.isArray(body.selected_source_ids)
      ? body.selected_source_ids.map((s: any) => String(s).trim()).filter(Boolean)
      : [];
    const targetBatchId = body.target_batch_id ? String(body.target_batch_id).trim() : null;
    const providerKey = String(body.verification_provider || "e164_numbering_intel").trim();
    const defaultCountry = body.default_country ? String(body.default_country).trim() : null;

    if (importMode === "SELECTED" && selectedIds.length === 0) {
      return NextResponse.json({ detail: "Select at least one record to import." }, { status: 400 });
    }

    let candidates: IncomingWaRecordCandidate[] = [];
    let batchName = String(body.batch_name || "").trim();
    let dbSourceType: any = "MAPS_RESEARCH";

    if (sourceKind === "maps_session") {
      dbSourceType = "MAPS_RESEARCH";
      const sessRows = await sql.query(
        "SELECT id, name FROM maps_keyword_sessions WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
        [sourceId, ownerId]
      );
      if (!sessRows?.length) return NextResponse.json({ detail: "Google Maps session not found" }, { status: 404 });
      if (!batchName) batchName = `Maps Session — ${sessRows[0].name}`;

      let rows: any[] = [];
      if (importMode === "SELECTED") {
        const numericIds = selectedIds
          .map((s) => Number(s.replace(/^maps:/, "")))
          .filter((n) => Number.isFinite(n) && n > 0);
        rows = await sql.query(
          `SELECT DISTINCT ON (m.id)
                  m.id AS maps_url_id, m.session_id, m.full_maps_url,
                  e.business_name, e.business_category, e.phone, e.normalized_phone, e.website, e.email,
                  COALESCE(NULLIF(e.country,''), NULLIF(m.country,'')) AS country,
                  COALESCE(NULLIF(e.city,''), NULLIF(m.location,'')) AS location
           FROM maps_keyword_urls m
           INNER JOIN enrichment_items e ON e.normalized_url_key = m.normalized_key
           WHERE m.session_id = $1 AND m.id = ANY($2::integer[])
             AND (NULLIF(TRIM(COALESCE(e.phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(e.normalized_phone,'')),'') IS NOT NULL)
           ORDER BY m.id ASC`,
          [sourceId, numericIds]
        );
      } else {
        rows = await sql.query(
          `SELECT DISTINCT ON (m.id)
                  m.id AS maps_url_id, m.session_id, m.full_maps_url,
                  e.business_name, e.business_category, e.phone, e.normalized_phone, e.website, e.email,
                  COALESCE(NULLIF(e.country,''), NULLIF(m.country,'')) AS country,
                  COALESCE(NULLIF(e.city,''), NULLIF(m.location,'')) AS location
           FROM maps_keyword_urls m
           INNER JOIN enrichment_items e ON e.normalized_url_key = m.normalized_key
           WHERE m.session_id = $1
             AND (NULLIF(TRIM(COALESCE(e.phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(e.normalized_phone,'')),'') IS NOT NULL)
           ORDER BY m.id ASC`,
          [sourceId]
        );
      }

      candidates = (rows || []).map((r: any) => ({
        source_type: "MAPS_RESEARCH",
        source_session_id: r.session_id,
        source_record_id: `maps:${r.maps_url_id}`,
        business_name: r.business_name,
        business_category: r.business_category,
        country: r.country,
        location: r.location,
        google_maps_url: r.full_maps_url,
        website: r.website,
        business_email: r.email,
        original_phone: r.normalized_phone || r.phone,
        explicit_country_fallback: defaultCountry,
      }));
    } else if (sourceKind === "enrichment_batch") {
      dbSourceType = "ENRICHMENT_BATCH";
      const ebRows = await sql.query(
        "SELECT id, name FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
        [sourceId, ownerId]
      );
      if (!ebRows?.length) return NextResponse.json({ detail: "Enrichment batch not found" }, { status: 404 });
      if (!batchName) batchName = `Enrichment Batch — ${ebRows[0].name}`;

      let rows: any[] = [];
      if (importMode === "SELECTED") {
        const numericIds = selectedIds
          .map((s) => Number(s.replace(/^enrich:/, "")))
          .filter((n) => Number.isFinite(n) && n > 0);
        rows = await sql.query(
          `SELECT id, batch_id, business_name, business_category, phone, normalized_phone, website, email,
                  country, city, state_region, address, google_maps_url, source_row_number
           FROM enrichment_items
           WHERE batch_id = $1 AND owner_user_id = $2 AND id = ANY($3::bigint[])
             AND (NULLIF(TRIM(COALESCE(phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(normalized_phone,'')),'') IS NOT NULL)
           ORDER BY id ASC`,
          [sourceId, ownerId, numericIds]
        );
      } else {
        rows = await sql.query(
          `SELECT id, batch_id, business_name, business_category, phone, normalized_phone, website, email,
                  country, city, state_region, address, google_maps_url, source_row_number
           FROM enrichment_items
           WHERE batch_id = $1 AND owner_user_id = $2
             AND (NULLIF(TRIM(COALESCE(phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(normalized_phone,'')),'') IS NOT NULL)
           ORDER BY id ASC`,
          [sourceId, ownerId]
        );
      }

      candidates = (rows || []).map((r: any) => ({
        source_type: "ENRICHMENT_BATCH",
        source_batch_id: r.batch_id,
        source_record_id: `enrich:${r.id}`,
        source_row_number: r.source_row_number,
        business_name: r.business_name,
        business_category: r.business_category,
        country: r.country,
        location: [r.city, r.state_region].filter(Boolean).join(", ") || r.address,
        google_maps_url: r.google_maps_url,
        website: r.website,
        business_email: r.email,
        original_phone: r.normalized_phone || r.phone,
        explicit_country_fallback: defaultCountry,
      }));
    } else if (sourceKind === "leads_db") {
      dbSourceType = "LEADS_DB";
      if (!batchName) batchName = `Saved Leads Import (${new Date().toISOString().slice(0, 10)})`;
      let rows: any[] = [];
      if (importMode === "SELECTED") {
        const numericIds = selectedIds
          .map((s) => Number(s.replace(/^lead:/, "")))
          .filter((n) => Number.isFinite(n) && n > 0);
        rows = await sql.query(
          `SELECT id, business_name, category, industry, country, city, state, phone, normalized_phone, website, email, source_url, linkedin
           FROM leads WHERE workspace_id = $1 AND id = ANY($2::integer[])
             AND (NULLIF(TRIM(COALESCE(phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(normalized_phone,'')),'') IS NOT NULL)`,
          [workspaceId, numericIds]
        );
      } else {
        rows = await sql.query(
          `SELECT id, business_name, category, industry, country, city, state, phone, normalized_phone, website, email, source_url, linkedin
           FROM leads WHERE workspace_id = $1
             AND (NULLIF(TRIM(COALESCE(phone,'')),'') IS NOT NULL OR NULLIF(TRIM(COALESCE(normalized_phone,'')),'') IS NOT NULL)`,
          [workspaceId]
        );
      }
      candidates = (rows || []).map((r: any) => ({
        source_type: "LEADS_DB",
        source_record_id: `lead:${r.id}`,
        business_name: r.business_name,
        business_category: r.category || r.industry,
        country: r.country,
        location: [r.city, r.state].filter(Boolean).join(", "),
        google_maps_url: r.source_url,
        linkedin_profile_url: r.linkedin,
        website: r.website,
        business_email: r.email,
        original_phone: r.normalized_phone || r.phone,
        explicit_country_fallback: defaultCountry,
      }));
    } else {
      return NextResponse.json({ detail: "Unsupported source_kind" }, { status: 400 });
    }

    if (candidates.length === 0) {
      return NextResponse.json(
        { detail: "No business records with phone numbers were found in the selected source." },
        { status: 400 }
      );
    }

    const res = await createOrAppendWaBatchRecords(sql, {
      ownerUserId: ownerId,
      workspaceId,
      targetBatchId,
      batchName,
      sourceType: dbSourceType,
      sourceRefId: sourceId || null,
      verificationProvider: providerKey,
      candidates,
      skipExistingSourceIds: body.skip_existing !== false,
    });

    return NextResponse.json({ imported: true, ...res });
  }

  // Import Manual Pasted Phone Numbers
  if (action === "import_manual") {
    const rawNumbers = String(body.raw_numbers || "").trim();
    if (!rawNumbers) {
      return NextResponse.json({ detail: "Paste at least one phone number." }, { status: 400 });
    }
    const explicitCountry = body.country ? String(body.country).trim() : null;
    const parsed = parseManualPhoneInput(rawNumbers, explicitCountry);
    if (parsed.length === 0) {
      return NextResponse.json({ detail: "No phone lines detected." }, { status: 400 });
    }

    const targetBatchId = body.target_batch_id ? String(body.target_batch_id).trim() : null;
    const batchName =
      String(body.batch_name || "").trim() || `Manual Numbers (${parsed.length}) — ${new Date().toISOString().slice(0, 10)}`;
    const providerKey = String(body.verification_provider || "e164_numbering_intel").trim();

    const candidates: IncomingWaRecordCandidate[] = parsed.map((p, idx) => ({
      source_type: "MANUAL",
      source_row_number: idx + 1,
      country: explicitCountry || p.countryIso || null,
      original_phone: p.originalPhone,
      explicit_country_fallback: explicitCountry,
    }));

    const res = await createOrAppendWaBatchRecords(sql, {
      ownerUserId: ownerId,
      workspaceId,
      targetBatchId,
      batchName,
      sourceType: "MANUAL",
      verificationProvider: providerKey,
      candidates,
      skipExistingSourceIds: false,
    });

    return NextResponse.json({ imported: true, ...res });
  }

  // Batch Execution Controls & Config
  const batchId = String(body.batch_id || "").trim();
  if (!batchId) return NextResponse.json({ detail: "batch_id is required" }, { status: 400 });

  const batchRows = await sql.query(
    "SELECT * FROM wa_verification_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [batchId, ownerId]
  );
  if (!batchRows?.length) return NextResponse.json({ detail: "Verification batch not found" }, { status: 404 });

  if (action === "update_settings") {
    const batchSize = Math.max(1, Math.min(25, Number(body.batch_size || batchRows[0].batch_size || 10)));
    const conc = Math.max(1, Math.min(5, Number(body.concurrency_limit || batchRows[0].concurrency_limit || 2)));
    const delayMs = Math.max(150, Math.min(10000, Number(body.request_delay_ms || batchRows[0].request_delay_ms || 600)));
    const providerKey = String(body.verification_provider || batchRows[0].verification_provider || "e164_numbering_intel");

    const upd = await sql.query(
      `UPDATE wa_verification_batches
       SET batch_size = $2, concurrency_limit = $3, request_delay_ms = $4, verification_provider = $5, updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $6 RETURNING *`,
      [batchId, batchSize, conc, delayMs, providerKey, ownerId]
    );
    await logWaVerificationEvent(sql, {
      batchId,
      ownerUserId: ownerId,
      eventType: "SETTINGS_UPDATED",
      status: "INFO",
      provider: providerKey,
      message: `Updated processing config: batch_size=${batchSize}, concurrency=${conc}, delay=${delayMs}ms, provider=${providerKey}.`,
    });
    return NextResponse.json({ batch: upd[0] });
  }

  if (action === "start" || action === "resume" || action === "verify_all_pending") {
    const providerKey = body.verification_provider ? String(body.verification_provider) : batchRows[0].verification_provider;
    await sql.query(
      `UPDATE wa_verification_records
       SET job_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL, updated_at = NOW()
       WHERE batch_id = $1 AND owner_user_id = $2 AND job_status = 'PROCESSING'`,
      [batchId, ownerId]
    );
    await sql.query(
      `UPDATE wa_verification_batches
       SET status = 'RUNNING',
           verification_provider = $2,
           run_started_at = NOW(),
           run_processed_count = 0,
           paused_at = NULL,
           checkpoint_json = jsonb_set(COALESCE(checkpoint_json,'{}'::jsonb), '{selected_only}', 'false'::jsonb),
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $3`,
      [batchId, providerKey, ownerId]
    );
    const updated = await recomputeWaBatchStats(sql, batchId);
    await logWaVerificationEvent(sql, {
      batchId,
      ownerUserId: ownerId,
      eventType: `BATCH_${action.toUpperCase()}`,
      status: "INFO",
      provider: providerKey,
      message: `Verification batch queued for local worker execution (${action}).`,
    });
    return NextResponse.json({ batch: updated });
  }

  if (action === "verify_selected") {
    const recIds: number[] = Array.isArray(body.record_ids)
      ? body.record_ids.map((n: any) => Number(n)).filter((n: number) => Number.isFinite(n) && n > 0)
      : [];
    if (recIds.length === 0) {
      return NextResponse.json({ detail: "Select at least one record for Verify Selected." }, { status: 400 });
    }
    await sql.query(
      `UPDATE wa_verification_records
       SET job_status = 'QUEUED', whatsapp_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL, updated_at = NOW()
       WHERE batch_id = $1 AND owner_user_id = $2 AND id = ANY($3::bigint[])`,
      [batchId, ownerId, recIds]
    );
    await sql.query(
      `UPDATE wa_verification_batches
       SET status = 'RUNNING',
           run_started_at = NOW(),
           run_processed_count = 0,
           paused_at = NULL,
           checkpoint_json = jsonb_set(COALESCE(checkpoint_json,'{}'::jsonb), '{selected_only}', 'true'::jsonb),
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $2`,
      [batchId, ownerId]
    );
    const updated = await recomputeWaBatchStats(sql, batchId);
    await logWaVerificationEvent(sql, {
      batchId,
      ownerUserId: ownerId,
      eventType: "VERIFY_SELECTED",
      status: "INFO",
      message: `Queued ${recIds.length} selected record(s) for targeted verification.`,
    });
    return NextResponse.json({ batch: updated });
  }

  if (action === "pause") {
    await sql.query(
      `UPDATE wa_verification_batches SET status = 'PAUSED', paused_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $2`,
      [batchId, ownerId]
    );
    await sql.query(
      `UPDATE wa_verification_records
       SET job_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL
       WHERE batch_id = $1 AND job_status = 'PROCESSING'`,
      [batchId]
    );
    const updated = await recomputeWaBatchStats(sql, batchId);
    await logWaVerificationEvent(sql, {
      batchId,
      ownerUserId: ownerId,
      eventType: "BATCH_PAUSED",
      status: "WARN",
      message: "Master Owner paused batch processing safely at current checkpoint.",
    });
    return NextResponse.json({ batch: updated });
  }

  if (action === "stop") {
    await sql.query(
      `UPDATE wa_verification_batches SET status = 'STOPPED', updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $2`,
      [batchId, ownerId]
    );
    await sql.query(
      `UPDATE wa_verification_records
       SET job_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL
       WHERE batch_id = $1 AND job_status IN ('PROCESSING', 'QUEUED')`,
      [batchId]
    );
    const updated = await recomputeWaBatchStats(sql, batchId);
    await logWaVerificationEvent(sql, {
      batchId,
      ownerUserId: ownerId,
      eventType: "BATCH_STOPPED",
      status: "WARN",
      message: "Batch stopped by Master Owner; incomplete records remain safely pending for later resumption.",
    });
    return NextResponse.json({ batch: updated });
  }

  if (action === "retry_failed" || action === "retry_unknown") {
    const targetStatus = action === "retry_failed" ? "VERIFICATION_FAILED" : "UNKNOWN";
    const updRows = await sql.query(
      `UPDATE wa_verification_records
       SET job_status = 'QUEUED', whatsapp_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL, updated_at = NOW()
       WHERE batch_id = $1 AND owner_user_id = $2 AND whatsapp_status = $3
       RETURNING id`,
      [batchId, ownerId, targetStatus]
    );
    if (!updRows?.length) {
      return NextResponse.json({ detail: `No ${targetStatus} records to retry in this batch.` }, { status: 400 });
    }
    await sql.query(
      `UPDATE wa_verification_batches
       SET status = 'RUNNING',
           run_started_at = NOW(),
           run_processed_count = 0,
           paused_at = NULL,
           checkpoint_json = jsonb_set(COALESCE(checkpoint_json,'{}'::jsonb), '{selected_only}', 'true'::jsonb),
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $2`,
      [batchId, ownerId]
    );
    const updated = await recomputeWaBatchStats(sql, batchId);
    await logWaVerificationEvent(sql, {
      batchId,
      ownerUserId: ownerId,
      eventType: action.toUpperCase(),
      status: "INFO",
      message: `Re-queued ${updRows.length} ${targetStatus} record(s) for verification.`,
    });
    return NextResponse.json({ batch: updated });
  }

  if (action === "delete_batch") {
    await sql.query("DELETE FROM wa_verification_batches WHERE id = $1 AND owner_user_id = $2", [batchId, ownerId]);
    return NextResponse.json({ deleted: true });
  }

  return NextResponse.json({ detail: `Unsupported action: ${action}` }, { status: 400 });
}
