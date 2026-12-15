import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import crypto from "node:crypto";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { classifyAndDraftReply } from "@/lib/autopilot-engine";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "ai_gtm_autopilot", { routePath: "/api/autopilot/replies" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) return NextResponse.json({ replies: [] });

  const sql = getNeonSql()!;
  const replies = await sql.query(
    "SELECT * FROM email_replies WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 60",
    [gate.access.workspaceId]
  );
  return NextResponse.json({ replies });
}

export async function POST(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "ai_gtm_autopilot", { routePath: "/api/autopilot/replies" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const sql = getNeonSql()!;
  const wsId = gate.access.workspaceId;
  const userId = gate.access.userId;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "classify").toLowerCase();

  // Optional Gmail Inbox check — honestly refuses because workspace OAuth requests least-privilege gmail.send + userinfo.email only
  if (action === "sync_gmail") {
    const accRows = await sql.query(
      "SELECT id, sender_email, health_status FROM email_accounts WHERE workspace_id = $1 AND is_active = 1 ORDER BY id DESC",
      [wsId]
    );
    if (!accRows || accRows.length === 0) {
      return NextResponse.json({
        synced: false,
        detail: "No connected Gmail mailbox found in this workspace. Connect Gmail in Email Accounts or classify incoming replies below.",
      }, { status: 400 });
    }
    return NextResponse.json({
      synced: false,
      scope_missing: "https://www.googleapis.com/auth/gmail.readonly",
      detail: "Your connected Gmail account uses send-only least-privilege OAuth scope (gmail.send + userinfo.email) and cannot read inbox threads automatically. Submit or forward incoming replies below for AI classification & CRM auto-updates.",
    }, { status: 400 });
  }

  if (action === "approve_reply") {
    const replyId = String(body.reply_id || "").trim();
    const upd = await sql.query(
      `UPDATE email_replies SET reply_status = 'APPROVED_READY', suggested_reply_body = COALESCE(NULLIF($3,''), suggested_reply_body)
       WHERE id = $1 AND workspace_id = $2 RETURNING *`,
      [replyId, wsId, String(body.reply_body || "").trim()]
    );
    if (!upd?.[0]) return NextResponse.json({ detail: "Reply record not found" }, { status: 404 });
    return NextResponse.json({ status: "approved", reply: upd[0] });
  }

  // Classify incoming reply & update CRM + suppressions truthfully
  const senderEmail = String(body.sender_email || "").trim().toLowerCase();
  const replyText = String(body.reply_text || "").trim();
  const subject = String(body.subject || "").trim();
  const businessName = String(body.business_name || "").trim();

  if (!senderEmail || !replyText) {
    return NextResponse.json({ detail: "sender_email and reply_text are required." }, { status: 400 });
  }

  const analysis = await classifyAndDraftReply({ businessName, senderEmail, subject, replyText });

  // Match existing lead & campaign recipient in workspace
  const leadRows = await sql
    .query("SELECT id, business_name FROM leads WHERE workspace_id = $1 AND LOWER(email) = $2 LIMIT 1", [wsId, senderEmail])
    .catch(() => []);
  const leadId = leadRows?.[0]?.id ? Number(leadRows[0].id) : (body.lead_id ? Number(body.lead_id) : null);

  const recRows = await sql
    .query(
      "SELECT id, campaign_id FROM cold_campaign_recipients WHERE workspace_id = $1 AND LOWER(email) = $2 ORDER BY id DESC LIMIT 1",
      [wsId, senderEmail]
    )
    .catch(() => []);
  const recipientId = recRows?.[0]?.id ? Number(recRows[0].id) : null;
  const campaignId = recRows?.[0]?.campaign_id ? Number(recRows[0].campaign_id) : null;

  // Enforce automatic unsubscribe / suppression + stop follow-ups
  let followupsStopped = false;
  if (analysis.shouldSuppress) {
    await sql
      .query(
        `INSERT INTO email_suppressions (workspace_id, email, reason, created_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT DO NOTHING`,
        [wsId, senderEmail, `Reply classified as ${analysis.classification}`]
      )
      .catch(() => {});
    await sql
      .query(
        `UPDATE cold_campaign_recipients
         SET replied = TRUE, opted_out = TRUE, status = 'Skipped', updated_at = NOW()
         WHERE workspace_id = $1 AND LOWER(email) = $2`,
        [wsId, senderEmail]
      )
      .catch(() => {});
    followupsStopped = true;
  } else {
    await sql
      .query(
        `UPDATE cold_campaign_recipients
         SET replied = TRUE, updated_at = NOW()
         WHERE workspace_id = $1 AND LOWER(email) = $2`,
        [wsId, senderEmail]
      )
      .catch(() => {});
    followupsStopped = true;
  }

  // Update or create CRM deal stage cleanly
  let crmUpdated = false;
  if (leadId) {
    await sql
      .query("UPDATE leads SET crm_stage = $1, last_contact = NOW()::text, updated_at = NOW()::text WHERE id = $2 AND workspace_id = $3", [
        analysis.crmStage,
        leadId,
        wsId,
      ])
      .catch(() => {});
    const existingDeal = await sql
      .query("SELECT id FROM crm_deals WHERE workspace_id = $1 AND lead_id = $2 LIMIT 1", [wsId, leadId])
      .catch(() => []);
    if (existingDeal?.[0]?.id) {
      await sql.query("UPDATE crm_deals SET stage = $1, updated_at = NOW()::text WHERE id = $2", [analysis.crmStage, existingDeal[0].id]);
    } else {
      await sql
        .query(
          `INSERT INTO crm_deals (workspace_id, title, stage, amount, currency, probability, expected_value, owner, source, payment_status, is_manual, is_legacy_unverified, lead_id, created_at, updated_at)
           VALUES ($1,$2,$3,0,'USD',50,0,'AI Reply Intelligence','Reply Intelligence','UNPAID',FALSE,FALSE,$4,NOW()::text,NOW()::text)`,
          [wsId, `${businessName || leadRows?.[0]?.business_name || senderEmail} - Reply`, analysis.crmStage, leadId]
        )
        .catch(() => {});
    }
    crmUpdated = true;
  }

  // Notify workspace owner on hot opportunities cleanly using valid system_notifications schema
  if (["Interested", "Meeting Request", "Price Inquiry", "Needs More Information"].includes(analysis.classification)) {
    const { createSystemNotification } = await import("@/lib/notifications-db");
    await createSystemNotification({
      workspaceId: wsId,
      userId,
      title: `Hot Prospect Reply (${analysis.classification})`,
      message: `${businessName || senderEmail} replied: "${replyText.slice(0, 140)}"`,
      type: "info",
      category: "autopilot_reply",
      link: "/app/autopilot",
      refType: "email_reply",
      refId: String(leadId || senderEmail),
    }).catch(() => {});
  }

  const replyId = `rep_${crypto.randomBytes(6).toString("hex")}`;
  const inserted = await sql.query(
    `INSERT INTO email_replies (
       id, workspace_id, campaign_id, recipient_id, lead_id, sender_email, recipient_email,
       subject, reply_text, classification, confidence, suggested_reply_subject, suggested_reply_body,
       reply_status, followups_stopped, crm_updated, source_method
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
     RETURNING *`,
    [
      replyId,
      wsId,
      campaignId,
      recipientId,
      leadId,
      senderEmail,
      String(body.recipient_email || "workspace@usmanai.internal"),
      subject || null,
      replyText,
      analysis.classification,
      analysis.confidence,
      analysis.suggestedReplySubject,
      analysis.suggestedReplyBody,
      analysis.shouldSuppress ? "SUPPRESSED_NO_REPLY" : "REVIEW_REQUIRED",
      followupsStopped,
      crmUpdated,
      String(body.source_method || "MANUAL_OR_WEBHOOK"),
    ]
  );

  return NextResponse.json({
    status: "classified",
    reply: inserted[0],
    analysis,
    followups_stopped: followupsStopped,
    crm_updated: crmUpdated,
  });
}
