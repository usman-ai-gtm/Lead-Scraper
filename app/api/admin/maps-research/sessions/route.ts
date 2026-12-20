import { NextResponse } from "next/server";
import crypto from "crypto";
import { getNeonSql } from "@/lib/neon-db";
import { verifyStrictMasterOwner, issueMasterAgentToken, getOrInitAgentStatus } from "@/lib/maps-research-auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getNeonSql()!;
  const url = new URL(req.url);
  const sessionId = url.searchParams.get("session_id");
  const isLitePoll = url.searchParams.get("lite") === "1";

  const [sessions, agentStatus] = await Promise.all([
    sql.query(
      `SELECT * FROM maps_keyword_sessions
       WHERE owner_user_id = $1
       ORDER BY created_at DESC LIMIT 50`,
      [auth.ownerUser.id]
    ),
    getOrInitAgentStatus(auth.ownerUser.id),
  ]);

  const targetId = sessionId || sessions[0]?.id || null;
  let items: any[] = [];
  let urls: any[] = [];

  if (targetId) {
    const owns = sessions.some((s: any) => s.id === targetId);
    if (!owns) {
      return NextResponse.json({ detail: "Session not found" }, { status: 404 });
    }
    if (isLitePoll) {
      items = await sql.query(
        "SELECT * FROM maps_keyword_items WHERE session_id = $1 ORDER BY sort_order ASC",
        [targetId]
      );
    } else {
      [items, urls] = await Promise.all([
        sql.query(
          "SELECT * FROM maps_keyword_items WHERE session_id = $1 ORDER BY sort_order ASC",
          [targetId]
        ),
        sql.query(
          `SELECT id, session_id, keyword_item_id, business_name, keyword, location, country,
                  full_maps_url, original_url, normalized_key, collected_date, collected_time, status, extra_keywords
           FROM maps_keyword_urls
           WHERE session_id = $1
           ORDER BY id DESC LIMIT 500`,
          [targetId]
        ),
      ]);
    }
  }

  // Detect recoverable incomplete session (RUNNING or PAUSED)
  const recoverable = sessions.find(
    (s: any) => s.status === "RUNNING" || s.status === "PAUSED"
  ) || null;

  const isActualOwner =
    String(auth.ownerUser.role || "").toUpperCase() === "SUPER_ADMIN" ||
    String(auth.ownerUser.account_type || "").toUpperCase() === "MASTER_OWNER";
  return NextResponse.json({
    sessions,
    active_session: targetId ? sessions.find((s: any) => s.id === targetId) || null : null,
    items,
    urls: isLitePoll ? undefined : urls,
    urls_omitted: isLitePoll,
    recoverable_session: recoverable,
    agent_status: isActualOwner ? agentStatus : null,
    agent_token: isActualOwner ? issueMasterAgentToken(auth.ownerUser, agentStatus.token_version) : null,
    is_master_owner: isActualOwner,
  });
}

export async function POST(req: Request) {
  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const sql = getNeonSql()!;
  const ownerId = auth.ownerUser.id;
  const action = String(body.action || "create");

  // Rotate / Revoke Chrome Agent Token
  if (action === "rotate_agent_token") {
    const updatedStatus = await sql.query(
      `INSERT INTO maps_agent_status (owner_user_id, token_version, browser_status, last_heartbeat_at)
       VALUES ($1, 3, 'DISCONNECTED', NULL)
       ON CONFLICT (owner_user_id) DO UPDATE SET
         token_version = maps_agent_status.token_version + 1,
         browser_status = 'DISCONNECTED',
         last_heartbeat_at = NULL,
         updated_at = NOW()
       RETURNING *`,
      [ownerId]
    );
    const st = updatedStatus[0];
    return NextResponse.json({
      rotated: true,
      agent_status: st,
      agent_token: issueMasterAgentToken(auth.ownerUser, st.token_version),
    });
  }

  // Create new research session with imported keywords
  if (action === "create") {
    const rawKeywords: any[] = Array.isArray(body.keywords) ? body.keywords : [];
    if (rawKeywords.length === 0) {
      return NextResponse.json({ detail: "At least one keyword row is required." }, { status: 400 });
    }

    const sessionId = body.append_session_id
      ? String(body.append_session_id).trim()
      : `GMRS-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    const name = String(body.name || `Maps Keyword Batch (${rawKeywords.length} keywords)`).trim();

    if (body.append_session_id) {
      const existing = await sql.query(
        "SELECT * FROM maps_keyword_sessions WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
        [sessionId, ownerId]
      );
      if (!existing || existing.length === 0) {
        return NextResponse.json({ detail: "Target session not found" }, { status: 404 });
      }
      const maxOrderRes = await sql.query(
        "SELECT COALESCE(MAX(sort_order), 0)::int AS max_ord FROM maps_keyword_items WHERE session_id = $1",
        [sessionId]
      );
      let nextOrder = Number(maxOrderRes[0]?.max_ord || 0) + 1;
      for (const kw of rawKeywords) {
        await sql.query(
          `INSERT INTO maps_keyword_items (session_id, sort_order, keyword, location, country, max_results, status)
           VALUES ($1,$2,$3,'','',0,'PENDING')`,
          [sessionId, nextOrder++, String(kw.keyword).trim()]
        );
      }
      await sql.query(
        "UPDATE maps_keyword_sessions SET total_keywords = total_keywords + $1, updated_at = NOW() WHERE id = $2",
        [rawKeywords.length, sessionId]
      );
    } else {
      await sql.query(
        `INSERT INTO maps_keyword_sessions
         (id, owner_user_id, name, status, total_keywords)
         VALUES ($1,$2,$3,'DRAFT',$4)`,
        [sessionId, ownerId, name, rawKeywords.length]
      );

      // Batch insert keyword rows safely in chunks of 200
      for (let i = 0; i < rawKeywords.length; i += 200) {
        const chunk = rawKeywords.slice(i, i + 200);
        for (let j = 0; j < chunk.length; j++) {
          const kw = chunk[j];
          await sql.query(
            `INSERT INTO maps_keyword_items (session_id, sort_order, keyword, location, country, max_results, status)
             VALUES ($1,$2,$3,'','',0,'PENDING')`,
            [sessionId, i + j + 1, String(kw.keyword).trim()]
          );
        }
      }
    }

    const sessionRows = await sql.query("SELECT * FROM maps_keyword_sessions WHERE id = $1", [sessionId]);
    return NextResponse.json({ session: sessionRows[0] }, { status: 201 });
  }

  // Session lifecycle controls: start | pause | resume | stop | cancel | delete
  const sessionId = String(body.session_id || "").trim();
  if (!sessionId) return NextResponse.json({ detail: "session_id is required" }, { status: 400 });

  const sessRows = await sql.query(
    "SELECT * FROM maps_keyword_sessions WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [sessionId, ownerId]
  );
  if (!sessRows || sessRows.length === 0) {
    return NextResponse.json({ detail: "Session not found" }, { status: 404 });
  }

  if (action === "start") {
    await sql.query(
      `UPDATE maps_keyword_sessions
       SET status = 'RUNNING', started_at = COALESCE(started_at, NOW()), ended_at = NULL, updated_at = NOW()
       WHERE id = $1`,
      [sessionId]
    );
  } else if (action === "resume") {
    await sql.query(
      `UPDATE maps_keyword_sessions
       SET status = 'RUNNING', ended_at = NULL, updated_at = NOW()
       WHERE id = $1 AND status IN ('PAUSED', 'RUNNING', 'STOPPED')`,
      [sessionId]
    );
    await sql.query(
      `UPDATE maps_keyword_items SET status = 'PENDING', updated_at = NOW()
       WHERE session_id = $1 AND status IN ('PAUSED', 'RUNNING')`,
      [sessionId]
    );
  } else if (action === "pause") {
    await sql.query(
      "UPDATE maps_keyword_sessions SET status = 'PAUSED', updated_at = NOW() WHERE id = $1",
      [sessionId]
    );
    await sql.query(
      "UPDATE maps_keyword_items SET status = 'PAUSED', updated_at = NOW() WHERE session_id = $1 AND status = 'RUNNING'",
      [sessionId]
    );
  } else if (action === "stop") {
    await sql.query(
      "UPDATE maps_keyword_sessions SET status = 'STOPPED', ended_at = NOW(), updated_at = NOW() WHERE id = $1",
      [sessionId]
    );
    await sql.query(
      "UPDATE maps_keyword_items SET status = 'STOPPED', updated_at = NOW() WHERE session_id = $1 AND status = 'RUNNING'",
      [sessionId]
    );
  } else if (action === "cancel") {
    await sql.query(
      "UPDATE maps_keyword_sessions SET status = 'CANCELLED', ended_at = NOW(), updated_at = NOW() WHERE id = $1",
      [sessionId]
    );
    await sql.query(
      "UPDATE maps_keyword_items SET status = 'CANCELLED', updated_at = NOW() WHERE session_id = $1 AND status IN ('PENDING', 'RUNNING', 'PAUSED')",
      [sessionId]
    );
  } else if (action === "delete") {
    await sql.query("DELETE FROM maps_keyword_sessions WHERE id = $1 AND owner_user_id = $2", [sessionId, ownerId]);
    return NextResponse.json({ deleted: true });
  } else {
    return NextResponse.json({ detail: "Unsupported action" }, { status: 400 });
  }

  const updated = await sql.query("SELECT * FROM maps_keyword_sessions WHERE id = $1", [sessionId]);
  return NextResponse.json({ session: updated[0] });
}
