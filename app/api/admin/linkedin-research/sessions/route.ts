import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import crypto from "node:crypto";
import { verifyStrictLinkedInOwner, getLinkedInSql } from "@/lib/linkedin-auth";
import {
  LINKEDIN_COMPLIANCE_NOTICE,
  normalizeLinkedInProfileUrl,
  parseLinkedInKeywordLines,
  parseLinkedInKeywordFileBuffer,
  parseLinkedInProfileImportBuffer,
  generateLinkedInSearchQueries,
  parseIndexedLinkedInSnippet,
  executeLinkedInSearchQuery,
} from "@/lib/linkedin-core";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

async function recomputeSessionStats(sql: any, sessionId: string) {
  const [kwAgg, urlAgg, sessRows] = await Promise.all([
    sql.query(
      `SELECT
         COUNT(*)::int AS total_keywords,
         COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed_keywords,
         COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed_keywords,
         COUNT(*) FILTER (WHERE status IN ('PENDING','QUEUED','PAUSED'))::int AS pending_keywords,
         COUNT(*) FILTER (WHERE status = 'PROCESSING')::int AS processing_keywords,
         COALESCE(SUM(queries_executed), 0)::int AS queries_executed,
         COALESCE(SUM(duplicates_skipped), 0)::int AS duplicates_skipped
       FROM linkedin_keyword_items
       WHERE session_id = $1`,
      [sessionId]
    ),
    sql.query("SELECT COUNT(*)::int AS unique_profiles FROM linkedin_profile_urls WHERE session_id = $1", [sessionId]),
    sql.query("SELECT status FROM linkedin_research_sessions WHERE id = $1 LIMIT 1", [sessionId]),
  ]);

  const k = kwAgg?.[0] || {};
  const u = urlAgg?.[0] || {};
  const curStatus = String(sessRows?.[0]?.status || "DRAFT");

  let nextStatus = curStatus;
  if (!["PAUSED", "STOPPED"].includes(curStatus)) {
    const total = Number(k.total_keywords || 0);
    const pending = Number(k.pending_keywords || 0);
    const proc = Number(k.processing_keywords || 0);
    const completed = Number(k.completed_keywords || 0);
    const failed = Number(k.failed_keywords || 0);
    if (proc > 0) {
      nextStatus = "RUNNING";
    } else if (pending > 0 && completed + failed > 0) {
      nextStatus = curStatus === "RUNNING" ? "RUNNING" : "QUEUED";
    } else if (total > 0 && pending === 0 && proc === 0) {
      nextStatus = failed > 0 && completed === 0 ? "FAILED" : failed > 0 ? "COMPLETED_WITH_ERRORS" : "COMPLETED";
    }
  }

  const processed = Number(k.completed_keywords || 0) + Number(k.failed_keywords || 0);
  const uniqueProfiles = Number(u.unique_profiles || 0);
  const dupSkipped = Number(k.duplicates_skipped || 0);

  const upd = await sql.query(
    `UPDATE linkedin_research_sessions
     SET status = $2,
         total_keywords = $3,
         processed_keywords = $4,
         pending_keywords = $5,
         failed_keywords = $6,
         queries_executed = $7,
         total_urls_discovered = $8,
         unique_profiles = $9,
         duplicate_urls = $10,
         completed_at = CASE WHEN $2 IN ('COMPLETED','COMPLETED_WITH_ERRORS','FAILED','STOPPED') THEN COALESCE(completed_at, NOW()) ELSE NULL END,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      sessionId,
      nextStatus,
      Number(k.total_keywords || 0),
      processed,
      Number(k.pending_keywords || 0),
      Number(k.failed_keywords || 0),
      Number(k.queries_executed || 0),
      uniqueProfiles + dupSkipped,
      uniqueProfiles,
      dupSkipped,
    ]
  );
  return upd?.[0] || null;
}

async function getSearchProviderReadiness(sql: any) {
  const rows = await sql
    .query(
      `SELECT provider_key, provider_name, is_enabled, health_status, last_error_message, last_tested_at,
              (api_key_encrypted IS NOT NULL AND api_key_encrypted != '') AS has_db_key
       FROM owner_provider_credentials
       WHERE provider_key IN ('serper','serpapi','tavily','exa')
       ORDER BY priority ASC, id ASC`
    )
    .catch(() => []);
  const envMap: Record<string, string> = {
    serper: "SERPER_API_KEY",
    serpapi: "SERPAPI_API_KEY",
    tavily: "TAVILY_API_KEY",
    exa: "EXA_API_KEY",
  };
  return ["serper", "serpapi", "tavily", "exa"].map((k) => {
    const row = (rows || []).find((r: any) => r.provider_key === k);
    const hasEnv = Boolean(process.env[envMap[k]] && String(process.env[envMap[k]]).trim().length > 5);
    return {
      provider_key: k,
      provider_name: row?.provider_name || k.toUpperCase(),
      configured: Boolean(row?.has_db_key || hasEnv),
      is_enabled: row ? Boolean(row.is_enabled) : hasEnv,
      health_status: row?.health_status || (hasEnv ? "ENV_CONFIGURED" : "NOT_CONFIGURED"),
      last_error_message: row?.last_error_message || null,
    };
  });
}

async function upsertLinkedInWorkerHeartbeat(sql: any, ownerId: number, wsId: number, status: string, currentJobId?: string | null) {
  const workerId = `linkedin-research-worker-${ownerId}`;
  await sql
    .query(
      `INSERT INTO automation_worker_heartbeats (
         worker_id, worker_kind, workspace_id, status, current_job_id, concurrency, capabilities_json, last_heartbeat_at, updated_at
       ) VALUES ($1, 'LINKEDIN_RESEARCH', $2, $3, $4, 1, '{"linkedin_public_search":true}'::jsonb, NOW(), NOW())
       ON CONFLICT (worker_id) DO UPDATE SET
         status = EXCLUDED.status,
         current_job_id = EXCLUDED.current_job_id,
         last_heartbeat_at = NOW(),
         updated_at = NOW()`,
      [workerId, wsId, status, currentJobId || null]
    )
    .catch(() => {});
}

async function processLinkedInKeywordsBatch(
  sql: any,
  session: any,
  ownerId: number,
  wsId: number,
  batchSize = 2
) {
  const sessionId = session.id;
  const maxBatch = Math.max(1, Math.min(5, Number(batchSize || 2)));
  await upsertLinkedInWorkerHeartbeat(sql, ownerId, wsId, "PROCESSING", sessionId);

  // Claim queued/pending keywords respecting sort_order checkpoints cleanly
  const items = await sql.query(
    `SELECT * FROM linkedin_keyword_items
     WHERE session_id = $1 AND status IN ('PENDING', 'QUEUED')
     ORDER BY sort_order ASC, id ASC
     LIMIT $2`,
    [sessionId, maxBatch]
  );

  const processedResults: any[] = [];
  for (const item of items || []) {
    // Re-check pause/stop boundary before each keyword so pause/stop interrupts immediately
    const curSess = await sql.query("SELECT status FROM linkedin_research_sessions WHERE id = $1 LIMIT 1", [sessionId]);
    if (["PAUSED", "STOPPED"].includes(String(curSess?.[0]?.status || ""))) {
      break;
    }

    await sql.query(
      `UPDATE linkedin_keyword_items
       SET status = 'PROCESSING', attempt_count = attempt_count + 1, updated_at = NOW()
       WHERE id = $1`,
      [item.id]
    );
    await sql.query(
      `UPDATE linkedin_research_sessions
       SET status = 'RUNNING', current_keyword_id = $2, current_keyword_text = $3, updated_at = NOW()
       WHERE id = $1`,
      [sessionId, item.id, item.keyword]
    );

    const queries = generateLinkedInSearchQueries(item.keyword, {
      includeVariations: session.include_variations !== false,
      maxVariations: 2,
    });

    let queriesRan = 0;
    let foundNew = 0;
    let duplicatesSkipped = 0;
    let lastProvider = "Fallback";
    const queryErrors: string[] = [];
    const targetLimit = Math.max(5, Math.min(50, Number(item.max_results || session.default_max_results || 15)));

    for (const q of queries) {
      if (foundNew >= targetLimit) break;
      queriesRan++;
      const res = await executeLinkedInSearchQuery(q, {
        numResults: Math.min(20, targetLimit),
        preferredProvider: session.preferred_provider || "AUTO",
      });
      lastProvider = res.providerUsed;
      if (res.error && (!res.results || res.results.length === 0)) {
        queryErrors.push(res.error);
      }

      let validOnQuery = 0;
      for (const organic of res.results || []) {
        const norm = normalizeLinkedInProfileUrl(organic.link);
        if (!norm.valid) continue;

        const parsedMeta = parseIndexedLinkedInSnippet(organic);
        const ins = await sql
          .query(
            `INSERT INTO linkedin_profile_urls (
               session_id, keyword_item_id, owner_user_id, workspace_id, keyword,
               search_query, search_provider, raw_url, canonical_url, normalized_profile_key,
               search_title, search_snippet, parsed_name, parsed_headline, parsed_company,
               parsed_location, import_source, status
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'SEARCH_INDEX','SAVED')
             ON CONFLICT (session_id, normalized_profile_key) DO NOTHING
             RETURNING id`,
            [
              sessionId,
              item.id,
              ownerId,
              wsId,
              item.keyword,
              q,
              res.providerUsed,
              organic.link,
              norm.canonicalUrl,
              norm.normalizedKey,
              organic.title || null,
              organic.snippet || null,
              parsedMeta.parsedName,
              parsedMeta.parsedHeadline,
              parsedMeta.parsedCompany,
              parsedMeta.parsedLocation,
            ]
          )
          .catch(() => []);

        if (ins?.[0]?.id) {
          foundNew++;
          validOnQuery++;
        } else {
          duplicatesSkipped++;
        }
      }

      await sql.query(
        `INSERT INTO linkedin_search_logs (session_id, keyword_item_id, event_type, provider, query_text, results_count, status, message)
         VALUES ($1, $2, 'SEARCH_QUERY', $3, $4, $5, $6, $7)`,
        [
          sessionId,
          item.id,
          res.providerUsed,
          q,
          validOnQuery,
          res.error && validOnQuery === 0 ? "WARN" : "SUCCESS",
          res.error && validOnQuery === 0
            ? `Provider ${res.providerUsed} returned 0 LinkedIn profiles: ${res.error}`
            : `Provider ${res.providerUsed} indexed ${validOnQuery} unique LinkedIn profile URL(s) for query.`,
        ]
      );
    }

    const failedItem = foundNew === 0 && duplicatesSkipped === 0 && queryErrors.length > 0 && lastProvider === "Fallback";
    const errText = failedItem ? queryErrors.join(" | ").slice(0, 400) : null;

    await sql.query(
      `UPDATE linkedin_keyword_items
       SET status = $2,
           queries_json = $3::jsonb,
           queries_executed = queries_executed + $4,
           profiles_found = profiles_found + $5,
           duplicates_skipped = duplicates_skipped + $6,
           provider_used = $7,
           error_message = $8,
           last_processed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [
        item.id,
        failedItem ? "FAILED" : "COMPLETED",
        JSON.stringify(queries),
        queriesRan,
        foundNew,
        duplicatesSkipped,
        lastProvider,
        errText,
      ]
    );

    // Save durable checkpoint after each keyword
    await sql.query(
      `UPDATE linkedin_research_sessions
       SET checkpoint_json = $2::jsonb,
           last_error = COALESCE($3, last_error),
           updated_at = NOW()
       WHERE id = $1`,
      [
        sessionId,
        JSON.stringify({ last_keyword_id: item.id, last_keyword: item.keyword, updated_at: new Date().toISOString() }),
        errText,
      ]
    );

    processedResults.push({
      keyword_id: item.id,
      keyword: item.keyword,
      status: failedItem ? "FAILED" : "COMPLETED",
      found_new: foundNew,
      duplicates_skipped: duplicatesSkipped,
      provider: lastProvider,
      error: errText,
    });
  }

  await upsertLinkedInWorkerHeartbeat(sql, ownerId, wsId, "IDLE", null);
  const updatedSession = await recomputeSessionStats(sql, sessionId);
  return { session: updatedSession, processed: processedResults };
}

export async function GET(req: Request) {
  noStore();
  const auth = await verifyStrictLinkedInOwner(req, "linkedin_research_studio");
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  }

  const sql = getLinkedInSql()!;
  const ownerId = Number(auth.ownerUser.id);
  const url = new URL(req.url);
  const sessionIdParam = String(url.searchParams.get("session_id") || "").trim();

  const [sessions, providerReadiness, workerRows] = await Promise.all([
    sql.query(
      `SELECT * FROM linkedin_research_sessions
       WHERE owner_user_id = $1
       ORDER BY created_at DESC LIMIT 30`,
      [ownerId]
    ),
    getSearchProviderReadiness(sql),
    sql
      .query(
        `SELECT worker_id, worker_kind, status, current_job_id, last_heartbeat_at
         FROM automation_worker_heartbeats
         WHERE worker_kind = 'LINKEDIN_RESEARCH' OR workspace_id = $1
         ORDER BY last_heartbeat_at DESC LIMIT 5`,
        [auth.workspaceId]
      )
      .catch(() => []),
  ]);

  const activeId = sessionIdParam || sessions?.[0]?.id || null;
  let activeSession = sessions?.find((s: any) => s.id === activeId) || null;
  let keywords: any[] = [];
  let profileUrls: any[] = [];
  let logs: any[] = [];

  if (activeSession) {
    [keywords, profileUrls, logs] = await Promise.all([
      sql.query(
        "SELECT * FROM linkedin_keyword_items WHERE session_id = $1 ORDER BY sort_order ASC, id ASC LIMIT 500",
        [activeSession.id]
      ),
      sql.query(
        `SELECT * FROM linkedin_profile_urls
         WHERE session_id = $1
         ORDER BY id DESC LIMIT 250`,
        [activeSession.id]
      ),
      sql.query(
        "SELECT * FROM linkedin_search_logs WHERE session_id = $1 ORDER BY id DESC LIMIT 120",
        [activeSession.id]
      ),
    ]);
  }

  return NextResponse.json({
    compliance_notice: LINKEDIN_COMPLIANCE_NOTICE,
    sessions: sessions || [],
    active_session: activeSession,
    keywords,
    profile_urls: profileUrls,
    logs,
    providers: providerReadiness,
    workers: workerRows || [],
  });
}

export async function POST(req: Request) {
  noStore();
  const auth = await verifyStrictLinkedInOwner(req, "linkedin_research_studio");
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
    body.session_id = fd.get("session_id") || "";
    body.name = fd.get("name") || "";
    body.default_max_results = fd.get("default_max_results") || 15;
    body.preferred_provider = fd.get("preferred_provider") || "AUTO";
    body.include_variations = fd.get("include_variations") !== "false";
    const file = fd.get("file") as File | null;
    if (file) {
      body.file_name = file.name;
      body.file_buffer = Buffer.from(await file.arrayBuffer());
    }
  } else {
    body = await req.json().catch(() => ({}));
  }

  const action = String(body.action || "").toLowerCase();

  // 1. Validate / Preview CSV, XLSX or manual keywords BEFORE creating session
  if (action === "preview_keywords") {
    if (body.file_buffer || body.file_base64) {
      const buf = body.file_buffer || Buffer.from(String(body.file_base64), "base64");
      const parsed = parseLinkedInKeywordFileBuffer({
        fileName: String(body.file_name || "keywords.csv"),
        buffer: buf,
        defaultMaxResults: Number(body.default_max_results || 15),
      });
      if (!parsed.ok) {
        return NextResponse.json({ detail: parsed.headerError, header_error: parsed.headerError }, { status: 400 });
      }
      return NextResponse.json({
        ok: true,
        total_rows: parsed.totalRows,
        valid_count: parsed.validRows.length,
        duplicate_count: parsed.duplicateRows.length,
        invalid_count: parsed.invalidRows.length,
        valid_rows: parsed.validRows.slice(0, 500),
        duplicate_rows: parsed.duplicateRows.slice(0, 100),
        invalid_rows: parsed.invalidRows.slice(0, 100),
      });
    }

    const parsed = parseLinkedInKeywordLines(
      String(body.manual_keywords || body.keywords || ""),
      Number(body.default_max_results || 15)
    );
    return NextResponse.json({
      ok: true,
      total_rows: parsed.totalRows,
      valid_count: parsed.validRows.length,
      duplicate_count: parsed.duplicateRows.length,
      invalid_count: parsed.invalidRows.length,
      valid_rows: parsed.validRows,
      duplicate_rows: parsed.duplicateRows,
      invalid_rows: parsed.invalidRows,
    });
  }

  // 2. Create Session from manual keywords OR validated uploaded file
  if (action === "create_session") {
    let validRows: Array<{ rowNumber: number; keyword: string; maxResults: number }> = [];
    let dupCount = 0;
    let invalidCount = 0;

    if (body.file_buffer || body.file_base64) {
      const buf = body.file_buffer || Buffer.from(String(body.file_base64), "base64");
      const parsed = parseLinkedInKeywordFileBuffer({
        fileName: String(body.file_name || "keywords.csv"),
        buffer: buf,
        defaultMaxResults: Number(body.default_max_results || 15),
      });
      if (!parsed.ok) {
        return NextResponse.json({ detail: parsed.headerError }, { status: 400 });
      }
      validRows = parsed.validRows;
      dupCount = parsed.duplicateRows.length;
      invalidCount = parsed.invalidRows.length;
    } else if (Array.isArray(body.keywords)) {
      const joined = body.keywords.map((k: any) => String(k || "").trim()).filter(Boolean).join("\n");
      const parsed = parseLinkedInKeywordLines(joined, Number(body.default_max_results || 15));
      validRows = parsed.validRows;
      dupCount = parsed.duplicateRows.length;
      invalidCount = parsed.invalidRows.length;
    } else {
      const parsed = parseLinkedInKeywordLines(
        String(body.manual_keywords || body.keywords || ""),
        Number(body.default_max_results || 15)
      );
      validRows = parsed.validRows;
      dupCount = parsed.duplicateRows.length;
      invalidCount = parsed.invalidRows.length;
    }

    if (validRows.length === 0) {
      return NextResponse.json(
        { detail: "At least one valid keyword (min 2 chars) is required to create a LinkedIn Research session." },
        { status: 400 }
      );
    }

    const sessionId = `LIRS-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    const sessName = String(body.name || `LinkedIn Search (${validRows[0].keyword})`).slice(0, 160);
    const pref = String(body.preferred_provider || "AUTO");
    const incVars = body.include_variations !== false;
    const defMax = Math.max(5, Math.min(50, Number(body.default_max_results || 15)));

    await sql.query(
      `INSERT INTO linkedin_research_sessions (
         id, owner_user_id, workspace_id, name, status, preferred_provider,
         include_variations, default_max_results, total_keywords, pending_keywords
       ) VALUES ($1, $2, $3, $4, 'DRAFT', $5, $6, $7, $8, $8)`,
      [sessionId, ownerId, wsId, sessName, pref, incVars, defMax, validRows.length]
    );

    for (let i = 0; i < validRows.length; i++) {
      await sql.query(
        `INSERT INTO linkedin_keyword_items (session_id, sort_order, keyword, max_results, status)
         VALUES ($1, $2, $3, $4, 'PENDING')`,
        [sessionId, i + 1, validRows[i].keyword, validRows[i].maxResults || defMax]
      );
    }

    await sql.query(
      `INSERT INTO linkedin_search_logs (session_id, event_type, status, message)
       VALUES ($1, 'SESSION_CREATED', 'INFO', $2)`,
      [
        sessionId,
        `Created session "${sessName}" with ${validRows.length} unique keyword(s) (${dupCount} duplicates removed, ${invalidCount} invalid rows rejected).`,
      ]
    );

    const sess = await recomputeSessionStats(sql, sessionId);
    return NextResponse.json({ status: "created", session: sess });
  }

  const sessionId = String(body.session_id || "").trim();
  if (!sessionId) {
    return NextResponse.json({ detail: "session_id is required." }, { status: 400 });
  }
  const sessRows = await sql.query(
    "SELECT * FROM linkedin_research_sessions WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [sessionId, ownerId]
  );
  const session = sessRows?.[0];
  if (!session) {
    return NextResponse.json({ detail: "LinkedIn Research session not found." }, { status: 404 });
  }

  // 3. Add keywords to an existing session
  if (action === "add_keywords") {
    const parsed = parseLinkedInKeywordLines(String(body.manual_keywords || ""), Number(session.default_max_results || 15));
    if (parsed.validRows.length === 0) {
      return NextResponse.json({ detail: "No valid keywords supplied." }, { status: 400 });
    }
    const existingKws = await sql.query("SELECT keyword, sort_order FROM linkedin_keyword_items WHERE session_id = $1", [sessionId]);
    const existingSet = new Set((existingKws || []).map((k: any) => String(k.keyword).toLowerCase()));
    let nextSort = (existingKws || []).reduce((m: number, k: any) => Math.max(m, Number(k.sort_order || 0)), 0);

    let added = 0;
    for (const r of parsed.validRows) {
      if (existingSet.has(r.keyword.toLowerCase())) continue;
      nextSort++;
      added++;
      await sql.query(
        `INSERT INTO linkedin_keyword_items (session_id, sort_order, keyword, max_results, status)
         VALUES ($1, $2, $3, $4, 'PENDING')`,
        [sessionId, nextSort, r.keyword, r.maxResults]
      );
    }
    const upd = await recomputeSessionStats(sql, sessionId);
    return NextResponse.json({ status: "added", added, session: upd });
  }

  // 4. Import existing profile URLs directly into Module A
  if (action === "import_profiles") {
    const parsed = parseLinkedInProfileImportBuffer({
      fileName: body.file_name ? String(body.file_name) : undefined,
      buffer: body.file_buffer || (body.file_base64 ? Buffer.from(String(body.file_base64), "base64") : undefined),
      pastedUrls: typeof body.pasted_urls === "string" ? body.pasted_urls : undefined,
    });

    let inserted = 0;
    let duplicates = parsed.duplicateRows.length;
    for (const rec of parsed.validRows) {
      const ins = await sql
        .query(
          `INSERT INTO linkedin_profile_urls (
             session_id, owner_user_id, workspace_id, keyword, search_query, search_provider,
             raw_url, canonical_url, normalized_profile_key, parsed_name, parsed_headline,
             parsed_company, parsed_location, import_source, status
           ) VALUES ($1,$2,$3,$4,'Direct Import','OwnerImport',$5,$6,$7,$8,$9,$10,$11,'CSV_IMPORT','SAVED')
           ON CONFLICT (session_id, normalized_profile_key) DO NOTHING
           RETURNING id`,
          [
            sessionId,
            ownerId,
            wsId,
            rec.keyword || "Imported URL List",
            rec.rawUrl,
            rec.canonicalUrl,
            rec.normalizedKey,
            rec.fullName || null,
            rec.headline || rec.jobTitle || null,
            rec.companyName || null,
            rec.location || null,
          ]
        )
        .catch(() => []);
      if (ins?.[0]?.id) inserted++;
      else duplicates++;
    }

    await sql.query(
      `INSERT INTO linkedin_search_logs (session_id, event_type, status, results_count, message)
       VALUES ($1, 'PROFILES_IMPORTED', 'INFO', $2, $3)`,
      [sessionId, inserted, `Imported ${inserted} unique LinkedIn profile URLs (${duplicates} duplicates, ${parsed.invalidRows.length} invalid skipped).`]
    );
    const upd = await recomputeSessionStats(sql, sessionId);
    return NextResponse.json({
      status: "imported",
      inserted,
      duplicates,
      invalid: parsed.invalidRows.length,
      session: upd,
    });
  }

  // 5. Lifecycle controls: start, pause, resume, stop, retry_failed, process_next_batch
  if (action === "pause") {
    await sql.query("UPDATE linkedin_research_sessions SET status = 'PAUSED', paused_at = NOW(), updated_at = NOW() WHERE id = $1", [sessionId]);
    await sql.query("UPDATE linkedin_keyword_items SET status = 'PAUSED', updated_at = NOW() WHERE session_id = $1 AND status = 'PROCESSING'", [sessionId]);
    const upd = await recomputeSessionStats(sql, sessionId);
    return NextResponse.json({ status: "paused", session: upd });
  }

  if (action === "stop") {
    await sql.query("UPDATE linkedin_research_sessions SET status = 'STOPPED', completed_at = NOW(), updated_at = NOW() WHERE id = $1", [sessionId]);
    await sql.query("UPDATE linkedin_keyword_items SET status = 'STOPPED', updated_at = NOW() WHERE session_id = $1 AND status IN ('PENDING','QUEUED','PROCESSING','PAUSED')", [sessionId]);
    const upd = await recomputeSessionStats(sql, sessionId);
    return NextResponse.json({ status: "stopped", session: upd });
  }

  if (action === "retry_failed") {
    await sql.query(
      "UPDATE linkedin_keyword_items SET status = 'PENDING', error_message = NULL, updated_at = NOW() WHERE session_id = $1 AND status IN ('FAILED','STOPPED','PAUSED')",
      [sessionId]
    );
    await sql.query("UPDATE linkedin_research_sessions SET status = 'QUEUED', last_error = NULL, updated_at = NOW() WHERE id = $1", [sessionId]);
    const upd = await recomputeSessionStats(sql, sessionId);
    return NextResponse.json({ status: "requeued", session: upd });
  }

  if (action === "resume" || action === "start" || action === "process_next_batch") {
    await sql.query(
      "UPDATE linkedin_keyword_items SET status = 'PENDING', updated_at = NOW() WHERE session_id = $1 AND status IN ('PAUSED','QUEUED')",
      [sessionId]
    );
    await sql.query(
      "UPDATE linkedin_research_sessions SET status = 'RUNNING', started_at = COALESCE(started_at, NOW()), paused_at = NULL, updated_at = NOW() WHERE id = $1",
      [sessionId]
    );
    const refreshed = (await sql.query("SELECT * FROM linkedin_research_sessions WHERE id = $1 LIMIT 1", [sessionId]))[0];
    const batchRes = await processLinkedInKeywordsBatch(
      sql,
      refreshed,
      ownerId,
      wsId,
      Math.max(1, Math.min(4, Number(body.batch_size || 2)))
    );
    return NextResponse.json({ status: "processed", ...batchRes });
  }

  if (action === "delete_session") {
    await sql.query("DELETE FROM linkedin_research_sessions WHERE id = $1 AND owner_user_id = $2", [sessionId, ownerId]);
    return NextResponse.json({ status: "deleted", deleted_session_id: sessionId });
  }

  return NextResponse.json({ detail: `Unsupported LinkedIn Research action "${action}".` }, { status: 400 });
}
