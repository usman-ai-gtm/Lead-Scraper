import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import {
  getNeonSql,
  isNeonConfigured,
  getNeonAllActiveGmailTokens,
  getNeonEmailsSentTodayUtc,
  isRecipientSuppressed,
  saveNeonGmailAccount,
  markNeonGmailAccountHealth,
} from "@/lib/neon-db";
import { resolveWorkspaceGmailOAuthCredentials } from "@/lib/platform-settings-db";
import { composeColdEmailHtml } from "@/lib/cold-email-composer";

export const dynamic = "force-dynamic";

async function sendViaGmail(
  senderEmail: string,
  accessToken: string,
  recipientEmail: string,
  subject: string,
  htmlBody: string
) {
  const rawMime = [
    `From: ${senderEmail}`,
    `To: ${recipientEmail}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`,
    "MIME-Version: 1.0",
    "Content-Type: text/html; charset=UTF-8",
    "",
    htmlBody,
  ].join("\r\n");

  const encodedMessage = Buffer.from(rawMime)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  return fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ raw: encodedMessage }),
  });
}

/**
 * Explicit Approval Daily Send Endpoint ("SEND TODAY'S APPROVED EMAILS").
 * Strictly refuses execution unless confirm_approved_send === true.
 * Enforces campaign daily_limit + workspace/provider UTC daily limit + suppression gating.
 */
export async function POST(req: Request, context: { params: { id: string } }) {
  try {
    const user = getCurrentUserFromRequest(req);
    if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
    const sub = await verifyClientActiveSubscription(user, "cold_email");
    if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
    if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

    const body = await req.json().catch(() => ({}));
    if (body.confirm_approved_send !== true) {
      return NextResponse.json(
        { detail: "Explicit user confirmation (confirm_approved_send: true) is required before dispatching approved emails." },
        { status: 400 }
      );
    }

    const dryRun = Boolean(body.dry_run);
    const campaignId = Number(context.params.id);
    const workspaceId = Number(sub.userRecord?.workspace_id || user.workspace_id || 1);
    const planDailyLimit = sub.entitlements?.dailyEmailLimit ?? 10;
    const todayUtc = new Date().toISOString().slice(0, 10);
    const sql = getNeonSql()!;

    const campRows = await sql.query(
      "SELECT * FROM cold_campaigns WHERE id = $1 AND workspace_id = $2 LIMIT 1",
      [campaignId, workspaceId]
    );
    if (!campRows || campRows.length === 0) {
      return NextResponse.json({ detail: "Campaign not found" }, { status: 404 });
    }
    const camp = campRows[0];

    // Check connected Gmail OAuth account (unless running safe dry_run verification)
    const allAccounts = await getNeonAllActiveGmailTokens(workspaceId);
    const activeAccount = camp.sender_account_id
      ? allAccounts.find((a: any) => Number(a.accountId) === Number(camp.sender_account_id))
      : allAccounts[0];

    if (!dryRun && (!activeAccount || !activeAccount.tokens?.access_token)) {
      return NextResponse.json(
        { detail: "No connected Gmail OAuth account found for this campaign. Connect Gmail in Email Accounts first." },
        { status: 400 }
      );
    }

    const campaignDailyLimit = Math.min(planDailyLimit, Math.max(1, Number(camp.daily_limit || 10)));
    const sentTodayCampaign = camp.sent_today_date === todayUtc ? Number(camp.sent_today_count || 0) : 0;
    const campaignRemainingToday = Math.max(0, campaignDailyLimit - sentTodayCampaign);

    const senderSentToday = activeAccount
      ? await getNeonEmailsSentTodayUtc(workspaceId, activeAccount.senderEmail)
      : 0;
    const senderCap = activeAccount ? Math.min(planDailyLimit, Number(activeAccount.dailyLimit || planDailyLimit)) : planDailyLimit;
    const senderRemainingToday = Math.max(0, senderCap - senderSentToday);

    const effectiveAllowanceToday = Math.min(campaignRemainingToday, senderRemainingToday);
    if (effectiveAllowanceToday <= 0) {
      return NextResponse.json(
        {
          detail: `Daily UTC send cap reached (${sentTodayCampaign}/${campaignDailyLimit} for campaign, ${senderSentToday}/${senderCap} for sender mailbox). Remaining leads stay Ready for tomorrow.`,
          sent_count_now: 0,
          daily_remaining: 0,
        },
        { status: 429 }
      );
    }

    // Clamp single synchronous click batch cleanly at min(effectiveAllowanceToday, 25) to avoid serverless HTTP timeout
    const batchMax = Math.min(effectiveAllowanceToday, Math.max(1, Number(body.max_now || effectiveAllowanceToday)), 25);

    const candidates = await sql.query(
      `SELECT * FROM cold_campaign_recipients
       WHERE campaign_id = $1 AND workspace_id = $2
         AND selected = TRUE AND opted_out = FALSE
         AND status IN ('Ready', 'Draft', 'Queued')
       ORDER BY id ASC
       LIMIT $3`,
      [campaignId, workspaceId, batchMax]
    );

    if (!candidates || candidates.length === 0) {
      await sql.query(
        "UPDATE cold_campaigns SET status = 'COMPLETED', updated_at = NOW() WHERE id = $1",
        [campaignId]
      );
      return NextResponse.json({
        sent_count_now: 0,
        skipped_count_now: 0,
        failed_count_now: 0,
        message: "No remaining Ready/Queued recipients left in this campaign.",
      });
    }

    let sentNow = 0;
    let skippedNow = 0;
    let failedNow = 0;
    const dispatchLog: any[] = [];
    let currentAccessToken = activeAccount?.tokens?.access_token || "";

    // Cache signature HTML lookups per campaign
    const sigCache = new Map<number, string>();
    const getSigHtml = async (sigId?: number | null): Promise<string> => {
      const idNum = sigId ? Number(sigId) : 0;
      if (!idNum) return "";
      if (sigCache.has(idNum)) return sigCache.get(idNum) || "";
      const rows = await sql.query(
        "SELECT html_body FROM email_signatures WHERE id = $1 AND workspace_id = $2 LIMIT 1",
        [idNum, workspaceId]
      );
      const html = String(rows?.[0]?.html_body || "");
      sigCache.set(idNum, html);
      return html;
    };

    for (const rec of candidates) {
      const suppressed = await isRecipientSuppressed(workspaceId, rec.email);
      if (suppressed) {
        await sql.query(
          "UPDATE cold_campaign_recipients SET status = 'Skipped', last_error = 'Workspace suppression list', updated_at = NOW() WHERE id = $1",
          [rec.id]
        );
        skippedNow++;
        dispatchLog.push({ recipient_id: rec.id, email: rec.email, status: "Skipped (Suppressed)" });
        continue;
      }

      const sigHtml = await getSigHtml(rec.signature_id || camp.signature_id);
      const composedHtml = composeColdEmailHtml(rec.message, sigHtml);

      if (dryRun) {
        sentNow++;
        dispatchLog.push({
          recipient_id: rec.id,
          email: rec.email,
          subject: rec.subject,
          status: "DRY_RUN_READY",
          has_signature_attached: Boolean(sigHtml),
          preview_html_length: composedHtml.length,
        });
        continue;
      }

      try {
        let gmailRes = await sendViaGmail(
          activeAccount.senderEmail,
          currentAccessToken,
          rec.email,
          rec.subject,
          composedHtml
        );

        if (gmailRes.status === 401 && activeAccount.tokens.refresh_token) {
          const oauthSrc = activeAccount.tokens.oauth_client_source === "customer" ? "customer" : "shared";
          const creds = await resolveWorkspaceGmailOAuthCredentials(workspaceId, oauthSrc);
          if (creds.clientId && creds.clientSecret) {
            const refRes = await fetch("https://oauth2.googleapis.com/token", {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams({
                client_id: creds.clientId,
                client_secret: creds.clientSecret,
                refresh_token: activeAccount.tokens.refresh_token,
                grant_type: "refresh_token",
              }),
            });
            if (refRes.ok) {
              const refData = await refRes.json();
              currentAccessToken = refData.access_token;
              await saveNeonGmailAccount(workspaceId, {
                senderName: activeAccount.senderName,
                senderEmail: activeAccount.senderEmail,
                tokenData: { ...activeAccount.tokens, access_token: currentAccessToken, obtained_at: Date.now() },
                dailyLimit: activeAccount.dailyLimit || 500,
              });
              gmailRes = await sendViaGmail(
                activeAccount.senderEmail,
                currentAccessToken,
                rec.email,
                rec.subject,
                composedHtml
              );
            } else {
              await markNeonGmailAccountHealth(
                workspaceId,
                activeAccount.accountId,
                "RECONNECT_REQUIRED",
                "Google OAuth refresh token revoked or expired"
              );
            }
          }
        }

        if (gmailRes.ok) {
          const gJson = await gmailRes.json().catch(() => ({}));
          const msgId = gJson.id || "";
          await sql.query(
            `UPDATE cold_campaign_recipients
             SET status = 'Submitted', gmail_message_id = $1, approved_for_date = $2, sent_at = NOW(), updated_at = NOW()
             WHERE id = $3`,
            [msgId, todayUtc, rec.id]
          );
          await sql.query(
            `INSERT INTO cold_campaign_send_logs (campaign_id, recipient_id, workspace_id, sender_account_id, status, gmail_message_id)
             VALUES ($1,$2,$3,$4,'Submitted',$5)`,
            [campaignId, rec.id, workspaceId, activeAccount.accountId, msgId]
          );
          sentNow++;
          dispatchLog.push({ recipient_id: rec.id, email: rec.email, status: "Submitted", gmail_message_id: msgId });
        } else {
          const errText = await gmailRes.text();
          await sql.query(
            "UPDATE cold_campaign_recipients SET status = 'Failed', last_error = $1, updated_at = NOW() WHERE id = $2",
            [`Gmail HTTP ${gmailRes.status}: ${errText.slice(0, 200)}`, rec.id]
          );
          failedNow++;
          dispatchLog.push({ recipient_id: rec.id, email: rec.email, status: "Failed", http: gmailRes.status });
        }
      } catch (sendErr: any) {
        await sql.query(
          "UPDATE cold_campaign_recipients SET status = 'Failed', last_error = $1, updated_at = NOW() WHERE id = $2",
          [String(sendErr?.message || "Send failed").slice(0, 200), rec.id]
        );
        failedNow++;
      }
    }

    if (!dryRun) {
      const remRows = await sql.query(
        `SELECT COUNT(*)::int AS cnt FROM cold_campaign_recipients
         WHERE campaign_id = $1 AND selected = TRUE AND opted_out = FALSE AND status IN ('Ready', 'Draft', 'Queued')`,
        [campaignId]
      );
      const stillPending = Number(remRows[0]?.cnt || 0);
      await sql.query(
        `UPDATE cold_campaigns
         SET sent_count = sent_count + $1,
             failed_count = failed_count + $2,
             sent_today_count = CASE WHEN sent_today_date = $3 THEN sent_today_count + $1 ELSE $1 END,
             sent_today_date = $3,
             last_approved_send_at = CASE WHEN $1 > 0 THEN NOW() ELSE last_approved_send_at END,
             status = CASE WHEN $4 = 0 THEN 'COMPLETED' ELSE status END,
             updated_at = NOW()
         WHERE id = $5`,
        [sentNow, failedNow, todayUtc, stillPending, campaignId]
      );
    }

    return NextResponse.json({
      dry_run: dryRun,
      sent_count_now: sentNow,
      skipped_count_now: skippedNow,
      failed_count_now: failedNow,
      daily_limit: campaignDailyLimit,
      daily_remaining_after: Math.max(0, campaignRemainingToday - (dryRun ? 0 : sentNow)),
      results: dispatchLog,
    });
  } catch (err: any) {
    console.error("[Cold Campaigns Send-Daily POST]", err);
    return NextResponse.json({ detail: err?.message || "Approved send failed" }, { status: 500 });
  }
}
