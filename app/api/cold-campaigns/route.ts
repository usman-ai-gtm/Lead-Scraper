import { NextResponse } from "next/server";
import crypto from "crypto";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured, getNeonEmailsSentTodayUtc } from "@/lib/neon-db";
import { isValidSimpleEmail } from "@/lib/lead-distribution";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user, "cold_email");
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) {
    return NextResponse.json({
      campaigns: [],
      email_accounts: [],
      signatures: [],
      plan_daily_limit: sub.entitlements?.dailyEmailLimit ?? 10,
      suppressions_count: 0,
    });
  }

  const workspaceId = Number(sub.userRecord?.workspace_id || user.workspace_id || 1);
  const planDailyLimit = sub.entitlements?.dailyEmailLimit ?? 10;
  const sql = getNeonSql()!;
  const todayUtc = new Date().toISOString().slice(0, 10);

  const [campaignsRaw, accountsRaw, signatures, supRes] = await Promise.all([
    sql.query(
      `SELECT c.*,
              (SELECT COUNT(*)::int FROM cold_campaign_recipients r WHERE r.campaign_id = c.id AND r.selected = TRUE AND r.status IN ('Ready', 'Queued')) AS ready_count,
              (SELECT COUNT(*)::int FROM cold_campaign_recipients r WHERE r.campaign_id = c.id AND r.status = 'Submitted') AS submitted_count,
              (SELECT COUNT(*)::int FROM cold_campaign_recipients r WHERE r.campaign_id = c.id AND r.status = 'Failed') AS real_failed_count,
              (SELECT COUNT(*)::int FROM cold_campaign_recipients r WHERE r.campaign_id = c.id AND r.status = 'Skipped') AS skipped_count,
              (SELECT COUNT(*)::int FROM cold_campaign_recipients r WHERE r.campaign_id = c.id AND r.replied = TRUE) AS real_reply_count,
              (SELECT COUNT(*)::int FROM cold_campaign_recipients r WHERE r.campaign_id = c.id AND r.opted_out = TRUE) AS real_opt_out_count
       FROM cold_campaigns c
       WHERE c.workspace_id = $1
       ORDER BY c.created_at DESC`,
      [workspaceId]
    ),
    sql
      .query(
        `SELECT id, sender_email, sender_name, account_name, health_status, daily_limit, is_active
         FROM email_accounts
         WHERE workspace_id = $1 AND COALESCE(health_status, 'NOT_CONNECTED') != 'DISCONNECTED' AND is_active = 1
         ORDER BY id ASC`,
        [workspaceId]
      )
      .catch(() => []),
    sql
      .query(
        `SELECT id, name, full_name, job_title, company_name, html_body, text_body, is_default
         FROM email_signatures
         WHERE workspace_id = $1
         ORDER BY is_default DESC, id DESC`,
        [workspaceId]
      )
      .catch(() => []),
    sql
      .query("SELECT COUNT(*)::int AS cnt FROM email_suppressions WHERE workspace_id = $1", [workspaceId])
      .catch(() => [{ cnt: 0 }]),
  ]);

  const emailAccounts = [];
  for (const acc of accountsRaw) {
    const sentTodayUtc = await getNeonEmailsSentTodayUtc(workspaceId, acc.sender_email);
    const maxCap = Math.min(planDailyLimit, Number(acc.daily_limit || planDailyLimit));
    emailAccounts.push({
      ...acc,
      sent_today_utc: sentTodayUtc,
      effective_daily_limit: maxCap,
      remaining_today_utc: Math.max(0, maxCap - sentTodayUtc),
    });
  }

  const campaigns = campaignsRaw.map((c: any) => {
    const sentToday = c.sent_today_date === todayUtc ? Number(c.sent_today_count || 0) : 0;
    const dailyLim = Math.min(planDailyLimit, Math.max(1, Number(c.daily_limit || 10)));
    return {
      ...c,
      daily_limit: dailyLim,
      sent_today_count: sentToday,
      daily_remaining: Math.max(0, dailyLim - sentToday),
      ready_count: Number(c.ready_count || 0),
      submitted_count: Number(c.submitted_count ?? c.sent_count ?? 0),
      failed_count: Number(c.real_failed_count ?? c.failed_count ?? 0),
      skipped_count: Number(c.skipped_count || 0),
      reply_count: Number(c.real_reply_count ?? c.reply_count ?? 0),
      opt_out_count: Number(c.real_opt_out_count ?? c.opt_out_count ?? 0),
    };
  });

  return NextResponse.json({
    campaigns,
    email_accounts: emailAccounts,
    signatures,
    plan_daily_limit: planDailyLimit,
    suppressions_count: Number(supRes?.[0]?.cnt || 0),
    today_utc: todayUtc,
  });
}

export async function POST(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user, "cold_email");
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const name = String(body.name || "").trim().slice(0, 180);
  const rawRecipients: any[] = Array.isArray(body.recipients) ? body.recipients : [];
  const timingMode = String(body.timing_mode || "RANDOM").toUpperCase() === "FIXED" ? "FIXED" : "RANDOM";
  const fixedDelay = Math.max(1, Math.min(120, Number(body.fixed_delay_minutes) || 4));
  const randomMin = Math.max(1, Math.min(120, Number(body.random_min_minutes) || 6));
  const randomMax = Math.max(randomMin, Math.min(180, Number(body.random_max_minutes) || 8));
  const senderAccountId = body.sender_account_id ? Number(body.sender_account_id) : null;
  const signatureId = body.signature_id ? Number(body.signature_id) : null;

  const planDailyLimit = sub.entitlements?.dailyEmailLimit ?? 10;
  const dailyLimit = Math.max(1, Math.min(planDailyLimit, Math.floor(Number(body.daily_limit) || 10)));
  const excludePriorContacted = Boolean(body.exclude_prior_contacted);

  if (!name) return NextResponse.json({ detail: "Campaign name is required" }, { status: 400 });
  if (rawRecipients.length === 0) {
    return NextResponse.json({ detail: "At least one recipient is required" }, { status: 400 });
  }

  const workspaceId = Number(sub.userRecord?.workspace_id || user.workspace_id || 1);
  const userId = Number(user.id || user.sub || 1);
  const sql = getNeonSql()!;

  // Hygiene: Load suppressions & optional prior campaign emails
  const supRows = await sql
    .query("SELECT LOWER(TRIM(email)) AS e FROM email_suppressions WHERE workspace_id = $1 AND email IS NOT NULL", [
      workspaceId,
    ])
    .catch(() => []);
  const suppressedSet = new Set<string>(supRows.map((x: any) => String(x.e || "")));

  const priorSet = new Set<string>();
  if (excludePriorContacted) {
    const priorRows = await sql
      .query(
        "SELECT LOWER(TRIM(email)) AS e FROM cold_campaign_recipients WHERE workspace_id = $1 AND status IN ('Sent', 'Submitted', 'Queued')",
        [workspaceId]
      )
      .catch(() => []);
    for (const r of priorRows) if (r.e) priorSet.add(String(r.e));
  }

  const seenEmails = new Set<string>();
  const cleanList: any[] = [];
  let duplicatesRemoved = 0;
  let invalidRemoved = 0;
  let suppressedSkipped = 0;

  for (const r of rawRecipients) {
    const cleanEmail = String(r.email || "").trim().toLowerCase();
    const subject = String(r.subject || r.personalized_subject || "").trim();
    const message = String(r.message || r.personalized_body || "").trim();

    if (!isValidSimpleEmail(cleanEmail) || !subject || !message) {
      invalidRemoved++;
      continue;
    }
    if (seenEmails.has(cleanEmail)) {
      duplicatesRemoved++;
      continue;
    }
    seenEmails.add(cleanEmail);
    if (suppressedSet.has(cleanEmail) || priorSet.has(cleanEmail)) {
      suppressedSkipped++;
      continue;
    }

    const selected = r.selected !== false;
    cleanList.push({
      email: cleanEmail,
      name: String(r.name || r.business_name || "").trim() || null,
      subject: subject.slice(0, 300),
      message: message.slice(0, 6000),
      signature_id: r.signature_id ? Number(r.signature_id) : signatureId,
      status: selected ? "Ready" : "Skipped",
      selected,
      business_name: String(r.business_name || r.name || "").trim() || null,
      phone: String(r.phone || "").trim() || null,
      website: String(r.website || "").trim() || null,
      original_keyword: String(r.original_keyword || "").trim() || null,
      review_summary: String(r.review_summary || "").trim() || null,
      opportunity_analysis: String(r.opportunity_analysis || "").trim() || null,
      source_urls_json: r.source_urls_json && typeof r.source_urls_json === "object" ? r.source_urls_json : {},
    });
  }

  if (cleanList.length === 0) {
    return NextResponse.json(
      {
        detail: `No valid deliverable recipients remained (${invalidRemoved} invalid/incomplete, ${duplicatesRemoved} duplicate, ${suppressedSkipped} suppressed).`,
      },
      { status: 400 }
    );
  }

  const created = await sql.query(
    `INSERT INTO cold_campaigns
     (workspace_id, user_id, name, status, sender_account_id, signature_id, timing_mode, fixed_delay_minutes, random_min_minutes, random_max_minutes, total_recipients, daily_limit)
     VALUES ($1,$2,$3,'DRAFT',$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING *`,
    [
      workspaceId,
      userId,
      name,
      senderAccountId,
      signatureId,
      timingMode,
      fixedDelay,
      randomMin,
      randomMax,
      cleanList.length,
      dailyLimit,
    ]
  );

  const campaign = created[0];
  const CHUNK = 1000;
  for (let i = 0; i < cleanList.length; i += CHUNK) {
    const slice = cleanList.slice(i, i + CHUNK).map((item) => ({
      ...item,
      idempotency_key: `cold-${campaign.id}-${crypto.randomBytes(8).toString("hex")}`,
    }));
    await sql.query(
      `INSERT INTO cold_campaign_recipients
       (campaign_id, workspace_id, email, name, subject, message, signature_id, status, selected, idempotency_key,
        business_name, phone, website, original_keyword, review_summary, opportunity_analysis, source_urls_json)
       SELECT
         $1::int4, $2::int4, r.email, r.name, r.subject, r.message, r.signature_id,
         r.status, r.selected, r.idempotency_key, r.business_name, r.phone, r.website,
         r.original_keyword, r.review_summary, r.opportunity_analysis, COALESCE(r.source_urls_json, '{}'::jsonb)
       FROM jsonb_to_recordset($3::jsonb) AS r(
         email TEXT, name TEXT, subject TEXT, message TEXT, signature_id INTEGER,
         status TEXT, selected BOOLEAN, idempotency_key TEXT,
         business_name TEXT, phone TEXT, website TEXT, original_keyword TEXT,
         review_summary TEXT, opportunity_analysis TEXT, source_urls_json JSONB
       )`,
      [campaign.id, workspaceId, JSON.stringify(slice)]
    );
  }

  return NextResponse.json(
    {
      campaign,
      hygiene: {
        imported_count: cleanList.length,
        duplicates_removed: duplicatesRemoved,
        invalid_removed: invalidRemoved,
        suppressed_skipped: suppressedSkipped,
      },
    },
    { status: 201 }
  );
}
