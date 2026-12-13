import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import crypto from "node:crypto";
import { verifyStrictLinkedInOwner, getLinkedInSql } from "@/lib/linkedin-auth";
import {
  LINKEDIN_COMPLIANCE_NOTICE,
  parseLinkedInProfileImportBuffer,
  enrichLinkedInProfileFromAuthorizedSources,
} from "@/lib/linkedin-core";
import {
  LINKEDIN_ENRICHMENT_FILTERS,
  normalizeLinkedInFilterKey,
  getLinkedInFilterWhereSql,
  getLinkedInBatchFilterCounts,
} from "@/lib/linkedin-filters";
import { cleanDomain } from "@/lib/enrichment-website-researcher";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

async function recomputeEnrichmentBatchStats(sql: any, batchId: string) {
  const [aggRows, bRows] = await Promise.all([
    sql.query(
      `SELECT
         COUNT(*)::int AS total_profiles,
         COUNT(*) FILTER (WHERE job_status IN ('COMPLETED','FAILED','SKIPPED'))::int AS processed_profiles,
         COUNT(*) FILTER (WHERE job_status IN ('PENDING','PROCESSING'))::int AS pending_or_proc,
         COUNT(*) FILTER (WHERE job_status = 'PROCESSING')::int AS processing_cnt,
         COUNT(*) FILTER (WHERE job_status = 'PENDING')::int AS pending_cnt,
         COUNT(*) FILTER (WHERE enrichment_level = 'FULL')::int AS fully_enriched,
         COUNT(*) FILTER (WHERE enrichment_level = 'PARTIAL')::int AS partially_enriched,
         COUNT(*) FILTER (WHERE job_status = 'FAILED' OR enrichment_level = 'FAILED')::int AS failed_profiles,
         COUNT(*) FILTER (WHERE has_email = TRUE)::int AS with_email,
         COUNT(*) FILTER (WHERE email_verification_status = 'Valid')::int AS with_verified_email,
         COUNT(*) FILTER (WHERE has_website = TRUE)::int AS with_website,
         COUNT(*) FILTER (WHERE has_company = TRUE)::int AS with_company,
         COUNT(*) FILTER (WHERE has_job_title = TRUE)::int AS with_title,
         COUNT(*) FILTER (WHERE has_location = TRUE)::int AS with_location
       FROM linkedin_enrichment_items
       WHERE batch_id = $1`,
      [batchId]
    ),
    sql.query("SELECT status FROM linkedin_enrichment_batches WHERE id = $1 LIMIT 1", [batchId]),
  ]);

  const a = aggRows?.[0] || {};
  const curStatus = String(bRows?.[0]?.status || "READY");
  let nextStatus = curStatus;

  if (!["PAUSED", "STOPPED"].includes(curStatus)) {
    const total = Number(a.total_profiles || 0);
    const pendingCnt = Number(a.pending_cnt || 0);
    const procCnt = Number(a.processing_cnt || 0);
    const failed = Number(a.failed_profiles || 0);
    const succeeded = Number(a.fully_enriched || 0) + Number(a.partially_enriched || 0);

    if (procCnt > 0) {
      nextStatus = "RUNNING";
    } else if (pendingCnt > 0 && succeeded + failed > 0) {
      nextStatus = curStatus === "RUNNING" ? "RUNNING" : "READY";
    } else if (pendingCnt > 0) {
      nextStatus = "READY";
    } else if (total > 0 && pendingCnt === 0 && procCnt === 0) {
      nextStatus = failed > 0 && succeeded === 0 ? "ERROR" : failed > 0 ? "COMPLETED_WITH_ERRORS" : "COMPLETED";
    }
  }

  const upd = await sql.query(
    `UPDATE linkedin_enrichment_batches
     SET status = $2,
         total_profiles = $3,
         processed_profiles = $4,
         pending_profiles = $5,
         fully_enriched = $6,
         partially_enriched = $7,
         failed_profiles = $8,
         with_email = $9,
         with_verified_email = $10,
         with_website = $11,
         with_company = $12,
         with_title = $13,
         with_location = $14,
         completed_at = CASE WHEN $2 IN ('COMPLETED','COMPLETED_WITH_ERRORS','ERROR','STOPPED') THEN COALESCE(completed_at, NOW()) ELSE NULL END,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      batchId,
      nextStatus,
      Number(a.total_profiles || 0),
      Number(a.processed_profiles || 0),
      Number(a.pending_cnt || 0),
      Number(a.fully_enriched || 0),
      Number(a.partially_enriched || 0),
      Number(a.failed_profiles || 0),
      Number(a.with_email || 0),
      Number(a.with_verified_email || 0),
      Number(a.with_website || 0),
      Number(a.with_company || 0),
      Number(a.with_title || 0),
      Number(a.with_location || 0),
    ]
  );
  return upd?.[0] || null;
}

async function getEnrichmentProviderStatus(sql: any) {
  const rows = await sql
    .query(
      `SELECT provider_key, provider_name, is_enabled, health_status,
              (api_key_encrypted IS NOT NULL AND api_key_encrypted != '') AS has_db_key
       FROM owner_provider_credentials
       WHERE provider_key IN ('serpapi','serper','tavily','exa','firecrawl','hunter','zerobounce','neverbounce','apollo','pdl')`
    )
    .catch(() => []);
  const envMap: Record<string, string> = {
    serpapi: "SERPAPI_API_KEY",
    serper: "SERPER_API_KEY",
    tavily: "TAVILY_API_KEY",
    exa: "EXA_API_KEY",
    firecrawl: "FIRECRAWL_API_KEY",
    hunter: "HUNTER_API_KEY",
    zerobounce: "ZEROBOUNCE_API_KEY",
    neverbounce: "NEVERBOUNCE_API_KEY",
    apollo: "APOLLO_API_KEY",
    pdl: "PDL_API_KEY",
  };
  return Object.keys(envMap).map((k) => {
    const row = (rows || []).find((r: any) => r.provider_key === k);
    const hasEnv = Boolean(process.env[envMap[k]] && String(process.env[envMap[k]]).trim().length > 5);
    return {
      provider_key: k,
      provider_name: row?.provider_name || k.toUpperCase(),
      configured: Boolean(row?.has_db_key || hasEnv),
      health_status: row?.health_status || (hasEnv ? "ENV_CONFIGURED" : "NOT_CONFIGURED"),
    };
  });
}

async function processLinkedInEnrichmentBatch(
  sql: any,
  batch: any,
  ownerId: number,
  wsId: number,
  maxItems = 3
) {
  const batchId = batch.id;
  const workerId = `linkedin-enrich-worker-${ownerId}`;
  const take = Math.max(1, Math.min(6, Number(maxItems || batch.batch_size || 3)));

  await sql
    .query(
      `INSERT INTO automation_worker_heartbeats (
         worker_id, worker_kind, workspace_id, status, current_job_id, concurrency, capabilities_json, last_heartbeat_at, updated_at
       ) VALUES ($1, 'LINKEDIN_ENRICHMENT', $2, 'PROCESSING', $3, $4, '{"linkedin_profile_enrichment":true}'::jsonb, NOW(), NOW())
       ON CONFLICT (worker_id) DO UPDATE SET
         status = EXCLUDED.status,
         current_job_id = EXCLUDED.current_job_id,
         last_heartbeat_at = NOW(),
         updated_at = NOW()`,
      [workerId, wsId, batchId, take]
    )
    .catch(() => {});

  // Recover abandoned PROCESSING locks older than 3 minutes safely
  await sql
    .query(
      `UPDATE linkedin_enrichment_items
       SET job_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL, updated_at = NOW()
       WHERE batch_id = $1 AND job_status = 'PROCESSING' AND locked_at < NOW() - INTERVAL '3 minutes'`,
      [batchId]
    )
    .catch(() => {});

  const processed: any[] = [];
  for (let i = 0; i < take; i++) {
    const statusRow = await sql.query("SELECT status FROM linkedin_enrichment_batches WHERE id = $1 LIMIT 1", [batchId]);
    if (["PAUSED", "STOPPED"].includes(String(statusRow?.[0]?.status || ""))) {
      break;
    }

    const claimedRows = await sql.query(
      `WITH next_item AS (
         SELECT id FROM linkedin_enrichment_items
         WHERE batch_id = $1 AND job_status = 'PENDING'
         ORDER BY id ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE linkedin_enrichment_items li
       SET job_status = 'PROCESSING',
           worker_lock_id = $2,
           locked_at = NOW(),
           attempt_count = attempt_count + 1,
           updated_at = NOW()
       FROM next_item
       WHERE li.id = next_item.id
       RETURNING li.*`,
      [batchId, workerId]
    );
    const item = claimedRows?.[0];
    if (!item) break;

    await sql.query(
      `UPDATE linkedin_enrichment_batches
       SET status = 'RUNNING', current_item_id = $2, current_profile_url = $3, updated_at = NOW()
       WHERE id = $1`,
      [batchId, item.id, item.linkedin_url]
    );

    const out = await enrichLinkedInProfileFromAuthorizedSources(item);
    await sql.query(
      `UPDATE linkedin_enrichment_items
       SET job_status = $2,
           enrichment_level = $3,
           worker_lock_id = NULL,
           locked_at = NULL,
           last_error = $4,
           full_name = $5,
           headline = $6,
           job_title = $7,
           company_name = $8,
           industry = $9,
           location = $10,
           about_summary = $11,
           company_website = $12,
           company_domain = $13,
           email = $14,
           email_type = $15,
           email_verification_status = $16,
           email_syntax_valid = $17,
           email_mx_valid = $18,
           email_mx_checked = $19,
           email_provider_checked = $20,
           email_is_linkedin_public = $21,
           profile_source = $22,
           profile_source_url = $23,
           email_source_url = $24,
           provider_used = $25,
           confidence_level = $26,
           enrichment_sources_json = $27::jsonb,
           has_email = $28,
           has_job_title = $29,
           has_company = $30,
           has_location = $31,
           has_website = $32,
           collected_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [
        item.id,
        out.jobStatus,
        out.enrichmentLevel,
        out.error || null,
        out.fullName,
        out.headline,
        out.jobTitle,
        out.companyName,
        out.industry,
        out.location,
        out.aboutSummary,
        out.companyWebsite,
        out.companyDomain,
        out.email,
        out.emailType,
        out.emailVerificationStatus,
        out.emailSyntaxValid,
        out.emailMxValid,
        out.emailMxChecked,
        out.emailProviderChecked,
        out.emailIsLinkedInPublic,
        out.profileSource,
        out.profileSourceUrl,
        out.emailSourceUrl,
        out.providerUsed,
        out.confidenceLevel,
        JSON.stringify(out.sourcesJson || {}),
        Boolean(out.email),
        Boolean(out.jobTitle || out.headline),
        Boolean(out.companyName),
        Boolean(out.location),
        Boolean(out.companyWebsite),
      ]
    );

    await sql.query(
      `UPDATE linkedin_enrichment_batches
       SET checkpoint_json = $2::jsonb,
           last_error = COALESCE($3, last_error),
           updated_at = NOW()
       WHERE id = $1`,
      [batchId, JSON.stringify({ last_item_id: item.id, last_url: item.linkedin_url, at: new Date().toISOString() }), out.error || null]
    );

    await sql.query(
      `INSERT INTO linkedin_enrichment_logs (batch_id, item_id, event_type, status, provider, message)
       VALUES ($1, $2, 'PROFILE_ENRICHED', $3, $4, $5)`,
      [
        batchId,
        item.id,
        out.jobStatus === "FAILED" ? "WARN" : "SUCCESS",
        out.providerUsed,
        out.jobStatus === "FAILED"
          ? `${item.linkedin_url}: ${out.error}`
          : `${out.fullName || item.linkedin_url} -> level=${out.enrichmentLevel}, company=${out.companyName || "None"}, email=${out.email || "Not Found"} (${out.emailVerificationStatus}).`,
      ]
    );

    processed.push({
      item_id: item.id,
      linkedin_url: item.linkedin_url,
      status: out.jobStatus,
      enrichment_level: out.enrichmentLevel,
      email: out.email,
      email_verification_status: out.emailVerificationStatus,
    });
  }

  await sql
    .query("UPDATE automation_worker_heartbeats SET status = 'IDLE', current_job_id = NULL, last_heartbeat_at = NOW() WHERE worker_id = $1", [
      workerId,
    ])
    .catch(() => {});

  const updatedBatch = await recomputeEnrichmentBatchStats(sql, batchId);
  return { batch: updatedBatch, processed };
}

export async function GET(req: Request) {
  noStore();
  const auth = await verifyStrictLinkedInOwner(req, "linkedin_profile_enrichment");
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  }

  const sql = getLinkedInSql()!;
  const ownerId = Number(auth.ownerUser.id);
  const url = new URL(req.url);
  const batchIdParam = String(url.searchParams.get("batch_id") || "").trim();
  const filterKey = normalizeLinkedInFilterKey(url.searchParams.get("filter"));
  const search = String(url.searchParams.get("search") || "").trim();
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const limit = Math.max(10, Math.min(100, Number(url.searchParams.get("limit") || 40)));
  const offset = (page - 1) * limit;

  const [batches, readySessions, providerReadiness, workerRows] = await Promise.all([
    sql.query(
      "SELECT * FROM linkedin_enrichment_batches WHERE owner_user_id = $1 ORDER BY created_at DESC LIMIT 30",
      [ownerId]
    ),
    sql.query(
      `SELECT id, name, status, unique_profiles, created_at
       FROM linkedin_research_sessions
       WHERE owner_user_id = $1 AND unique_profiles > 0
       ORDER BY created_at DESC LIMIT 25`,
      [ownerId]
    ),
    getEnrichmentProviderStatus(sql),
    sql
      .query(
        `SELECT worker_id, worker_kind, status, current_job_id, last_heartbeat_at
         FROM automation_worker_heartbeats
         WHERE worker_kind = 'LINKEDIN_ENRICHMENT' OR workspace_id = $1
         ORDER BY last_heartbeat_at DESC LIMIT 5`,
        [auth.workspaceId]
      )
      .catch(() => []),
  ]);

  const activeId = batchIdParam || batches?.[0]?.id || null;
  const activeBatch = batches?.find((b: any) => b.id === activeId) || null;
  let items: any[] = [];
  let totalFiltered = 0;
  let filterCounts: Record<string, number> = {};
  let logs: any[] = [];

  if (activeBatch) {
    const predicate = getLinkedInFilterWhereSql(filterKey, "i");
    const params: any[] = [activeBatch.id];
    let searchSql = "";
    if (search) {
      params.push(`%${search}%`);
      const pIdx = params.length;
      searchSql = `AND (
        COALESCE(i.full_name,'') ILIKE $${pIdx}
        OR COALESCE(i.linkedin_url,'') ILIKE $${pIdx}
        OR COALESCE(i.job_title,'') ILIKE $${pIdx}
        OR COALESCE(i.company_name,'') ILIKE $${pIdx}
        OR COALESCE(i.location,'') ILIKE $${pIdx}
        OR COALESCE(i.email,'') ILIKE $${pIdx}
        OR COALESCE(i.original_keyword,'') ILIKE $${pIdx}
      )`;
    }

    const [cntRes, itemsRes, countsMap, logsRes] = await Promise.all([
      sql.query(
        `SELECT COUNT(*)::int AS cnt FROM linkedin_enrichment_items i WHERE i.batch_id = $1 AND ${predicate} ${searchSql}`,
        params
      ),
      sql.query(
        `SELECT * FROM linkedin_enrichment_items i WHERE i.batch_id = $1 AND ${predicate} ${searchSql} ORDER BY i.id ASC LIMIT ${limit} OFFSET ${offset}`,
        params
      ),
      getLinkedInBatchFilterCounts(sql, activeBatch.id),
      sql.query("SELECT * FROM linkedin_enrichment_logs WHERE batch_id = $1 ORDER BY id DESC LIMIT 120", [activeBatch.id]),
    ]);
    totalFiltered = Number(cntRes?.[0]?.cnt || 0);
    items = itemsRes || [];
    filterCounts = countsMap;
    logs = logsRes || [];
  }

  return NextResponse.json({
    compliance_notice: LINKEDIN_COMPLIANCE_NOTICE,
    filters_catalog: LINKEDIN_ENRICHMENT_FILTERS,
    batches: batches || [],
    active_batch: activeBatch,
    ready_sessions: readySessions || [],
    items,
    total_filtered: totalFiltered,
    page,
    limit,
    filter_counts: filterCounts,
    logs,
    providers: providerReadiness,
    workers: workerRows || [],
  });
}

export async function POST(req: Request) {
  noStore();
  const auth = await verifyStrictLinkedInOwner(req, "linkedin_profile_enrichment");
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  }

  const sql = getLinkedInSql()!;
  const ownerId = Number(auth.ownerUser.id);
  const wsId = Number(auth.workspaceId || 5);

  let body: any = {};
  const contentType = req.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    const fd = await req.formData();
    body.action = fd.get("action") || "import_file";
    body.name = fd.get("name") || "";
    body.batch_size = fd.get("batch_size") || 4;
    const file = fd.get("file") as File | null;
    if (file) {
      body.file_name = file.name;
      body.file_buffer = Buffer.from(await file.arrayBuffer());
    }
  } else {
    body = await req.json().catch(() => ({}));
  }

  const action = String(body.action || "").toLowerCase();

  // 1. Create Enrichment Batch directly from Module A LinkedIn Research Session
  if (action === "create_from_session") {
    const sessionId = String(body.session_id || "").trim();
    if (!sessionId) return NextResponse.json({ detail: "session_id is required." }, { status: 400 });

    const sessRows = await sql.query(
      "SELECT * FROM linkedin_research_sessions WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
      [sessionId, ownerId]
    );
    const session = sessRows?.[0];
    if (!session) return NextResponse.json({ detail: "LinkedIn Research session not found." }, { status: 404 });

    const profileRows = await sql.query(
      "SELECT * FROM linkedin_profile_urls WHERE session_id = $1 AND owner_user_id = $2 ORDER BY id ASC",
      [sessionId, ownerId]
    );
    if (!profileRows || profileRows.length === 0) {
      return NextResponse.json({ detail: "Selected Research session has 0 profile URLs to enrich." }, { status: 400 });
    }

    const batchId = `LEB-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    const batchName = String(body.name || `Enrich: ${session.name}`).slice(0, 160);
    await sql.query(
      `INSERT INTO linkedin_enrichment_batches (
         id, owner_user_id, workspace_id, source_research_session_id, name, source_type, status, batch_size, total_profiles, pending_profiles
       ) VALUES ($1,$2,$3,$4,$5,'RESEARCH_SESSION','READY',$6,$7,$7)`,
      [batchId, ownerId, wsId, sessionId, batchName, Math.max(1, Math.min(8, Number(body.batch_size || 4))), profileRows.length]
    );

    const priorKeysRes = await sql.query(
      "SELECT DISTINCT normalized_profile_key FROM linkedin_enrichment_items WHERE owner_user_id = $1",
      [ownerId]
    );
    const priorKeys = new Set((priorKeysRes || []).map((r: any) => String(r.normalized_profile_key)));

    let dupCount = 0;
    for (const p of profileRows) {
      const isDup = priorKeys.has(String(p.normalized_profile_key));
      if (isDup) dupCount++;
      await sql.query(
        `INSERT INTO linkedin_enrichment_items (
           batch_id, source_profile_url_id, owner_user_id, workspace_id, original_keyword,
           linkedin_url, normalized_profile_key, job_status, is_duplicate,
           full_name, headline, company_name, location, about_summary,
           profile_source, profile_source_url, provider_used
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING',$8,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (batch_id, normalized_profile_key) DO NOTHING`,
        [
          batchId,
          p.id,
          ownerId,
          wsId,
          p.keyword,
          p.canonical_url,
          p.normalized_profile_key,
          isDup,
          p.parsed_name || null,
          p.parsed_headline || null,
          p.parsed_company || null,
          p.parsed_location || null,
          p.search_snippet || null,
          `${p.search_provider || "Search"} Public Index`,
          p.canonical_url,
          p.search_provider || "SearchIndex",
        ]
      );
    }

    await sql.query("UPDATE linkedin_enrichment_batches SET duplicate_profiles = $2 WHERE id = $1", [batchId, dupCount]);
    await sql.query(
      `INSERT INTO linkedin_enrichment_logs (batch_id, event_type, status, message)
       VALUES ($1, 'BATCH_CREATED', 'INFO', $2)`,
      [batchId, `Loaded ${profileRows.length} unique LinkedIn profiles from session "${session.name}" (${dupCount} previously seen across older batches).`]
    );

    const batch = await recomputeEnrichmentBatchStats(sql, batchId);
    return NextResponse.json({ status: "created", batch });
  }

  // 2. Create Enrichment Batch from uploaded CSV/XLSX/TXT or pasted profile URLs
  if (action === "import_file") {
    const parsed = parseLinkedInProfileImportBuffer({
      fileName: body.file_name ? String(body.file_name) : undefined,
      buffer: body.file_buffer || (body.file_base64 ? Buffer.from(String(body.file_base64), "base64") : undefined),
      pastedUrls: typeof body.pasted_urls === "string" ? body.pasted_urls : undefined,
    });
    if (parsed.validRows.length === 0) {
      return NextResponse.json(
        {
          detail: "No valid LinkedIn /in/ profile URLs found in uploaded input.",
          invalid_rows: parsed.invalidRows.slice(0, 50),
        },
        { status: 400 }
      );
    }

    const batchId = `LEB-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    const batchName = String(body.name || body.file_name || "LinkedIn Profile Enrichment Upload").slice(0, 160);
    await sql.query(
      `INSERT INTO linkedin_enrichment_batches (
         id, owner_user_id, workspace_id, name, source_type, status, batch_size,
         total_profiles, duplicate_profiles, invalid_rows, pending_profiles
       ) VALUES ($1,$2,$3,$4,'CSV_UPLOAD','READY',$5,$6,$7,$8,$6)`,
      [
        batchId,
        ownerId,
        wsId,
        batchName,
        Math.max(1, Math.min(8, Number(body.batch_size || 4))),
        parsed.validRows.length,
        parsed.duplicateRows.length,
        parsed.invalidRows.length,
      ]
    );

    for (const r of parsed.validRows) {
      const dom = r.companyWebsite ? cleanDomain(r.companyWebsite) : null;
      await sql.query(
        `INSERT INTO linkedin_enrichment_items (
           batch_id, owner_user_id, workspace_id, original_keyword, linkedin_url, normalized_profile_key,
           job_status, full_name, headline, job_title, company_name, industry, location, about_summary,
           company_website, company_domain, email, profile_source, profile_source_url, email_source_url
         ) VALUES ($1,$2,$3,$4,$5,$6,'PENDING',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
         ON CONFLICT (batch_id, normalized_profile_key) DO NOTHING`,
        [
          batchId,
          ownerId,
          wsId,
          r.keyword || "Uploaded CSV/URLs",
          r.canonicalUrl,
          r.normalizedKey,
          r.fullName || null,
          r.headline || null,
          r.jobTitle || null,
          r.companyName || null,
          r.industry || null,
          r.location || null,
          r.aboutSummary || null,
          r.companyWebsite || null,
          dom,
          r.publicEmail || null,
          "Owner CSV/List Import",
          r.sourceUrl || r.canonicalUrl,
          r.publicEmail ? r.sourceUrl || null : null,
        ]
      );
    }

    await sql.query(
      `INSERT INTO linkedin_enrichment_logs (batch_id, event_type, status, message)
       VALUES ($1, 'BATCH_IMPORTED', 'INFO', $2)`,
      [
        batchId,
        `Imported ${parsed.validRows.length} unique LinkedIn profiles (${parsed.duplicateRows.length} file duplicates, ${parsed.invalidRows.length} invalid rows skipped).`,
      ]
    );

    const batch = await recomputeEnrichmentBatchStats(sql, batchId);
    return NextResponse.json({ status: "created", batch });
  }

  const batchId = String(body.batch_id || "").trim();
  if (!batchId) return NextResponse.json({ detail: "batch_id is required." }, { status: 400 });
  const batchRows = await sql.query(
    "SELECT * FROM linkedin_enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [batchId, ownerId]
  );
  const batch = batchRows?.[0];
  if (!batch) return NextResponse.json({ detail: "LinkedIn Enrichment batch not found." }, { status: 404 });

  if (action === "pause") {
    await sql.query("UPDATE linkedin_enrichment_batches SET status = 'PAUSED', paused_at = NOW(), updated_at = NOW() WHERE id = $1", [batchId]);
    await sql.query("UPDATE linkedin_enrichment_items SET job_status = 'PENDING', worker_lock_id = NULL WHERE batch_id = $1 AND job_status = 'PROCESSING'", [batchId]);
    const upd = await recomputeEnrichmentBatchStats(sql, batchId);
    return NextResponse.json({ status: "paused", batch: upd });
  }

  if (action === "stop") {
    await sql.query("UPDATE linkedin_enrichment_batches SET status = 'STOPPED', completed_at = NOW(), updated_at = NOW() WHERE id = $1", [batchId]);
    const upd = await recomputeEnrichmentBatchStats(sql, batchId);
    return NextResponse.json({ status: "stopped", batch: upd });
  }

  if (action === "retry_failed") {
    await sql.query(
      "UPDATE linkedin_enrichment_items SET job_status = 'PENDING', enrichment_level = 'PENDING', last_error = NULL, updated_at = NOW() WHERE batch_id = $1 AND (job_status = 'FAILED' OR enrichment_level = 'FAILED')",
      [batchId]
    );
    await sql.query("UPDATE linkedin_enrichment_batches SET status = 'READY', last_error = NULL, updated_at = NOW() WHERE id = $1", [batchId]);
    const upd = await recomputeEnrichmentBatchStats(sql, batchId);
    return NextResponse.json({ status: "requeued", batch: upd });
  }

  if (action === "start" || action === "resume" || action === "process_next_batch") {
    await sql.query("UPDATE linkedin_enrichment_batches SET status = 'RUNNING', started_at = COALESCE(started_at, NOW()), paused_at = NULL, updated_at = NOW() WHERE id = $1", [batchId]);
    const refreshed = (await sql.query("SELECT * FROM linkedin_enrichment_batches WHERE id = $1 LIMIT 1", [batchId]))[0];
    const runOut = await processLinkedInEnrichmentBatch(
      sql,
      refreshed,
      ownerId,
      wsId,
      Math.max(1, Math.min(6, Number(body.batch_size || refreshed.batch_size || 3)))
    );
    return NextResponse.json({ status: "processed", ...runOut });
  }

  // Push completed enriched LinkedIn profiles cleanly into Master Owner CRM Leads
  if (action === "sync_to_leads") {
    const filterKey = normalizeLinkedInFilterKey(body.filter || "all");
    const where = getLinkedInFilterWhereSql(filterKey, "i");
    const rows = await sql.query(
      `SELECT * FROM linkedin_enrichment_items i
       WHERE i.batch_id = $1 AND i.job_status = 'COMPLETED' AND ${where}
       ORDER BY i.id ASC LIMIT 250`,
      [batchId]
    );
    let inserted = 0;
    let updated = 0;
    for (const r of rows || []) {
      const existing = await sql
        .query("SELECT id FROM leads WHERE workspace_id = $1 AND linkedin = $2 LIMIT 1", [wsId, r.linkedin_url])
        .catch(() => []);
      if (existing?.[0]?.id) {
        await sql
          .query(
            `UPDATE leads
             SET email = COALESCE(email, $1), website = COALESCE(website, $2),
                 email_status = COALESCE(NULLIF($3,'Not Found'), email_status),
                 updated_at = NOW()::text
             WHERE id = $4`,
            [r.email || null, r.company_website || null, r.email_verification_status, existing[0].id]
          )
          .catch(() => {});
        updated++;
      } else {
        await sql
          .query(
            `INSERT INTO leads (
               workspace_id, business_name, category, industry, city, country, website, domain,
               email, email_status, linkedin, source, source_url, search_keyword, is_enriched,
               enriched_at, enrichment_data, crm_stage, created_at, updated_at
             ) VALUES (
               $1,$2,$3,$4,$5,'International',$6,$7,$8,$9,$10,'LinkedIn Owner Research Studio',$11,$12,TRUE,
               NOW()::text,$13::jsonb,'NEW',NOW()::text,NOW()::text
             )`,
            [
              wsId,
              r.company_name || r.full_name || r.linkedin_url,
              r.job_title || "Executive / Decision Maker",
              r.industry || "LinkedIn B2B Profile",
              r.location || null,
              r.company_website || null,
              r.company_domain || null,
              r.email || null,
              r.email_verification_status || "Not Found",
              r.linkedin_url,
              r.email_source_url || r.profile_source_url || r.linkedin_url,
              r.original_keyword || "LinkedIn Research",
              JSON.stringify({
                full_name: r.full_name,
                job_title: r.job_title,
                headline: r.headline,
                email_type: r.email_type,
                email_source_url: r.email_source_url,
                confidence_level: r.confidence_level,
              }),
            ]
          )
          .catch(() => {});
        inserted++;
      }
    }
    return NextResponse.json({ status: "synced", inserted, updated });
  }

  if (action === "delete_batch") {
    await sql.query("DELETE FROM linkedin_enrichment_batches WHERE id = $1 AND owner_user_id = $2", [batchId, ownerId]);
    return NextResponse.json({ status: "deleted", deleted_batch_id: batchId });
  }

  return NextResponse.json({ detail: `Unsupported LinkedIn Enrichment action "${action}".` }, { status: 400 });
}
