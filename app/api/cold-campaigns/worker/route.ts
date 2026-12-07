import { NextResponse } from "next/server";
import {
  getNeonSql,
  isNeonConfigured,
  getNeonAllActiveGmailTokens,
  saveNeonGmailAccount,
  markNeonGmailAccountHealth,
  isRecipientSuppressed,
} from "@/lib/neon-db";
import { resolveWorkspaceGmailOAuthCredentials } from "@/lib/platform-settings-db";
import { composeColdEmailHtml } from "@/lib/cold-email-composer";

export const dynamic = "force-dynamic";

function computeNextDelayMinutes(campaign: any): number {
  if (campaign.timing_mode === "RANDOM") {
    const min = Math.max(1, Number(campaign.random_min_minutes) || 6);
    const max = Math.max(min, Number(campaign.random_max_minutes) || 8);
    return min + Math.floor(Math.random() * (max - min + 1));
  }
  return Math.max(1, Number(campaign.fixed_delay_minutes) || 4);
}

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

export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET || "";
  const authHeader = req.headers.get("authorization") || "";
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ detail: "Unauthorized worker call" }, { status: 401 });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ processed: 0, reason: "DB not configured" });
  }

  const sql = getNeonSql()!;
  const dueCampaigns = await sql.query(
    `SELECT * FROM cold_campaigns
     WHERE status = 'RUNNING' AND (next_send_at IS NULL OR next_send_at <= NOW())
     ORDER BY next_send_at ASC NULLS FIRST LIMIT 10`
  );

  let processed = 0;
  const results: any[] = [];

  const todayUtc = new Date().toISOString().slice(0, 10);
  for (const camp of dueCampaigns) {
    // Respect daily UTC limit on campaign cleanly
    const sentTodayCamp = camp.sent_today_date === todayUtc ? Number(camp.sent_today_count || 0) : 0;
    const dailyCapCamp = Math.max(1, Number(camp.daily_limit || 10));
    if (sentTodayCamp >= dailyCapCamp) {
      await sql.query(
        `UPDATE cold_campaigns SET next_send_at = NOW() + INTERVAL '6 hours', updated_at = NOW() WHERE id = $1`,
        [camp.id]
      );
      results.push({ campaign_id: camp.id, status: "DAILY_CAP_REACHED_WAITING_TOMORROW" });
      continue;
    }

    const claimed = await sql.query(
      `UPDATE cold_campaign_recipients
       SET status = 'Sending', updated_at = NOW()
       WHERE id = (
         SELECT id FROM cold_campaign_recipients
         WHERE campaign_id = $1 AND status = 'Queued' AND selected = true
         ORDER BY id ASC LIMIT 1
       )
       RETURNING *`,
      [camp.id]
    );

    if (!claimed || claimed.length === 0) {
      await sql.query(
        "UPDATE cold_campaigns SET status = 'COMPLETED', updated_at = NOW() WHERE id = $1",
        [camp.id]
      );
      results.push({ campaign_id: camp.id, status: "COMPLETED" });
      continue;
    }

    const rec = claimed[0];
    processed++;

    // Suppression compliance check
    const suppressed = await isRecipientSuppressed(camp.workspace_id, rec.email);
    if (suppressed) {
      await sql.query(
        "UPDATE cold_campaign_recipients SET status = 'Skipped', last_error = 'Workspace suppression list', updated_at = NOW() WHERE id = $1",
        [rec.id]
      );
      continue;
    }

    // Fetch workspace connected Gmail OAuth accounts (using real schema & decryptToken helper)
    const allAccounts = await getNeonAllActiveGmailTokens(camp.workspace_id);
    const activeAccount = camp.sender_account_id
      ? allAccounts.find((a: any) => Number(a.accountId) === Number(camp.sender_account_id))
      : allAccounts[0];

    if (!activeAccount || !activeAccount.tokens?.access_token) {
      await sql.query(
        "UPDATE cold_campaign_recipients SET status = 'Failed', last_error = 'No connected Gmail OAuth account in workspace', updated_at = NOW() WHERE id = $1",
        [rec.id]
      );
      await sql.query(
        "UPDATE cold_campaigns SET failed_count = failed_count + 1, status = 'PAUSED', updated_at = NOW() WHERE id = $1",
        [camp.id]
      );
      continue;
    }

    let accessToken = activeAccount.tokens.access_token;

    // Append sanitized signature cleanly ONCE at the end
    let signatureHtml = "";
    const sigId = rec.signature_id || camp.signature_id;
    if (sigId) {
      const sigs = await sql.query(
        "SELECT html_body FROM email_signatures WHERE id = $1 AND workspace_id = $2 LIMIT 1",
        [sigId, camp.workspace_id]
      );
      if (sigs?.[0]?.html_body) signatureHtml = sigs[0].html_body;
    }
    const bodyHtml = composeColdEmailHtml(rec.message, signatureHtml);

    try {
      let gmailRes = await sendViaGmail(
        activeAccount.senderEmail,
        accessToken,
        rec.email,
        rec.subject,
        bodyHtml
      );

      // Auto-refresh expired access token via refresh_token on 401
      if (gmailRes.status === 401 && activeAccount.tokens.refresh_token) {
        const oauthSrc = activeAccount.tokens.oauth_client_source === "customer" ? "customer" : "shared";
        const creds = await resolveWorkspaceGmailOAuthCredentials(camp.workspace_id, oauthSrc);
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
            accessToken = refData.access_token;
            await saveNeonGmailAccount(camp.workspace_id, {
              senderName: activeAccount.senderName,
              senderEmail: activeAccount.senderEmail,
              tokenData: { ...activeAccount.tokens, access_token: accessToken, obtained_at: Date.now() },
              dailyLimit: activeAccount.dailyLimit || 500,
            });
            gmailRes = await sendViaGmail(
              activeAccount.senderEmail,
              accessToken,
              rec.email,
              rec.subject,
              bodyHtml
            );
          } else {
            await markNeonGmailAccountHealth(
              camp.workspace_id,
              activeAccount.accountId,
              "RECONNECT_REQUIRED",
              "Google OAuth refresh token revoked or expired"
            );
          }
        }
      }

      if (gmailRes.ok) {
        const gmailJson = await gmailRes.json();
        const msgId = gmailJson.id || "";
        await sql.query(
          `UPDATE cold_campaign_recipients
           SET status = 'Submitted', gmail_message_id = $1, sent_at = NOW(), updated_at = NOW()
           WHERE id = $2`,
          [msgId, rec.id]
        );
        await sql.query(
          `INSERT INTO cold_campaign_send_logs (campaign_id, recipient_id, workspace_id, sender_account_id, status, gmail_message_id)
           VALUES ($1,$2,$3,$4,'Submitted',$5)`,
          [camp.id, rec.id, camp.workspace_id, activeAccount.accountId, msgId]
        );
        const delayMins = computeNextDelayMinutes(camp);
        await sql.query(
          `UPDATE cold_campaigns
           SET sent_count = sent_count + 1,
               sent_today_count = CASE WHEN sent_today_date = $3 THEN sent_today_count + 1 ELSE 1 END,
               sent_today_date = $3,
               next_send_at = NOW() + ($1 || ' minutes')::interval,
               updated_at = NOW()
           WHERE id = $2`,
          [String(delayMins), camp.id, todayUtc]
        );
        results.push({ campaign_id: camp.id, recipient_id: rec.id, status: "Submitted", next_delay_min: delayMins });
      } else {
        const errText = await gmailRes.text();
        const isTransient = gmailRes.status === 429 || gmailRes.status >= 500;
        const nextRetry = Number(rec.retry_count || 0) + 1;
        const newStatus = isTransient && nextRetry <= 3 ? "Queued" : "Failed";
        await sql.query(
          `UPDATE cold_campaign_recipients
           SET status = $1, retry_count = $2, last_error = $3, updated_at = NOW()
           WHERE id = $4`,
          [newStatus, nextRetry, `Gmail HTTP ${gmailRes.status}: ${errText.slice(0, 200)}`, rec.id]
        );
        if (newStatus === "Failed") {
          await sql.query(
            "UPDATE cold_campaigns SET failed_count = failed_count + 1, updated_at = NOW() WHERE id = $1",
            [camp.id]
          );
        }
        results.push({ campaign_id: camp.id, recipient_id: rec.id, status: newStatus, error: gmailRes.status });
      }
    } catch (e: any) {
      await sql.query(
        "UPDATE cold_campaign_recipients SET status = 'Failed', last_error = $1, updated_at = NOW() WHERE id = $2",
        [e?.message || "Network error", rec.id]
      );
    }
  }

  return NextResponse.json({ processed, results });
}
