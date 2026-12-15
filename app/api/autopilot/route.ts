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

function normalizeCountryToGl(country: string): string {
  const c = String(country || "").trim().toLowerCase();
  if (c.includes("pakistan")) return "pk";
  if (c.includes("united kingdom") || c === "uk" || c.includes("britain")) return "uk";
  if (c.includes("united arab emirates") || c === "uae" || c.includes("dubai")) return "ae";
  if (c.includes("canada")) return "ca";
  if (c.includes("australia")) return "au";
  if (c.includes("germany")) return "de";
  if (c.includes("saudi")) return "sa";
  return "us";
}

function normalizeAutopilotStages(raw: unknown): AutomationPipelineStage[] {
  const list = Array.isArray(raw) ? raw.map((s) => String(s || "").trim().toUpperCase()) : [];
  if (list.length === 0) return DEFAULT_PIPELINE_STAGES;
  const out = new Set<AutomationPipelineStage>(["KEYWORDS", "LEAD_DISCOVERY"]);
  for (const s of list) {
    if (s === "KEYWORD_DISCOVERY" || s === "LEAD_DISCOVERY") out.add("LEAD_DISCOVERY");
    else if (s === "CONTACT_ENRICHMENT") out.add("CONTACT_ENRICHMENT");
    else if (s === "WEBSITE_ANALYSIS") out.add("WEBSITE_ANALYSIS");
    else if (s === "REVIEW_INTELLIGENCE") out.add("REVIEW_INTELLIGENCE");
    else if (s === "AI_PERSONALIZATION") out.add("AI_PERSONALIZATION");
    else if (s === "CRM" || s === "CRM_SYNC") out.add("CRM");
    else if (s === "CAMPAIGN_QUEUE") out.add("CAMPAIGN_QUEUE");
  }
  return Array.from(out);
}

function deriveAutopilotStatus(run: any, campStatus: string): string {
  if (!run) return campStatus || "QUEUED";
  const rs = String(run.status || "").toUpperCase();
  if (rs === "COMPLETED_WITH_ERRORS") return "PARTIALLY_COMPLETED";
  if (["QUEUED", "PROCESSING", "WAITING_FOR_WORKER", "PAUSED", "CANCELLED", "COMPLETED", "FAILED", "RETRYING"].includes(rs)) {
    return rs;
  }
  return campStatus || "QUEUED";
}

async function syncCampaignWithRun(sql: any, wsId: number, campaign: any) {
  const runId = campaign.automation_run_id;
  if (!runId) return campaign;
  const [runRows, leadStats, auditStats, draftStats] = await Promise.all([
    sql.query("SELECT * FROM automation_runs WHERE id = $1 AND workspace_id = $2 LIMIT 1", [runId, wsId]).catch(() => []),
    sql
      .query(
        `SELECT COUNT(*)::int AS total_leads,
                COUNT(*) FILTER (WHERE NULLIF(TRIM(COALESCE(email,'')),'') IS NOT NULL)::int AS enriched_leads
         FROM leads WHERE workspace_id = $1 AND automation_run_id = $2`,
        [wsId, runId]
      )
      .catch(() => [{ total_leads: 0, enriched_leads: 0 }]),
    sql
      .query(
        `SELECT COUNT(*)::int AS audits_count
         FROM website_audit_reports w
         JOIN leads l ON l.id = w.lead_id
         WHERE w.workspace_id = $1 AND l.automation_run_id = $2`,
        [wsId, runId]
      )
      .catch(() => [{ audits_count: 0 }]),
    sql
      .query(
        `SELECT COUNT(*)::int AS drafts_count
         FROM personalized_email_drafts
         WHERE workspace_id = $1 AND run_id = $2 AND generation_status != 'GENERATION_NEEDS_EVIDENCE'`,
        [wsId, runId]
      )
      .catch(() => [{ drafts_count: 0 }]),
  ]);

  const run = runRows?.[0] || null;
  const effectiveStatus = deriveAutopilotStatus(run, campaign.status);
  const metrics = {
    total_jobs: Number(run?.total_jobs || 0),
    queued_jobs: Number(run?.queued_jobs || 0),
    processing_jobs: Number(run?.processing_jobs || 0),
    completed_jobs: Number(run?.completed_jobs || 0),
    failed_jobs: Number(run?.failed_jobs || 0),
    leads_discovered: Number(leadStats?.[0]?.total_leads || 0),
    unique_leads: Number(leadStats?.[0]?.total_leads || 0),
    enriched_leads: Number(leadStats?.[0]?.enriched_leads || 0),
    audits_count: Number(auditStats?.[0]?.audits_count || 0),
    drafts_count: Number(draftStats?.[0]?.drafts_count || 0),
    waiting_reason: run?.waiting_reason || null,
    last_error: run?.last_error || null,
    last_executed_at: run?.updated_at || campaign.updated_at,
  };

  if (effectiveStatus !== campaign.status || JSON.stringify(campaign.metrics_json || {}) !== JSON.stringify(metrics)) {
    await sql
      .query(
        `UPDATE autopilot_campaigns SET status = $1, metrics_json = $2::jsonb, updated_at = NOW() WHERE id = $3`,
        [effectiveStatus, JSON.stringify(metrics), campaign.id]
      )
      .catch(() => {});
  }

  return {
    ...campaign,
    status: effectiveStatus,
    metrics_json: metrics,
    run_status: run?.status || effectiveStatus,
    waiting_reason: run?.waiting_reason || null,
    last_error: run?.last_error || null,
  };
}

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
      drafts: [],
      replies: [],
      proposals: [],
      gmailAccounts: [],
      suppressionsCount: 0,
      features: gate.access.features,
    });
  }

  const sql = getNeonSql()!;
  const [rawCampaigns, leads, audits, drafts] = await Promise.all([
    sql.query("SELECT * FROM autopilot_campaigns WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 25", [wsId]).catch(() => []),
    sql
      .query(
        `SELECT id, business_name, email, phone, website, domain, country, city, category, industry,
                rating, review_count, final_lead_score, qualification_level, email_status, email_status_v2,
                source, source_url, crm_stage, automation_run_id, last_contact, next_followup, created_at, enrichment_data,
                personalized_email_subject, personalized_email_body, personalization_status_v2
         FROM leads WHERE workspace_id = $1 ORDER BY id DESC LIMIT 100`,
        [wsId]
      )
      .catch(() => []),
    sql.query("SELECT * FROM website_audit_reports WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 40", [wsId]).catch(() => []),
    sql
      .query(
        `SELECT id, run_id, lead_id, business_name, recipient_email, subject, plain_text_body, generation_status, approval_status, created_at
         FROM personalized_email_drafts
         WHERE workspace_id = $1
         ORDER BY created_at DESC LIMIT 40`,
        [wsId]
      )
      .catch(() => []),
  ]);

  const campaigns = await Promise.all((rawCampaigns || []).map((c: any) => syncCampaignWithRun(sql, wsId, c)));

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
      has_send_scope: Boolean(acc.is_active),
    });
  }

  return NextResponse.json({
    campaigns,
    leads,
    audits,
    drafts,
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

  // B. Launch Integrated Autopilot Campaign -> Persistent End-to-End Pipeline
  if (action === "launch") {
    const rawKeywords: string[] = Array.isArray(body.keywords)
      ? body.keywords.map((k: any) => String(k || "").trim()).filter(Boolean)
      : String(body.keywords || "")
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);

    if (rawKeywords.length === 0) {
      return NextResponse.json({ detail: "At least one keyword is required to launch Autopilot." }, { status: 400 });
    }

    const enabledStages = normalizeAutopilotStages(body.enabled_stages);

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
    const targetCountry = String(body.target_country || "United States").slice(0, 160);
    const targetCity = String(body.target_city || "").slice(0, 160);
    const desiredLeads = Math.max(5, Math.min(500, Number(body.desired_leads || 25)));

    let run = await createAutomationRunWithJobs(sql, {
      workspaceId: wsId,
      userId,
      name: String(body.name || `Autopilot: ${body.industry || rawKeywords[0]}`).slice(0, 160),
      triggerSource: "API",
      executionMode: execMode,
      parsed,
      targetStages: enabledStages,
      concurrencyLimit: 2,
      batchSize: Math.max(5, Math.min(25, desiredLeads)),
      settings: {
        includeLinkedInSource: includeLinkedInSource && isOwner,
        countryCode: normalizeCountryToGl(targetCountry),
        targetCountry,
        targetCity,
        exclusions: String(body.exclusions || ""),
        desiredLeads,
        scoringRules: body.scoring_rules || {},
        approvalMode,
      },
    });

    const initialStatus = execMode === "LOCAL_CHROME" ? "WAITING_FOR_WORKER" : "QUEUED";
    const campId = `ap_${crypto.randomBytes(6).toString("hex")}`;
    await sql.query(
      `INSERT INTO autopilot_campaigns (
         id, workspace_id, user_id, name, industry, business_type, target_country, target_city,
         target_profile, campaign_objective, exclusions, desired_leads, raw_keywords_json,
         ai_plan_json, scoring_rules_json, enabled_stages_json, execution_mode, approval_mode,
         auto_send_approved, include_linkedin_source, status, automation_run_id
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16::jsonb,$17,$18,$19,$20,$21,$22)`,
      [
        campId,
        wsId,
        userId,
        String(body.name || run?.name || "AI GTM Autopilot").slice(0, 180),
        String(body.industry || "").slice(0, 160),
        String(body.business_type || "").slice(0, 160),
        targetCountry,
        targetCity,
        String(body.target_profile || "").slice(0, 600),
        String(body.campaign_objective || "").slice(0, 600),
        String(body.exclusions || "").slice(0, 400),
        desiredLeads,
        JSON.stringify(parsed.validKeywords),
        JSON.stringify(body.ai_plan || {}),
        JSON.stringify(body.scoring_rules || {}),
        JSON.stringify(enabledStages),
        execMode,
        approvalMode,
        autoSendApproved,
        includeLinkedInSource && isOwner,
        initialStatus,
        run?.id || null,
      ]
    );

    const immediateResults: any[] = [];
    if (execMode === "CLOUD" && body.run_initial_batch !== false && run?.id) {
      const workerId = `autopilot-${wsId}`;
      await sql
        .query(
          `INSERT INTO automation_worker_heartbeats (
             worker_id, worker_kind, workspace_id, status, concurrency, last_heartbeat_at, updated_at
           ) VALUES ($1, 'SERVERLESS_TICK', $2, 'PROCESSING', 2, NOW(), NOW())
           ON CONFLICT (worker_id) DO UPDATE SET status = 'PROCESSING', last_heartbeat_at = NOW(), updated_at = NOW()`,
          [workerId, wsId]
        )
        .catch(() => {});

      for (let i = 0; i < 3; i++) {
        try {
          const claimed = await claimNextAutomationJob(sql, workerId, {
            workspaceId: wsId,
            runId: run.id,
            includeLocalChrome: false,
          });
          if (!claimed) break;
          const out = await executeAutomationJob(sql, claimed);
          immediateResults.push({
            job_id: claimed.id,
            job_type: claimed.job_type,
            status: out.status,
            error: out.error || null,
          });
        } catch (err: any) {
          immediateResults.push({ status: "FAILED", error: err?.message || "Step error" });
          break;
        }
      }
      await sql
        .query(
          `UPDATE automation_worker_heartbeats SET status = 'IDLE', last_heartbeat_at = NOW(), updated_at = NOW() WHERE worker_id = $1`,
          [workerId]
        )
        .catch(() => {});
      run = (await recomputeAutomationRunCounters(sql, run.id)) || run;
    }

    const campRows = await sql.query("SELECT * FROM autopilot_campaigns WHERE id = $1 LIMIT 1", [campId]);
    const syncedCampaign = campRows?.[0] ? await syncCampaignWithRun(sql, wsId, campRows[0]) : null;

    return NextResponse.json({
      status: syncedCampaign?.status || initialStatus,
      autopilot_id: campId,
      automation_run_id: run?.id || null,
      campaign: syncedCampaign,
      immediate_results: immediateResults,
    });
  }

  // B2. Execute Next Batch for an Existing Autopilot Campaign
  if (action === "tick") {
    const campId = String(body.autopilot_id || "").trim();
    const campRows = campId
      ? await sql.query("SELECT * FROM autopilot_campaigns WHERE id = $1 AND workspace_id = $2 LIMIT 1", [campId, wsId])
      : [];
    const camp = campRows?.[0];
    if (!camp || !camp.automation_run_id) {
      return NextResponse.json({ detail: "Autopilot campaign or run not found." }, { status: 404 });
    }
    const maxJobs = Math.max(1, Math.min(4, Number(body.max_jobs || 3)));
    const workerId = `autopilot-${wsId}`;
    await sql
      .query(
        `INSERT INTO automation_worker_heartbeats (
           worker_id, worker_kind, workspace_id, status, concurrency, last_heartbeat_at, updated_at
         ) VALUES ($1, 'SERVERLESS_TICK', $2, 'PROCESSING', $3, NOW(), NOW())
         ON CONFLICT (worker_id) DO UPDATE SET status = 'PROCESSING', last_heartbeat_at = NOW(), updated_at = NOW()`,
        [workerId, wsId, maxJobs]
      )
      .catch(() => {});

    const stepResults: any[] = [];
    for (let i = 0; i < maxJobs; i++) {
      const claimed = await claimNextAutomationJob(sql, workerId, {
        workspaceId: wsId,
        runId: camp.automation_run_id,
        includeLocalChrome: false,
      });
      if (!claimed) break;
      const out = await executeAutomationJob(sql, claimed);
      stepResults.push({
        job_id: claimed.id,
        job_type: claimed.job_type,
        status: out.status,
        error: out.error || null,
      });
    }
    await sql
      .query(
        `UPDATE automation_worker_heartbeats SET status = 'IDLE', last_heartbeat_at = NOW(), updated_at = NOW() WHERE worker_id = $1`,
        [workerId]
      )
      .catch(() => {});
    await recomputeAutomationRunCounters(sql, camp.automation_run_id);
    const updated = await syncCampaignWithRun(sql, wsId, camp);
    return NextResponse.json({
      status: "ok",
      claimed_count: stepResults.length,
      results: stepResults,
      campaign: updated,
    });
  }

  // B3. Campaign Controls (Pause / Resume / Cancel)
  if (action === "control") {
    const campId = String(body.autopilot_id || "").trim();
    const controlAction = String(body.control_action || "").toLowerCase();
    const campRows = await sql.query("SELECT * FROM autopilot_campaigns WHERE id = $1 AND workspace_id = $2 LIMIT 1", [campId, wsId]);
    const camp = campRows?.[0];
    if (!camp || !camp.automation_run_id) {
      return NextResponse.json({ detail: "Autopilot campaign not found." }, { status: 404 });
    }
    if (controlAction === "pause") {
      await sql.query("UPDATE automation_jobs SET status = 'PAUSED', updated_at = NOW() WHERE run_id = $1 AND status IN ('QUEUED', 'RETRYING')", [camp.automation_run_id]);
      await sql.query("UPDATE automation_runs SET status = 'PAUSED', paused_at = NOW(), updated_at = NOW() WHERE id = $1", [camp.automation_run_id]);
    } else if (controlAction === "resume") {
      await sql.query("UPDATE automation_jobs SET status = 'QUEUED', updated_at = NOW() WHERE run_id = $1 AND status = 'PAUSED'", [camp.automation_run_id]);
      await sql.query("UPDATE automation_runs SET status = 'QUEUED', paused_at = NULL, updated_at = NOW() WHERE id = $1", [camp.automation_run_id]);
      await recomputeAutomationRunCounters(sql, camp.automation_run_id);
    } else if (controlAction === "cancel") {
      await sql.query("UPDATE automation_jobs SET status = 'CANCELLED', updated_at = NOW() WHERE run_id = $1 AND status IN ('QUEUED', 'RETRYING', 'PAUSED')", [camp.automation_run_id]);
      await sql.query("UPDATE automation_runs SET status = 'CANCELLED', completed_at = NOW(), updated_at = NOW() WHERE id = $1", [camp.automation_run_id]);
    } else {
      return NextResponse.json({ detail: "Unsupported control action." }, { status: 400 });
    }
    const updated = await syncCampaignWithRun(sql, wsId, camp);
    return NextResponse.json({ status: "ok", campaign: updated });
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

  // D. Safe Follow-Up Suggestions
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
