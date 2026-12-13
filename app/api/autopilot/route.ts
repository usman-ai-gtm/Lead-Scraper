import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import crypto from "node:crypto";
import { getNeonSql, isNeonConfigured, getNeonEmailsSentTodayUtc } from "@/lib/neon-db";
import { requireV3Feature, resolveAuthoritativeV3Access } from "@/lib/v3-entitlements";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { isMasterOwnerUser } from "@/lib/private-features";
import {
  planAutopilotCampaign,
  scoreAutopilotLead,
  runRealWebsiteAudit,
} from "@/lib/autopilot-engine";
import {
  AutomationPipelineStage,
  DEFAULT_PIPELINE_STAGES,
  parseAndValidateKeywords,
  createAutomationRunWithJobs,
  claimNextAutomationJob,
  executeAutomationJob,
  recomputeAutomationRunCounters,
} from "@/lib/automation-queue";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

export async function GET(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "ai_gtm_autopilot", { routePath: "/api/autopilot" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  const wsId = gate.access.workspaceId;
  if (!isNeonConfigured()) {
    return NextResponse.json({
      campaigns: [],
      leads: [],
      audits: [],
      replies: [],
      proposals: [],
      gmailAccounts: [],
      suppressionsCount: 0,
      features: gate.access.features,
    });
  }

  const sql = getNeonSql()!;
  const [campaigns, leads, audits] = await Promise.all([
    sql.query("SELECT * FROM autopilot_campaigns WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 25", [wsId]).catch(() => []),
    sql
      .query(
        `SELECT id, business_name, email, phone, website, domain, country, city, category, industry,
                rating, review_count, final_lead_score, qualification_level, email_status, email_status_v2,
                source, source_url, crm_stage, last_contact, next_followup, created_at, enrichment_data
         FROM leads WHERE workspace_id = $1 ORDER BY id DESC LIMIT 80`,
        [wsId]
      )
      .catch(() => []),
    sql.query("SELECT * FROM website_audit_reports WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 40", [wsId]).catch(() => []),
  ]);
  const [replies, proposals, accounts] = await Promise.all([
    sql.query("SELECT * FROM email_replies WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 50", [wsId]).catch(() => []),
    sql.query("SELECT * FROM proposal_meeting_briefs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 30", [wsId]).catch(() => []),
    sql
      .query(
        `SELECT id, sender_email, health_status, daily_limit, is_active, last_error
         FROM email_accounts WHERE workspace_id = $1 AND is_active = 1 ORDER BY id DESC`,
        [wsId]
      )
      .catch(() => []),
  ]);
  const [suppRes, followUps] = await Promise.all([
    sql.query("SELECT COUNT(*)::int AS cnt FROM email_suppressions WHERE workspace_id = $1", [wsId]).catch(() => [{ cnt: 0 }]),
    sql
      .query(
        `SELECT r.id, r.campaign_id, r.email, r.business_name, r.subject, r.status, r.sent_at, r.replied, r.opted_out
         FROM cold_campaign_recipients r
         WHERE r.workspace_id = $1 AND r.status = 'Submitted' AND r.replied = FALSE AND r.opted_out = FALSE
         ORDER BY r.sent_at ASC NULLS LAST LIMIT 25`,
        [wsId]
      )
      .catch(() => []),
  ]);

  const enrichedAccounts = [];
  for (const acc of accounts || []) {
    const sentToday = await getNeonEmailsSentTodayUtc(wsId, acc.sender_email).catch(() => 0);
    enrichedAccounts.push({
      ...acc,
      sent_today_utc: sentToday,
      oauth_scopes: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/userinfo.email",
      has_send_scope: true,
      has_read_scope: false,
    });
  }

  return NextResponse.json({
    campaigns,
    leads,
    audits,
    replies,
    proposals,
    gmailAccounts: enrichedAccounts,
    suppressionsCount: Number(suppRes?.[0]?.cnt || 0),
    followupCandidates: followUps,
    features: gate.access.features,
    isMasterOwner: gate.access.isMasterOwner,
  });
}

export async function POST(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "ai_gtm_autopilot", { routePath: "/api/autopilot" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const user = getCurrentUserFromRequest(req);
  const fullAccess = await resolveAuthoritativeV3Access(user);
  const isOwner = user ? isMasterOwnerUser(user) : false;
  const wsId = gate.access.workspaceId;
  const userId = gate.access.userId;
  const sql = getNeonSql()!;

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "plan").toLowerCase();

  // A. AI Campaign Planner
  if (action === "plan") {
    const rawKeywords = Array.isArray(body.keywords)
      ? body.keywords
      : String(body.keywords || "")
          .split(/\r?\n|,/)
          .map((s) => s.trim())
          .filter(Boolean);

    const plan = await planAutopilotCampaign({
      name: body.name,
      industry: String(body.industry || "B2B Services"),
      businessType: body.business_type,
      targetCountry: String(body.target_country || "United States"),
      targetCity: body.target_city,
      keywords: rawKeywords,
      targetProfile: body.target_profile,
      campaignObjective: body.campaign_objective,
      exclusions: body.exclusions,
      desiredLeads: Number(body.desired_leads || 25),
    });

    return NextResponse.json({ status: "planned", plan });
  }

  // B. Launch Integrated Autopilot Campaign -> Persistent Automation Pipeline
  if (action === "launch") {
    const rawKeywords: string[] = Array.isArray(body.keywords)
      ? body.keywords.map((k: any) => String(k || "").trim()).filter(Boolean)
      : String(body.keywords || "")
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);

    if (rawKeywords.length === 0) {
      return NextResponse.json({ detail: "At least one approved keyword is required to launch Autopilot." }, { status: 400 });
    }

    const enabledStages: AutomationPipelineStage[] = Array.isArray(body.enabled_stages) && body.enabled_stages.length > 0
      ? body.enabled_stages
      : DEFAULT_PIPELINE_STAGES;

    if (enabledStages.includes("CONTACT_ENRICHMENT") && !fullAccess?.features?.contact_enrichment && !isOwner) {
      return NextResponse.json(
        { detail: "Contact Enrichment requires Professional plan or higher.", code: "ENTITLEMENT_REQUIRED" },
        { status: 403 }
      );
    }
    if (enabledStages.includes("AI_PERSONALIZATION") && !fullAccess?.features?.ai_personalization && !isOwner) {
      return NextResponse.json(
        { detail: "AI Email Personalization requires Professional plan or higher.", code: "ENTITLEMENT_REQUIRED" },
        { status: 403 }
      );
    }

    const parsed = parseAndValidateKeywords({
      manualKeywords: rawKeywords.join("\n"),
      maxKeywordsAllowed: isOwner ? 500 : 50,
    });
    if (parsed.validKeywords.length === 0) {
      return NextResponse.json({ detail: "No valid keywords after validation." }, { status: 400 });
    }

    const execMode = body.execution_mode === "LOCAL_CHROME" && isOwner ? "LOCAL_CHROME" : "CLOUD";
    const includeLinkedInSource = Boolean(body.include_linkedin_source);
    if (includeLinkedInSource && !isOwner) {
      return NextResponse.json(
        { detail: "Forbidden: LinkedIn Public Profile Discovery source is strictly restricted to Master Owner.", code: "MASTER_OWNER_REQUIRED" },
        { status: 403 }
      );
    }
    const approvalMode = body.approval_mode !== false;
    const autoSendApproved = !approvalMode && body.auto_send_approved === true;

    const run = await createAutomationRunWithJobs(sql, {
      workspaceId: wsId,
      userId,
      name: String(body.name || `Autopilot: ${body.industry || rawKeywords[0]}`).slice(0, 160),
      triggerSource: "API",
      executionMode: execMode,
      parsed,
      targetStages: enabledStages,
      concurrencyLimit: 2,
      batchSize: Math.max(1, Math.min(25, Number(body.desired_leads || 10))),
      settings: { includeLinkedInSource: includeLinkedInSource && isOwner },
    });

    const campId = `ap_${crypto.randomBytes(6).toString("hex")}`;
    await sql.query(
      `INSERT INTO autopilot_campaigns (
         id, workspace_id, user_id, name, industry, business_type, target_country, target_city,
         target_profile, campaign_objective, exclusions, desired_leads, raw_keywords_json,
         ai_plan_json, scoring_rules_json, enabled_stages_json, execution_mode, approval_mode,
         auto_send_approved, include_linkedin_source, status, automation_run_id
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16::jsonb,$17,$18,$19,$20,'ACTIVE',$21)`,
      [
        campId,
        wsId,
        userId,
        String(body.name || run?.name || "AI GTM Autopilot").slice(0, 180),
        String(body.industry || "").slice(0, 160),
        String(body.business_type || "").slice(0, 160),
        String(body.target_country || "United States").slice(0, 160),
        String(body.target_city || "").slice(0, 160),
        String(body.target_profile || "").slice(0, 600),
        String(body.campaign_objective || "").slice(0, 600),
        String(body.exclusions || "").slice(0, 400),
        Math.max(5, Math.min(500, Number(body.desired_leads || 25))),
        JSON.stringify(parsed.validKeywords),
        JSON.stringify(body.ai_plan || {}),
        JSON.stringify(body.scoring_rules || {}),
        JSON.stringify(enabledStages),
        execMode,
        approvalMode,
        autoSendApproved,
        includeLinkedInSource && isOwner,
        run?.id || null,
      ]
    );

    const immediateResults: any[] = [];
    if (execMode === "CLOUD" && body.run_initial_batch !== false && run?.id) {
      for (let i = 0; i < 2; i++) {
        const claimed = await claimNextAutomationJob(sql, `autopilot-${wsId}`, {
          workspaceId: wsId,
          runId: run.id,
          includeLocalChrome: false,
        });
        if (!claimed) break;
        const out = await executeAutomationJob(sql, claimed);
        immediateResults.push({ job_id: claimed.id, job_type: claimed.job_type, status: out.status, error: out.error || null });
      }
      await recomputeAutomationRunCounters(sql, run.id);
    }

    return NextResponse.json({
      status: "launched",
      autopilot_id: campId,
      automation_run_id: run?.id || null,
      immediate_results: immediateResults,
    });
  }

  // C. Score & Qualify Existing Workspace Leads (Evidence-Grounded)
  if (action === "score_leads") {
    const rules = typeof body.scoring_rules === "object" && body.scoring_rules ? body.scoring_rules : {};
    const leadIds: number[] = Array.isArray(body.lead_ids)
      ? body.lead_ids.map(Number).filter((n: number) => !isNaN(n) && n > 0).slice(0, 50)
      : [];

    const leads = leadIds.length > 0
      ? await sql.query("SELECT * FROM leads WHERE workspace_id = $1 AND id = ANY($2::int[])", [wsId, leadIds])
      : await sql.query("SELECT * FROM leads WHERE workspace_id = $1 ORDER BY id DESC LIMIT 25", [wsId]);

    const scored: any[] = [];
    for (const l of leads || []) {
      const audits = await sql
        .query("SELECT * FROM website_audit_reports WHERE workspace_id = $1 AND lead_id = $2 ORDER BY created_at DESC LIMIT 1", [wsId, l.id])
        .catch(() => []);
      let audit = audits?.[0] ? { observed_issues: audits[0].observed_issues_json } : undefined;
      if (!audit && body.run_audit_if_missing && l.website) {
        try {
          audit = await runRealWebsiteAudit(l.website);
        } catch {}
      }
      const res = scoreAutopilotLead(l, rules, audit);
      await sql.query(
        `UPDATE leads
         SET final_lead_score = $1, qualification_level = $2, missing_info = $3,
             recommended_action = $4, positive_signals = $5, updated_at = NOW()::text
         WHERE id = $6 AND workspace_id = $7`,
        [res.score, res.priority, res.missing_information.join("; "), res.recommended_next_action, res.qualification_reason, l.id, wsId]
      );
      scored.push({ lead_id: l.id, business_name: l.business_name, ...res });
    }

    return NextResponse.json({ status: "scored", count: scored.length, scored });
  }

  // D. Safe Follow-Up Suggestions (Strictly excluding opted_out / replied / suppressed!)
  if (action === "followups_suggest") {
    const candidates = await sql.query(
      `SELECT r.id, r.campaign_id, r.email, r.business_name, r.website, r.subject, r.sent_at
       FROM cold_campaign_recipients r
       WHERE r.workspace_id = $1
         AND r.status = 'Submitted'
         AND r.replied = FALSE
         AND r.opted_out = FALSE
         AND NOT EXISTS (
           SELECT 1 FROM email_suppressions es WHERE es.workspace_id = $1 AND LOWER(es.email) = LOWER(r.email)
         )
       ORDER BY r.sent_at ASC NULLS LAST
       LIMIT 15`,
      [wsId]
    );
    const suggestions = (candidates || []).map((c: any) => ({
      recipient_id: c.id,
      campaign_id: c.campaign_id,
      email: c.email,
      business_name: c.business_name || c.email,
      last_sent_at: c.sent_at,
      suggested_subject: `Re: ${c.subject || "quick follow-up"}`,
      suggested_followup_body: `Hi ${c.business_name || "team"},\n\nFollowing up briefly on my earlier note regarding ${c.website || "your website"}. No rush at all — if timing isn't right, just let me know and I won't follow up again.\n\nBest`,
      approval_required: true,
    }));
    return NextResponse.json({ status: "ok", suggestions });
  }

  return NextResponse.json({ detail: `Unsupported Autopilot action "${action}".` }, { status: 400 });
}
