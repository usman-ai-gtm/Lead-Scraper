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
import { stripToPlainText } from "@/lib/personalized-email-v2";
import {
  inspectCampaignPreSendSafety,
  isEmailOrDomainSuppressed,
  pickSenderMailboxWithEspMatching,
  evaluateAndApplyCircuitBreaker,
  validateRecipientBeforeSendStrict,
} from "@/lib/campaign-safety";

export const dynamic = "force-dynamic";

async function sendViaGmail(
  senderEmail: string,
  accessToken: string,
  recipientEmail: string,
  subject: string,
  bodyContent: string,
  options?: { plainTextOnly?: boolean; inReplyTo?: string | null; threadId?: string | null }
) {
  const mimeHeaders = [
    `From: ${senderEmail}`,
    `To: ${recipientEmail}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`,
    ...(options?.inReplyTo ? [`In-Reply-To: ${options.inReplyTo}`, `References: ${options.inReplyTo}`] : []),
    "MIME-Version: 1.0",
    options?.plainTextOnly
      ? "Content-Type: text/plain; charset=UTF-8"
      : "Content-Type: text/html; charset=UTF-8",
    "",
    bodyContent,
  ];
  const rawMime = mimeHeaders.join("\r\n");

  const encodedMessage = Buffer.from(rawMime)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  const payload: Record<string, any> = { raw: encodedMessage };
  if (options?.threadId) payload.threadId = options.threadId;

  return fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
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

    // Safety inspection & mandatory approval gate (dry_run stays allowed for QA / preflight verification)
    const allAccounts = await getNeonAllActiveGmailTokens(workspaceId);
    const settingsRows = await sql
      .query("SELECT allow_role_based_emails FROM automation_settings WHERE workspace_id = $1 LIMIT 1", [workspaceId])
      .catch(() => []);
    const allowRoleBasedEmails = Boolean(settingsRows?.[0]?.allow_role_based_emails);

    const safety = await inspectCampaignPreSendSafety(
      sql,
      workspaceId,
      camp,
      planDailyLimit,
      allAccounts,
      getNeonEmailsSentTodayUtc
    );

    if (!dryRun && camp.approval_status && camp.approval_status !== "APPROVED") {
      return NextResponse.json(
        {
          detail: "Campaign requires explicit approval before live email dispatch (use dry_run: true or approve campaign first).",
          safety_inspection: safety,
        },
        { status: 400 }
      );
    }
    if (!dryRun && camp.pause_reason) {
      return NextResponse.json(
        { detail: `Campaign paused by deliverability circuit breaker: ${camp.pause_reason}`, safety_inspection: safety },
        { status: 409 }
      );
    }

    const activeAccount = camp.sender_account_id
      ? allAccounts.find((a: any) => Number(a.accountId) === Number(camp.sender_account_id))
      : allAccounts[0];

    if (!dryRun && (!activeAccount || !activeAccount.tokens?.access_token)) {
      return NextResponse.json(
        { detail: "No connected Gmail OAuth account found for this campaign. Connect Gmail in Email Accounts first.", safety_inspection: safety },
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

    const batchMax = Math.min(effectiveAllowanceToday, Math.max(1, Number(body.max_now || effectiveAllowanceToday)), 25);

    const candidates = await sql.query(
      `SELECT * FROM cold_campaign_recipients
       WHERE campaign_id = $1 AND workspace_id = $2
         AND selected = TRUE AND opted_out = FALSE AND COALESCE(replied, FALSE) = FALSE AND COALESCE(bounced, FALSE) = FALSE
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
    let circuitBreakerTripped: any = null;
    const dispatchLog: any[] = [];
    let currentAccessToken = activeAccount?.tokens?.access_token || "";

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
      // 1. Check email & domain suppressions
      const legacySuppressed = await isRecipientSuppressed(workspaceId, rec.email);
      const domainSup = await isEmailOrDomainSuppressed(sql, workspaceId, rec.email);
      if (legacySuppressed || domainSup.suppressed) {
        await sql.query(
          "UPDATE cold_campaign_recipients SET status = 'Skipped', last_error = $2, updated_at = NOW() WHERE id = $1",
          [rec.id, domainSup.matchType === "DOMAIN" ? "Workspace domain suppression" : "Workspace email suppression"]
        );
        skippedNow++;
        dispatchLog.push({ recipient_id: rec.id, email: rec.email, status: `Skipped (${domainSup.matchType || "EMAIL"}_SUPPRESSED)` });
        continue;
      }

      // 2. Check strict verification & role-email eligibility
      const strictEval = validateRecipientBeforeSendStrict({
        email: rec.email,
        verificationStatus: rec.email_verification_status || (rec.sending_eligible === false ? "INVALID" : "DOMAIN_MX_VALID"),
        sourceUrl: rec.source_urls_json?.email_source_url || rec.website || "campaign_import",
        allowRoleBasedEmails,
      });
      if (!strictEval.eligible || rec.sending_eligible === false) {
        await sql.query(
          "UPDATE cold_campaign_recipients SET status = 'Skipped', sending_eligible = FALSE, last_error = $2, updated_at = NOW() WHERE id = $1",
          [rec.id, strictEval.reason]
        );
        skippedNow++;
        dispatchLog.push({ recipient_id: rec.id, email: rec.email, status: "Skipped (EMAIL_NOT_ELIGIBLE)", reason: strictEval.reason });
        continue;
      }

      // 3. ESP matching & plain-text first-touch enforcement (zero open/click tracking)
      const espPick = camp.esp_matching_enabled !== false
        ? await pickSenderMailboxWithEspMatching(allAccounts, rec.email, camp.sender_account_id)
        : { account: activeAccount, mxProvider: "UNKNOWN" };
      const chosenSender = espPick.account || activeAccount;
      if (chosenSender?.tokens?.access_token) {
        currentAccessToken = chosenSender.tokens.access_token;
      }

      const stepNumber = Number(rec.step_number || 1);
      const activeSigId = rec.signature_id || camp.signature_id;
      const sigHtml = await getSigHtml(activeSigId);
      const enforcePlainText = stepNumber === 1 && camp.plain_text_first_touch !== false;
      const plainSig = sigHtml ? stripToPlainText(sigHtml.replace(/<br\s*\/?>/gi, "\n")) : "";
      const bodyPayload = enforcePlainText
        ? `${stripToPlainText(rec.message)}${plainSig ? `\n\n--\n${plainSig}` : ""}`
        : composeColdEmailHtml(rec.message, sigHtml);

      if (dryRun) {
        sentNow++;
        dispatchLog.push({
          recipient_id: rec.id,
          email: rec.email,
          subject: rec.subject,
          status: "DRY_RUN_READY",
          plain_text_mode: enforcePlainText,
          open_tracking_enabled: false,
          click_tracking_enabled: false,
          esp_mx_provider: espPick.mxProvider,
          has_signature_attached: Boolean(sigHtml),
          preview_length: bodyPayload.length,
        });
        continue;
      }

      try {
        let gmailRes = await sendViaGmail(
          chosenSender.senderEmail,
          currentAccessToken,
          rec.email,
          rec.subject,
          bodyPayload,
          {
            plainTextOnly: enforcePlainText,
            inReplyTo: rec.in_reply_to_header || rec.parent_message_id || null,
            threadId: rec.gmail_thread_id || null,
          }
        );

        if (gmailRes.status === 401 && chosenSender.tokens.refresh_token) {
          const oauthSrc = chosenSender.tokens.oauth_client_source === "customer" ? "customer" : "shared";
          const creds = await resolveWorkspaceGmailOAuthCredentials(workspaceId, oauthSrc);
          if (creds.clientId && creds.clientSecret) {
            const refRes = await fetch("https://oauth2.googleapis.com/token", {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams({
                client_id: creds.clientId,
                client_secret: creds.clientSecret,
                refresh_token: chosenSender.tokens.refresh_token,
                grant_type: "refresh_token",
              }),
            });
            if (refRes.ok) {
              const refData = await refRes.json();
              currentAccessToken = refData.access_token;
              await saveNeonGmailAccount(workspaceId, {
                senderName: chosenSender.senderName,
                senderEmail: chosenSender.senderEmail,
                tokenData: { ...chosenSender.tokens, access_token: currentAccessToken, obtained_at: Date.now() },
                dailyLimit: chosenSender.dailyLimit || 500,
              });
              gmailRes = await sendViaGmail(
                chosenSender.senderEmail,
                currentAccessToken,
                rec.email,
                rec.subject,
                bodyPayload,
                { plainTextOnly: enforcePlainText, inReplyTo: rec.in_reply_to_header || null, threadId: rec.gmail_thread_id || null }
              );
            } else {
              await markNeonGmailAccountHealth(
                workspaceId,
                chosenSender.accountId,
                "RECONNECT_REQUIRED",
                "Google OAuth refresh token revoked or expired"
              );
            }
          }
        }

        if (gmailRes.ok) {
          const gJson = await gmailRes.json().catch(() => ({}));
          const msgId = gJson.id || "";
          const threadId = gJson.threadId || rec.gmail_thread_id || "";
          await sql.query(
            `UPDATE cold_campaign_recipients
             SET status = 'Submitted', gmail_message_id = $1, gmail_thread_id = $2,
                 recipient_mx_provider = $3, approved_for_date = $4, sent_at = NOW(), updated_at = NOW()
             WHERE id = $5`,
            [msgId, threadId, espPick.mxProvider, todayUtc, rec.id]
          );
          await sql.query(
            `UPDATE cold_campaigns SET consecutive_bounces = 0, updated_at = NOW() WHERE id = $1`,
            [campaignId]
          ).catch(() => {});
          await sql.query(
            `INSERT INTO cold_campaign_send_logs (campaign_id, recipient_id, workspace_id, sender_account_id, status, gmail_message_id)
             VALUES ($1,$2,$3,$4,'Submitted',$5)`,
            [campaignId, rec.id, workspaceId, chosenSender.accountId, msgId]
          );
          sentNow++;
          dispatchLog.push({ recipient_id: rec.id, email: rec.email, status: "Submitted", gmail_message_id: msgId, gmail_thread_id: threadId });
        } else {
          const errText = await gmailRes.text();
          const cb = await evaluateAndApplyCircuitBreaker(sql, {
            workspaceId,
            campaignId,
            senderAccountId: chosenSender.accountId,
            httpStatus: gmailRes.status,
            rawError: errText,
          });
          await sql.query(
            "UPDATE cold_campaign_recipients SET status = 'Failed', last_error = $1, updated_at = NOW() WHERE id = $2",
            [`Gmail HTTP ${gmailRes.status}: ${errText.slice(0, 200)}`, rec.id]
          );
          failedNow++;
          dispatchLog.push({ recipient_id: rec.id, email: rec.email, status: "Failed", http: gmailRes.status });
          if (cb.tripped) {
            circuitBreakerTripped = cb;
            break;
          }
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
             status = CASE WHEN $4 = 0 AND pause_reason IS NULL THEN 'COMPLETED' ELSE status END,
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
      circuit_breaker_tripped: circuitBreakerTripped,
      safety_inspection: safety,
      results: dispatchLog,
    });
  } catch (err: any) {
    console.error("[Cold Campaigns Send-Daily POST]", err);
    return NextResponse.json({ detail: err?.message || "Approved send failed" }, { status: 500 });
  }
}
