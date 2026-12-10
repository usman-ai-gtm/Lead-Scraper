import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured, getNeonAllActiveGmailTokens, getNeonEmailsSentTodayUtc } from "@/lib/neon-db";
import {
  inspectCampaignPreSendSafety,
  haltSequenceOnSignal,
  evaluateAndApplyCircuitBreaker,
} from "@/lib/campaign-safety";

export const dynamic = "force-dynamic";

export async function GET(req: Request, context: { params: { id: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user, "cold_email");
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const campaignId = Number(context.params.id);
  const workspaceId = Number(sub.userRecord?.workspace_id || user.workspace_id || 1);
  const sql = getNeonSql()!;

  const rows = await sql.query(
    "SELECT * FROM cold_campaigns WHERE id = $1 AND workspace_id = $2 LIMIT 1",
    [campaignId, workspaceId]
  );
  if (!rows || rows.length === 0) {
    return NextResponse.json({ detail: "Campaign not found" }, { status: 404 });
  }

  const url = new URL(req.url);
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const pageSize = Math.max(10, Math.min(200, Number(url.searchParams.get("page_size") || 50)));
  const statusFilter = String(url.searchParams.get("status") || "ALL").trim();
  const offset = (page - 1) * pageSize;

  const whereParts = ["campaign_id = $1", "workspace_id = $2"];
  const vals: any[] = [campaignId, workspaceId];
  if (statusFilter && statusFilter !== "ALL") {
    vals.push(statusFilter);
    whereParts.push(`status = $${vals.length}`);
  }
  const whereSql = whereParts.join(" AND ");

  const [cntRows, recipients] = await Promise.all([
    sql.query(`SELECT COUNT(*)::int AS cnt FROM cold_campaign_recipients WHERE ${whereSql}`, vals),
    sql.query(
      `SELECT * FROM cold_campaign_recipients WHERE ${whereSql} ORDER BY id ASC LIMIT $${vals.length + 1} OFFSET $${vals.length + 2}`,
      [...vals, pageSize, offset]
    ),
  ]);

  const totalMatching = Number(cntRows[0]?.cnt || 0);
  const todayUtc = new Date().toISOString().slice(0, 10);
  const camp = rows[0];
  const sentToday = camp.sent_today_date === todayUtc ? Number(camp.sent_today_count || 0) : 0;

  const [allAccounts, cbEvents] = await Promise.all([
    getNeonAllActiveGmailTokens(workspaceId).catch(() => []),
    sql
      .query(
        "SELECT * FROM campaign_circuit_breaker_events WHERE workspace_id = $1 AND campaign_id = $2 ORDER BY created_at DESC LIMIT 20",
        [workspaceId, campaignId]
      )
      .catch(() => []),
  ]);

  const safetyInspection = await inspectCampaignPreSendSafety(
    sql,
    workspaceId,
    camp,
    sub.entitlements?.dailyEmailLimit ?? 10,
    allAccounts,
    getNeonEmailsSentTodayUtc
  );

  return NextResponse.json({
    campaign: {
      ...camp,
      sent_today_count: sentToday,
      daily_remaining: Math.max(0, Number(camp.daily_limit || 10) - sentToday),
    },
    recipients,
    safety_inspection: safetyInspection,
    circuit_breaker_events: cbEvents,
    pagination: {
      page,
      page_size: pageSize,
      total_matching: totalMatching,
      total_pages: Math.max(1, Math.ceil(totalMatching / pageSize)),
    },
  });
}

export async function PATCH(req: Request, context: { params: { id: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user, "cold_email");
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const campaignId = Number(context.params.id);
  const workspaceId = Number(sub.userRecord?.workspace_id || user.workspace_id || 1);
  const planDailyLimit = sub.entitlements?.dailyEmailLimit ?? 10;
  const sql = getNeonSql()!;

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const existing = await sql.query(
    "SELECT * FROM cold_campaigns WHERE id = $1 AND workspace_id = $2 LIMIT 1",
    [campaignId, workspaceId]
  );
  if (!existing || existing.length === 0) {
    return NextResponse.json({ detail: "Campaign not found" }, { status: 404 });
  }

  const action = String(body.action || "").trim();

  if (action === "approve") {
    await sql.query(
      `UPDATE cold_campaigns
       SET approval_status = 'APPROVED',
           approved_by_user_id = $3,
           approved_at = NOW(),
           updated_at = NOW()
       WHERE id = $1 AND workspace_id = $2`,
      [campaignId, workspaceId, Number(sub.userRecord?.id || user.id || 0)]
    );
  } else if (action === "start" || action === "resume") {
    await sql.query(
      `UPDATE cold_campaigns SET status = 'RUNNING', pause_reason = NULL, next_send_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND workspace_id = $2`,
      [campaignId, workspaceId]
    );
    await sql.query(
      `UPDATE cold_campaign_recipients SET status = 'Queued', updated_at = NOW()
       WHERE campaign_id = $1 AND workspace_id = $2 AND selected = true AND status IN ('Draft', 'Ready')`,
      [campaignId, workspaceId]
    );
  } else if (action === "record_reply" || action === "record_bounce") {
    const recEmail = String(body.recipient_email || "").trim().toLowerCase();
    if (!recEmail) return NextResponse.json({ detail: "recipient_email required" }, { status: 400 });
    const signalType = action === "record_bounce" ? "BOUNCE" : "REPLY";
    const halt = await haltSequenceOnSignal(sql, {
      workspaceId,
      campaignId,
      recipientEmail: recEmail,
      signalType,
      replyText: typeof body.reply_text === "string" ? body.reply_text : undefined,
      autoStopDomainOnReply: Boolean(body.auto_stop_domain_on_reply),
    });
    let cbResult = null;
    if (action === "record_bounce") {
      cbResult = await evaluateAndApplyCircuitBreaker(sql, {
        workspaceId,
        campaignId,
        senderAccountId: existing[0].sender_account_id,
        isBounce: true,
        rawError: String(body.bounce_reason || "Hard bounce"),
      });
    }
    const updated = await sql.query("SELECT * FROM cold_campaigns WHERE id = $1", [campaignId]);
    return NextResponse.json({ campaign: updated[0], halt, circuit_breaker: cbResult });
  } else if (action === "pause") {
    await sql.query(
      "UPDATE cold_campaigns SET status = 'PAUSED', updated_at = NOW() WHERE id = $1 AND workspace_id = $2",
      [campaignId, workspaceId]
    );
  } else if (action === "cancel") {
    await sql.query(
      "UPDATE cold_campaigns SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1 AND workspace_id = $2",
      [campaignId, workspaceId]
    );
  } else if (action === "update_settings") {
    const nextSig = body.signature_id === null || body.signature_id === "" ? null : body.signature_id !== undefined ? Number(body.signature_id) : existing[0].signature_id;
    const nextSender = body.sender_account_id === null || body.sender_account_id === "" ? null : body.sender_account_id !== undefined ? Number(body.sender_account_id) : existing[0].sender_account_id;
    const nextDailyLimit = body.daily_limit !== undefined
      ? Math.max(1, Math.min(planDailyLimit, Math.floor(Number(body.daily_limit) || 10)))
      : Number(existing[0].daily_limit || 10);
    const nextName = body.name ? String(body.name).trim().slice(0, 180) : existing[0].name;

    await sql.query(
      `UPDATE cold_campaigns
       SET name = $1,
           sender_account_id = $2,
           signature_id = $3,
           daily_limit = $4,
           updated_at = NOW()
       WHERE id = $5 AND workspace_id = $6`,
      [nextName, nextSender, nextSig, nextDailyLimit, campaignId, workspaceId]
    );

    if (body.apply_signature_to_pending && body.signature_id !== undefined) {
      await sql.query(
        `UPDATE cold_campaign_recipients
         SET signature_id = $1, updated_at = NOW()
         WHERE campaign_id = $2 AND workspace_id = $3 AND status IN ('Draft', 'Ready', 'Queued')`,
        [nextSig, campaignId, workspaceId]
      );
    }
  } else if (action === "update_recipient") {
    const recId = Number(body.recipient_id || 0);
    if (!recId) return NextResponse.json({ detail: "recipient_id required" }, { status: 400 });
    const subject = body.subject !== undefined ? String(body.subject).trim().slice(0, 300) : undefined;
    const message = body.message !== undefined ? String(body.message).trim().slice(0, 6000) : undefined;
    const selected = body.selected !== undefined ? Boolean(body.selected) : undefined;

    await sql.query(
      `UPDATE cold_campaign_recipients
       SET subject = COALESCE($1, subject),
           message = COALESCE($2, message),
           selected = COALESCE($3, selected),
           status = CASE
             WHEN $3 IS FALSE AND status IN ('Ready', 'Draft', 'Queued') THEN 'Skipped'
             WHEN $3 IS TRUE AND status = 'Skipped' THEN 'Ready'
             ELSE status
           END,
           updated_at = NOW()
       WHERE id = $4 AND campaign_id = $5 AND workspace_id = $6`,
      [subject ?? null, message ?? null, selected ?? null, recId, campaignId, workspaceId]
    );
  } else if (action === "mark_recipient_outcome") {
    const recId = Number(body.recipient_id || 0);
    if (!recId) return NextResponse.json({ detail: "recipient_id required" }, { status: 400 });
    const outcome = String(body.outcome || "").toUpperCase();
    const rRows = await sql.query(
      "SELECT id, email FROM cold_campaign_recipients WHERE id = $1 AND campaign_id = $2 AND workspace_id = $3 LIMIT 1",
      [recId, campaignId, workspaceId]
    );
    if (!rRows?.[0]) return NextResponse.json({ detail: "Recipient not found" }, { status: 404 });

    if (outcome === "REPLIED") {
      await sql.query(
        "UPDATE cold_campaign_recipients SET replied = TRUE, updated_at = NOW() WHERE id = $1",
        [recId]
      );
    } else if (outcome === "OPTED_OUT") {
      await sql.query(
        "UPDATE cold_campaign_recipients SET opted_out = TRUE, selected = FALSE, status = 'OptedOut', updated_at = NOW() WHERE id = $1",
        [recId]
      );
      await sql
        .query(
          `INSERT INTO email_suppressions (workspace_id, email, reason, created_at)
           VALUES ($1, $2, 'OPT_OUT_MARKED_IN_CAMPAIGN', NOW())
           ON CONFLICT DO NOTHING`,
          [workspaceId, String(rRows[0].email).trim().toLowerCase()]
        )
        .catch(() => {});
    }

    await sql.query(
      `UPDATE cold_campaigns
       SET reply_count = (SELECT COUNT(*)::int FROM cold_campaign_recipients WHERE campaign_id = $1 AND replied = TRUE),
           opt_out_count = (SELECT COUNT(*)::int FROM cold_campaign_recipients WHERE campaign_id = $1 AND opted_out = TRUE),
           updated_at = NOW()
       WHERE id = $1`,
      [campaignId]
    );
  } else if (body.name) {
    await sql.query(
      "UPDATE cold_campaigns SET name = $1, updated_at = NOW() WHERE id = $2 AND workspace_id = $3",
      [String(body.name).trim(), campaignId, workspaceId]
    );
  }

  const updated = await sql.query("SELECT * FROM cold_campaigns WHERE id = $1", [campaignId]);
  return NextResponse.json({ campaign: updated[0] });
}

export async function DELETE(req: Request, context: { params: { id: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user, "cold_email");
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const campaignId = Number(context.params.id);
  const workspaceId = Number(sub.userRecord?.workspace_id || user.workspace_id || 1);
  const sql = getNeonSql()!;

  await sql.query("DELETE FROM cold_campaigns WHERE id = $1 AND workspace_id = $2", [
    campaignId,
    workspaceId,
  ]);
  return NextResponse.json({ deleted: true });
}
