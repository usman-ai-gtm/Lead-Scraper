/**
 * USMAN AI GTM — Campaign Deliverability Safety, Health Checks, ESP Routing & Circuit Breakers
 *
 * Implements 2026 Deliverability Mandates:
 * - Zero Open Tracking Pixels / Link Click Redirects by default.
 * - Mandatory Campaign Approval gate before live sending (unless safe dry_run verification).
 * - Strict workspace Email + Domain Suppression checking.
 * - Randomized jitter scheduling (180s - 540s) and daily cap safety checks.
 * - ESP matching (route Google MX recipients to Google senders when configured).
 * - Automated Circuit Breakers: auto-pause campaign/mailbox on >2.0% hard bounce rate,
 *   >=3 consecutive bounces, SMTP 550 / spam block, OAuth failure, or daily quota limit.
 * - Immediate sequence halt on reply, opt-out, or bounce + negative reply DNC classification.
 */

import { detectMxProvider, evaluateSendingEligibility, lookupMxReal } from "@/lib/strict-email-engine";

export interface CircuitBreakerEvaluation {
  tripped: boolean;
  triggerType?:
    | "HARD_BOUNCE_RATE"
    | "CONSECUTIVE_BOUNCES"
    | "SMTP_550_SPAM_BLOCK"
    | "OAUTH_FAILURE"
    | "DAILY_QUOTA_REACHED";
  reason?: string;
  actionTaken?: "AUTO_PAUSED_CAMPAIGN" | "AUTO_PAUSED_MAILBOX";
}

export interface CampaignPreSendInspection {
  allowedToSendLive: boolean;
  blockers: string[];
  warnings: string[];
  requiresApproval: boolean;
  plainTextFirstTouch: boolean;
  openTrackingDisabled: boolean;
  clickTrackingDisabled: boolean;
  recommendedJitterRangeSec: [number, number];
  mailboxHealth: Array<{
    accountId: number;
    senderEmail: string;
    domain: string;
    espProvider: string;
    healthStatus: string;
    sentToday: number;
    dailyCap: number;
    warmupCompleted: boolean;
    pauseReason: string | null;
  }>;
}

const NEGATIVE_REPLY_PATTERNS = [
  /\bremove me\b/i,
  /\bunsubscribe\b/i,
  /\bopt[\s-]?out\b/i,
  /\bnot interested\b/i,
  /\bdo not contact\b/i,
  /\bstop (?:emailing|messaging|contacting)\b/i,
  /\btake me off\b/i,
  /\bno longer\b/i,
];

const SMTP_SPAM_OR_BOUNCE_PATTERNS = [
  /\b550\b/i,
  /\b5\.7\.\d\b/i,
  /\b5\.1\.1\b/i,
  /\bspam\b/i,
  /\bblacklisted\b/i,
  /\bblocked\b/i,
  /\bpolicy rejection\b/i,
  /\bmailbox unavailable\b/i,
  /\buser unknown\b/i,
  /\brejected\b/i,
];

export function classifyReplyIntent(text: string): "NEGATIVE_OPTOUT" | "POSITIVE_OR_NEUTRAL_REPLY" | "NONE" {
  const clean = String(text || "").trim();
  if (!clean) return "NONE";
  if (NEGATIVE_REPLY_PATTERNS.some((re) => re.test(clean))) {
    return "NEGATIVE_OPTOUT";
  }
  return "POSITIVE_OR_NEUTRAL_REPLY";
}

export function isSmtp550OrSpamError(httpStatus: number, rawErrorText: string): boolean {
  if (httpStatus === 429 || httpStatus === 401) return false;
  const txt = String(rawErrorText || "");
  return SMTP_SPAM_OR_BOUNCE_PATTERNS.some((re) => re.test(txt));
}

export function pickRandomizedJitterSeconds(minSec = 180, maxSec = 540): number {
  const min = Math.max(60, Math.floor(Number(minSec) || 180));
  const max = Math.max(min, Math.floor(Number(maxSec) || 540));
  return min + Math.floor(Math.random() * (max - min + 1));
}

export async function isEmailOrDomainSuppressed(
  sql: any,
  workspaceId: number,
  email: string
): Promise<{ suppressed: boolean; matchType: "EMAIL" | "DOMAIN" | null; reason?: string }> {
  const clean = String(email || "").trim().toLowerCase();
  if (!clean || !clean.includes("@")) {
    return { suppressed: true, matchType: "EMAIL", reason: "Invalid email" };
  }
  const domain = clean.split("@")[1];
  if (!sql) return { suppressed: false, matchType: null };

  const [emailRows, domRows] = await Promise.all([
    sql
      .query(
        "SELECT reason FROM email_suppressions WHERE workspace_id = $1 AND LOWER(email) = $2 LIMIT 1",
        [workspaceId, clean]
      )
      .catch(() => []),
    sql
      .query(
        "SELECT reason FROM domain_suppressions WHERE workspace_id = $1 AND LOWER(domain) = $2 LIMIT 1",
        [workspaceId, domain]
      )
      .catch(() => []),
  ]);

  if (emailRows?.[0]) {
    return { suppressed: true, matchType: "EMAIL", reason: String(emailRows[0].reason || "Email suppressed") };
  }
  if (domRows?.[0]) {
    return { suppressed: true, matchType: "DOMAIN", reason: String(domRows[0].reason || "Domain suppressed") };
  }
  return { suppressed: false, matchType: null };
}

export async function addDomainSuppression(
  sql: any,
  workspaceId: number,
  domainOrEmail: string,
  reason: string,
  sourceEmail?: string
): Promise<boolean> {
  if (!sql) return false;
  const raw = String(domainOrEmail || "").trim().toLowerCase();
  const domain = raw.includes("@") ? raw.split("@")[1] : raw;
  if (!domain || !domain.includes(".")) return false;
  await sql
    .query(
      `INSERT INTO domain_suppressions (workspace_id, domain, reason, source_email, created_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (workspace_id, domain) DO UPDATE SET reason = EXCLUDED.reason`,
      [workspaceId, domain, reason, sourceEmail || null]
    )
    .catch(() => {});
  return true;
}

/**
 * Evaluates pre-send mailbox & campaign blockers transparently before dispatch.
 */
export async function inspectCampaignPreSendSafety(
  sql: any,
  workspaceId: number,
  campaign: any,
  planDailyLimit: number,
  accounts: Array<{ accountId: number; senderEmail: string; dailyLimit?: number; healthStatus?: string; tokens?: any; warmup_completed?: boolean; pause_reason?: string; domain_name?: string; esp_provider?: string }>,
  sentTodayResolver: (wsId: number, email: string) => Promise<number>
): Promise<CampaignPreSendInspection> {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const mailboxHealth: CampaignPreSendInspection["mailboxHealth"] = [];

  const approvalStatus = String(campaign?.approval_status || "PENDING_APPROVAL").toUpperCase();
  const requiresApproval = approvalStatus !== "APPROVED";
  if (requiresApproval) {
    blockers.push(`Campaign approval status is ${approvalStatus}. Approve drafts before live send.`);
  }

  if (campaign?.pause_reason) {
    blockers.push(`Campaign paused by safety guard: ${campaign.pause_reason}`);
  }

  if (Number(planDailyLimit) <= 0) {
    blockers.push("Current subscription plan does not permit live outbound emails.");
  }

  const domainCounts = new Map<string, number>();
  for (const acc of accounts) {
    const dom = String(acc.domain_name || acc.senderEmail.split("@")[1] || "").toLowerCase();
    domainCounts.set(dom, (domainCounts.get(dom) || 0) + 1);
  }

  let hasHealthySender = false;
  for (const acc of accounts) {
    const dom = String(acc.domain_name || acc.senderEmail.split("@")[1] || "").toLowerCase();
    const sentToday = await sentTodayResolver(workspaceId, acc.senderEmail);
    const cap = Math.min(Number(planDailyLimit || 30), Number(acc.dailyLimit || 30));
    const hStatus = String(acc.healthStatus || "CONNECTED").toUpperCase();
    const paused = Boolean(acc.pause_reason);

    if (dom === "gmail.com" || dom === "googlemail.com") {
      warnings.push(
        `${acc.senderEmail}: consumer @gmail.com address uses Google-managed DNS (custom domain via Google Workspace recommended for dedicated DKIM/DMARC & higher scale).`
      );
    }
    if ((domainCounts.get(dom) || 0) > 3 && dom !== "gmail.com") {
      warnings.push(`Domain "${dom}" exceeds recommended soft cap of 3 sender mailboxes per domain.`);
    }
    if (!acc.warmup_completed) {
      warnings.push(`${acc.senderEmail}: warmup_completed is not verified (>=14 days warmup recommended before bulk volume).`);
    }
    if (hStatus === "CONNECTED" && !paused && sentToday < cap && acc.tokens?.access_token) {
      hasHealthySender = true;
    }

    mailboxHealth.push({
      accountId: acc.accountId,
      senderEmail: acc.senderEmail,
      domain: dom,
      espProvider: acc.esp_provider || "GOOGLE",
      healthStatus: hStatus,
      sentToday,
      dailyCap: cap,
      warmupCompleted: Boolean(acc.warmup_completed),
      pauseReason: acc.pause_reason || null,
    });
  }

  if (!hasHealthySender) {
    blockers.push("No connected, unpaused Gmail OAuth mailbox with remaining daily capacity is available.");
  }

  return {
    allowedToSendLive: blockers.length === 0,
    blockers,
    warnings,
    requiresApproval,
    plainTextFirstTouch: campaign?.plain_text_first_touch !== false,
    openTrackingDisabled: campaign?.disable_open_tracking !== false,
    clickTrackingDisabled: campaign?.disable_click_tracking !== false,
    recommendedJitterRangeSec: [
      Number(campaign?.min_jitter_seconds || 180),
      Number(campaign?.max_jitter_seconds || 540),
    ],
    mailboxHealth,
  };
}

/**
 * Selects the best sender mailbox respecting ESP matching & daily safe limits.
 */
export async function pickSenderMailboxWithEspMatching(
  accounts: Array<any>,
  recipientEmail: string,
  preferredAccountId?: number | null
): Promise<{ account: any | null; mxProvider: "GOOGLE" | "MICROSOFT" | "OTHER" | "UNKNOWN" }> {
  if (!accounts || accounts.length === 0) return { account: null, mxProvider: "UNKNOWN" };
  if (preferredAccountId) {
    const exact = accounts.find((a) => Number(a.accountId) === Number(preferredAccountId) && !a.pause_reason);
    if (exact) {
      const dom = recipientEmail.split("@")[1] || "";
      const mx = await lookupMxReal(dom, 1500);
      return { account: exact, mxProvider: detectMxProvider(mx.hosts) };
    }
  }

  const eligible = accounts.filter((a) => !a.pause_reason && a.tokens?.access_token);
  if (eligible.length === 0) return { account: null, mxProvider: "UNKNOWN" };

  const dom = recipientEmail.split("@")[1] || "";
  const mx = await lookupMxReal(dom, 1500);
  const mxProv = detectMxProvider(mx.hosts);

  if (mxProv === "GOOGLE") {
    const gSender = eligible.find((a) => String(a.esp_provider || "GOOGLE").toUpperCase() === "GOOGLE");
    if (gSender) return { account: gSender, mxProvider: mxProv };
  }
  if (mxProv === "MICROSOFT") {
    const mSender = eligible.find((a) => String(a.esp_provider || "").toUpperCase() === "MICROSOFT");
    if (mSender) return { account: mSender, mxProvider: mxProv };
  }
  return { account: eligible[0], mxProvider: mxProv };
}

/**
 * Evaluates circuit-breaker rules & immediately pauses campaign/mailbox when safety thresholds breach.
 */
export async function evaluateAndApplyCircuitBreaker(
  sql: any,
  params: {
    workspaceId: number;
    campaignId: number;
    senderAccountId?: number | null;
    httpStatus?: number;
    rawError?: string;
    isBounce?: boolean;
    maxBounceRatePct?: number;
    maxConsecutiveBounces?: number;
  }
): Promise<CircuitBreakerEvaluation> {
  const maxRate = Number(params.maxBounceRatePct ?? 2.0);
  const maxConsec = Number(params.maxConsecutiveBounces ?? 3);
  const rawErr = String(params.rawError || "");

  // 1. OAuth Failure
  if (params.httpStatus === 401 || /invalid_grant|unauthorized|token.*revoked|oauth/i.test(rawErr)) {
    const reason = `OAuth failure paused campaign (${rawErr.slice(0, 120) || "HTTP 401"})`;
    if (sql) {
      await sql.query("UPDATE cold_campaigns SET status = 'PAUSED', pause_reason = $1, updated_at = NOW() WHERE id = $2", [reason, params.campaignId]).catch(() => {});
      await sql.query(
        `INSERT INTO campaign_circuit_breaker_events (workspace_id, campaign_id, sender_account_id, trigger_type, details_json, action_taken)
         VALUES ($1,$2,$3,'OAUTH_FAILURE',$4::jsonb,'AUTO_PAUSED_CAMPAIGN')`,
        [params.workspaceId, params.campaignId, params.senderAccountId ?? null, JSON.stringify({ reason, httpStatus: params.httpStatus })]
      ).catch(() => {});
    }
    return { tripped: true, triggerType: "OAUTH_FAILURE", reason, actionTaken: "AUTO_PAUSED_CAMPAIGN" };
  }

  // 2. Daily Quota Hit (429 / Quota exceeded)
  if (params.httpStatus === 429 || /rate limit|daily.*limit|quota exceeded|user-rate limit/i.test(rawErr)) {
    const reason = `Provider daily/rate quota paused campaign (${rawErr.slice(0, 120) || "HTTP 429"})`;
    if (sql) {
      await sql.query("UPDATE cold_campaigns SET status = 'PAUSED', pause_reason = $1, updated_at = NOW() WHERE id = $2", [reason, params.campaignId]).catch(() => {});
      await sql.query(
        `INSERT INTO campaign_circuit_breaker_events (workspace_id, campaign_id, sender_account_id, trigger_type, details_json, action_taken)
         VALUES ($1,$2,$3,'DAILY_QUOTA_REACHED',$4::jsonb,'AUTO_PAUSED_CAMPAIGN')`,
        [params.workspaceId, params.campaignId, params.senderAccountId ?? null, JSON.stringify({ reason, httpStatus: params.httpStatus })]
      ).catch(() => {});
    }
    return { tripped: true, triggerType: "DAILY_QUOTA_REACHED", reason, actionTaken: "AUTO_PAUSED_CAMPAIGN" };
  }

  // 3. SMTP 550 / Spam-Block
  if (isSmtp550OrSpamError(params.httpStatus || 0, rawErr)) {
    const reason = `SMTP 550 / spam-block error auto-paused campaign & mailbox: ${rawErr.slice(0, 120)}`;
    if (sql) {
      await sql.query("UPDATE cold_campaigns SET status = 'PAUSED', pause_reason = $1, updated_at = NOW() WHERE id = $2", [reason, params.campaignId]).catch(() => {});
      if (params.senderAccountId) {
        await sql.query("UPDATE email_accounts SET pause_reason = $1 WHERE id = $2", [reason, params.senderAccountId]).catch(() => {});
      }
      await sql.query(
        `INSERT INTO campaign_circuit_breaker_events (workspace_id, campaign_id, sender_account_id, trigger_type, details_json, action_taken)
         VALUES ($1,$2,$3,'SMTP_550_SPAM_BLOCK',$4::jsonb,'AUTO_PAUSED_CAMPAIGN')`,
        [params.workspaceId, params.campaignId, params.senderAccountId ?? null, JSON.stringify({ reason, httpStatus: params.httpStatus })]
      ).catch(() => {});
    }
    return { tripped: true, triggerType: "SMTP_550_SPAM_BLOCK", reason, actionTaken: "AUTO_PAUSED_CAMPAIGN" };
  }

  // 4. Hard Bounce Rate & Consecutive Bounces
  if (params.isBounce && sql) {
    const updatedRows = await sql
      .query(
        `UPDATE cold_campaigns
         SET bounce_count = COALESCE(bounce_count, 0) + 1,
             consecutive_bounces = COALESCE(consecutive_bounces, 0) + 1,
             hard_bounce_rate_pct = ROUND(
               ((COALESCE(bounce_count, 0) + 1)::numeric / GREATEST(1, COALESCE(sent_count, 0) + COALESCE(bounce_count, 0) + 1)::numeric) * 100,
               2
             ),
             updated_at = NOW()
         WHERE id = $1 AND workspace_id = $2
         RETURNING bounce_count, consecutive_bounces, sent_count, hard_bounce_rate_pct`,
        [params.campaignId, params.workspaceId]
      )
      .catch(() => []);

    const row = updatedRows?.[0];
    if (row) {
      const consec = Number(row.consecutive_bounces || 0);
      const ratePct = Number(row.hard_bounce_rate_pct || 0);
      const totalAttempts = Number(row.sent_count || 0) + Number(row.bounce_count || 0);

      if (consec >= maxConsec) {
        const reason = `Circuit breaker: ${consec} consecutive bounces (limit ${maxConsec}). Campaign auto-paused.`;
        await sql.query("UPDATE cold_campaigns SET status = 'PAUSED', pause_reason = $1, updated_at = NOW() WHERE id = $2", [reason, params.campaignId]).catch(() => {});
        await sql.query(
          `INSERT INTO campaign_circuit_breaker_events (workspace_id, campaign_id, sender_account_id, trigger_type, details_json, action_taken)
           VALUES ($1,$2,$3,'CONSECUTIVE_BOUNCES',$4::jsonb,'AUTO_PAUSED_CAMPAIGN')`,
          [params.workspaceId, params.campaignId, params.senderAccountId ?? null, JSON.stringify({ consecutive_bounces: consec, maxConsec })]
        ).catch(() => {});
        return { tripped: true, triggerType: "CONSECUTIVE_BOUNCES", reason, actionTaken: "AUTO_PAUSED_CAMPAIGN" };
      }

      if (totalAttempts >= 5 && ratePct > maxRate) {
        const reason = `Circuit breaker: hard bounce rate ${ratePct}% exceeded ${maxRate}% ceiling. Campaign auto-paused.`;
        await sql.query("UPDATE cold_campaigns SET status = 'PAUSED', pause_reason = $1, updated_at = NOW() WHERE id = $2", [reason, params.campaignId]).catch(() => {});
        await sql.query(
          `INSERT INTO campaign_circuit_breaker_events (workspace_id, campaign_id, sender_account_id, trigger_type, details_json, action_taken)
           VALUES ($1,$2,$3,'HARD_BOUNCE_RATE',$4::jsonb,'AUTO_PAUSED_CAMPAIGN')`,
          [params.workspaceId, params.campaignId, params.senderAccountId ?? null, JSON.stringify({ hard_bounce_rate_pct: ratePct, maxRate })]
        ).catch(() => {});
        return { tripped: true, triggerType: "HARD_BOUNCE_RATE", reason, actionTaken: "AUTO_PAUSED_CAMPAIGN" };
      }
    }
  }

  return { tripped: false };
}

/**
 * Stops pending campaign follow-up messages immediately on reply, negative opt-out, or bounce.
 */
export async function haltSequenceOnSignal(
  sql: any,
  params: {
    workspaceId: number;
    campaignId: number;
    recipientEmail: string;
    signalType: "REPLY" | "NEGATIVE_OPTOUT" | "BOUNCE";
    replyText?: string;
    autoStopDomainOnReply?: boolean;
  }
): Promise<{ haltedCount: number; suppressed: boolean; domainSuppressed: boolean }> {
  if (!sql) return { haltedCount: 0, suppressed: false, domainSuppressed: false };
  const cleanEmail = String(params.recipientEmail || "").trim().toLowerCase();
  const dom = cleanEmail.includes("@") ? cleanEmail.split("@")[1] : "";

  const effectiveSignal =
    params.signalType === "REPLY" && params.replyText && classifyReplyIntent(params.replyText) === "NEGATIVE_OPTOUT"
      ? "NEGATIVE_OPTOUT"
      : params.signalType;

  let suppressed = false;
  let domainSuppressed = false;

  if (effectiveSignal === "NEGATIVE_OPTOUT" || effectiveSignal === "BOUNCE") {
    const reason = effectiveSignal === "BOUNCE" ? "HARD_BOUNCE_AUTO_DNC" : "NEGATIVE_REPLY_OPT_OUT";
    await sql
      .query(
        `INSERT INTO email_suppressions (workspace_id, email, reason, created_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT DO NOTHING`,
        [params.workspaceId, cleanEmail, reason]
      )
      .catch(() => {});
    suppressed = true;
    if (effectiveSignal === "NEGATIVE_OPTOUT" && dom) {
      await addDomainSuppression(sql, params.workspaceId, dom, reason, cleanEmail);
      domainSuppressed = true;
    }
  }

  const nextStatus =
    effectiveSignal === "BOUNCE"
      ? "Bounced"
      : effectiveSignal === "NEGATIVE_OPTOUT"
      ? "OptedOut"
      : "RepliedStopped";

  const haltRes = await sql
    .query(
      `UPDATE cold_campaign_recipients
       SET replied = CASE WHEN $4 IN ('REPLY','NEGATIVE_OPTOUT') THEN TRUE ELSE replied END,
           opted_out = CASE WHEN $4 = 'NEGATIVE_OPTOUT' THEN TRUE ELSE opted_out END,
           bounced = CASE WHEN $4 = 'BOUNCE' THEN TRUE ELSE bounced END,
           selected = FALSE,
           status = $5,
           updated_at = NOW()
       WHERE campaign_id = $1 AND workspace_id = $2
         AND (
           LOWER(email) = $3
           OR ($6::boolean = TRUE AND LOWER(SPLIT_PART(email, '@', 2)) = $7)
         )
         AND status IN ('Draft', 'Ready', 'Queued', 'Sending')
       RETURNING id`,
      [
        params.campaignId,
        params.workspaceId,
        cleanEmail,
        effectiveSignal,
        nextStatus,
        Boolean(params.autoStopDomainOnReply && dom && effectiveSignal === "REPLY"),
        dom,
      ]
    )
    .catch(() => []);

  // Cancel queued automation follow-up jobs for this recipient email
  await sql
    .query(
      `UPDATE automation_jobs
       SET status = 'CANCELLED', error_message = $3, updated_at = NOW()
       WHERE workspace_id = $1 AND job_type = 'EMAIL_FOLLOWUP' AND status IN ('QUEUED','RETRYING','PAUSED')
         AND LOWER(COALESCE(payload_json->>'recipient_email', '')) = $2`,
      [params.workspaceId, cleanEmail, `Halted by ${effectiveSignal}`]
    )
    .catch(() => {});

  return {
    haltedCount: Array.isArray(haltRes) ? haltRes.length : 0,
    suppressed,
    domainSuppressed,
  };
}

export function validateRecipientBeforeSendStrict(params: {
  email: string;
  verificationStatus?: string | null;
  sourceUrl?: string | null;
  allowRoleBasedEmails?: boolean;
}) {
  return evaluateSendingEligibility({
    email: params.email,
    verificationStatus: params.verificationStatus,
    sourceUrl: params.sourceUrl,
    allowRoleBasedEmails: params.allowRoleBasedEmails,
  });
}
