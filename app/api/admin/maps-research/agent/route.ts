import { NextResponse } from "next/server";
import { getNeonSql, getPktDateTime } from "@/lib/neon-db";
import { DbQuotaExceededError, isQuotaExceededError } from "@/lib/db-usage-governor";
import {
  verifyStrictMasterOwner,
  isCanonicalMapsListingUrl,
  normalizeMapsUrlKey,
} from "@/lib/maps-research-auth";

export const dynamic = "force-dynamic";

function handleMapsAgentDbError(err: unknown) {
  if (err instanceof DbQuotaExceededError || isQuotaExceededError(err)) {
    const retryAfter = err instanceof DbQuotaExceededError ? err.retryAfterSeconds : 120;
    return NextResponse.json(
      {
        detail: "Database quota exceeded. Agent paused safely until quota resets or plan upgrades.",
        code: "DB_QUOTA_EXCEEDED",
        retry_after_seconds: retryAfter,
      },
      { status: 503, headers: { "Retry-After": String(retryAfter), "Cache-Control": "no-store" } }
    );
  }
  console.error("[Maps Agent API] Error:", err);
  return NextResponse.json({ detail: "Temporary server error." }, { status: 500 });
}

/**
 * Local Chrome Automation Agent Poll Endpoint
 * Fetches the active RUNNING session & next eligible PENDING/RUNNING keyword item,
 * and updates browser heartbeat.
 */
export async function GET(req: Request) {
  try {
    return await handleGet(req);
  } catch (err) {
    return handleMapsAgentDbError(err);
  }
}

async function handleGet(req: Request) {
  const auth = await verifyStrictMasterOwner(req, { isAgentRequest: true });
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getNeonSql()!;
  const url = new URL(req.url);
  const browserStatus = String(url.searchParams.get("browser_status") || "CONNECTED");
  const sessionIdParam = url.searchParams.get("session_id");

  // Always record persistent Chrome bridge heartbeat immediately even BEFORE a session starts!
  await sql.query(
    `INSERT INTO maps_agent_status (owner_user_id, token_version, browser_status, last_heartbeat_at, updated_at)
     VALUES ($1, 2, $2, NOW(), NOW())
     ON CONFLICT (owner_user_id) DO UPDATE SET
       browser_status = EXCLUDED.browser_status,
       last_heartbeat_at = NOW(),
       updated_at = NOW()`,
    [auth.ownerUser.id, browserStatus]
  );

  const sessions = sessionIdParam
    ? await sql.query(
        "SELECT * FROM maps_keyword_sessions WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
        [sessionIdParam, auth.ownerUser.id]
      )
    : await sql.query(
        "SELECT * FROM maps_keyword_sessions WHERE owner_user_id = $1 AND status = 'RUNNING' ORDER BY updated_at DESC LIMIT 1",
        [auth.ownerUser.id]
      );

  if (!sessions || sessions.length === 0) {
    return NextResponse.json({ connected: true, active: false, session: null, next_keyword: null });
  }

  const sess = sessions[0];
  await sql.query(
    "UPDATE maps_keyword_sessions SET browser_status = $1, last_heartbeat_at = NOW(), updated_at = NOW() WHERE id = $2",
    [browserStatus, sess.id]
  );

  if (sess.status !== "RUNNING") {
    return NextResponse.json({ active: false, session: sess, next_keyword: null });
  }

  const items = await sql.query(
    `SELECT * FROM maps_keyword_items
     WHERE session_id = $1 AND status IN ('PENDING', 'RUNNING', 'PAUSED')
     ORDER BY sort_order ASC LIMIT 1`,
    [sess.id]
  );

  if (!items || items.length === 0) {
    await sql.query(
      "UPDATE maps_keyword_sessions SET status = 'COMPLETED', ended_at = NOW(), updated_at = NOW() WHERE id = $1",
      [sess.id]
    );
    return NextResponse.json({ active: false, session: { ...sess, status: "COMPLETED" }, next_keyword: null });
  }

  const nextKw = items[0];
  if (nextKw.status !== "RUNNING") {
    await sql.query(
      "UPDATE maps_keyword_items SET status = 'RUNNING', updated_at = NOW() WHERE id = $1",
      [nextKw.id]
    );
  }

  await sql.query(
    `UPDATE maps_keyword_sessions
     SET current_keyword_id = $1, current_keyword_index = $2,
         current_keyword_text = $3, current_location_text = $4, current_country_text = $5,
         updated_at = NOW()
     WHERE id = $6`,
    [nextKw.id, nextKw.sort_order, nextKw.keyword, nextKw.location, nextKw.country, sess.id]
  );

  // Skip returning the full normalized_key list when agent passes skip_keys=1
  // (server enforces UNIQUE(session_id, normalized_key) atomically on insert).
  const skipKeys = url.searchParams.get("skip_keys") === "1";
  const existingKeys = skipKeys
    ? []
    : await sql.query(
        "SELECT normalized_key FROM maps_keyword_urls WHERE session_id = $1",
        [sess.id]
      );

  return NextResponse.json({
    active: true,
    session: sess,
    next_keyword: nextKw,
    known_normalized_keys: existingKeys.map((k: any) => k.normalized_key),
  });
}

/**
 * Local Chrome Automation Agent Checkpoint & Immediate URL Persistence Endpoint
 */
export async function POST(req: Request) {
  try {
    return await handlePost(req);
  } catch (err) {
    return handleMapsAgentDbError(err);
  }
}

async function handlePost(req: Request) {
  const auth = await verifyStrictMasterOwner(req, { isAgentRequest: true });
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const sql = getNeonSql()!;
  const sessionId = String(body.session_id || "").trim();
  const sessRows = await sql.query(
    "SELECT * FROM maps_keyword_sessions WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [sessionId, auth.ownerUser.id]
  );
  if (!sessRows || sessRows.length === 0) {
    return NextResponse.json({ detail: "Session not found" }, { status: 404 });
  }
  const sess = sessRows[0];
  const action = String(body.action || "save_url");

  if (action === "heartbeat") {
    await sql.query(
      "UPDATE maps_keyword_sessions SET browser_status = $1, last_error = COALESCE($2, last_error), last_heartbeat_at = NOW(), updated_at = NOW() WHERE id = $3",
      [String(body.browser_status || "CONNECTED"), body.error || null, sessionId]
    );
    return NextResponse.json({ ok: true, session_status: sess.status });
  }

  if (action === "complete_keyword") {
    const kwId = Number(body.keyword_item_id);
    await sql.query(
      "UPDATE maps_keyword_items SET status = $1, error_message = $2, updated_at = NOW() WHERE id = $3 AND session_id = $4",
      [String(body.status || "COMPLETED"), body.error_message || null, kwId, sessionId]
    );
    const compRes = await sql.query(
      "SELECT COUNT(*)::int AS cnt FROM maps_keyword_items WHERE session_id = $1 AND status = 'COMPLETED'",
      [sessionId]
    );
    await sql.query(
      "UPDATE maps_keyword_sessions SET completed_keywords = $1, updated_at = NOW() WHERE id = $2",
      [Number(compRes[0]?.cnt || 0), sessionId]
    );
    return NextResponse.json({ ok: true, session_status: sess.status });
  }

  if (action === "save_url") {
    const kwId = Number(body.keyword_item_id);
    const fullUrl = String(body.full_maps_url || "").trim();
    const originalUrl = String(body.original_url || fullUrl).trim();
    const businessName = String(body.business_name || "").trim();
    const keyword = String(body.keyword || "").trim();
    const location = String(body.location || "").trim();
    const country = String(body.country || "").trim();

    if (!isCanonicalMapsListingUrl(fullUrl)) {
      await sql.query(
        "UPDATE maps_keyword_sessions SET errors_count = errors_count + 1, last_error = $1 WHERE id = $2",
        [`Rejected non-canonical URL: ${fullUrl.slice(0, 120)}`, sessionId]
      );
      return NextResponse.json(
        { saved: false, reason: "REJECTED_NON_CANONICAL_URL" },
        { status: 400 }
      );
    }

    const normKey = normalizeMapsUrlKey(fullUrl);
    const pkt = getPktDateTime();

    const ins = await sql.query(
      `INSERT INTO maps_keyword_urls
       (session_id, keyword_item_id, business_name, keyword, location, country, full_maps_url, original_url, normalized_key, collected_date, collected_time, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'SAVED')
       ON CONFLICT (session_id, normalized_key) DO NOTHING
       RETURNING id`,
      [
        sessionId,
        kwId,
        businessName || null,
        keyword,
        location,
        country,
        fullUrl,
        originalUrl,
        normKey,
        pkt.date,
        pkt.time,
      ]
    );

    if (ins && ins.length > 0) {
      await Promise.all([
        sql.query(
          "UPDATE maps_keyword_items SET collected_count = collected_count + 1, updated_at = NOW() WHERE id = $1",
          [kwId]
        ),
        sql.query(
          "UPDATE maps_keyword_sessions SET total_urls_saved = total_urls_saved + 1, last_collected_business = $1, browser_status = 'CONNECTED', last_heartbeat_at = NOW(), updated_at = NOW() WHERE id = $2",
          [businessName || fullUrl, sessionId]
        ),
      ]);
      return NextResponse.json({ saved: true, duplicate: false, id: ins[0].id, session_status: sess.status });
    } else {
      // Preserve cross-keyword association even when deduplicated within session
      await Promise.all([
        sql.query(
          `UPDATE maps_keyword_urls
           SET extra_keywords = extra_keywords || $1::jsonb
           WHERE session_id = $2 AND normalized_key = $3`,
          [JSON.stringify([{ keyword, location, country }]), sessionId, normKey]
        ),
        sql.query(
          "UPDATE maps_keyword_items SET duplicates_skipped = duplicates_skipped + 1, updated_at = NOW() WHERE id = $1",
          [kwId]
        ),
        sql.query(
          "UPDATE maps_keyword_sessions SET duplicate_urls_skipped = duplicate_urls_skipped + 1, last_heartbeat_at = NOW(), updated_at = NOW() WHERE id = $1",
          [sessionId]
        ),
      ]);
      return NextResponse.json({ saved: false, duplicate: true, session_status: sess.status });
    }
  }

  return NextResponse.json({ detail: "Unsupported agent action" }, { status: 400 });
}
