import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { escapeCsvCell } from "@/lib/export-formatter";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "ai_gtm_autopilot", { routePath: "/api/autopilot/report" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  const wsId = gate.access.workspaceId;
  const url = new URL(req.url);
  const format = String(url.searchParams.get("format") || "json").toLowerCase();

  if (!isNeonConfigured()) {
    return NextResponse.json({ report: {} });
  }

  const sql = getNeonSql()!;
  const [runAgg, jobAgg, leadAgg] = await Promise.all([
    sql.query(
      `SELECT COUNT(*)::int AS total_runs,
              COALESCE(SUM(unique_keywords),0)::int AS keywords_total,
              COALESCE(SUM(completed_jobs),0)::int AS completed_jobs,
              COALESCE(SUM(queued_jobs + processing_jobs + retrying_jobs),0)::int AS pending_jobs,
              COALESCE(SUM(failed_jobs),0)::int AS failed_jobs
       FROM automation_runs WHERE workspace_id = $1`,
      [wsId]
    ).catch(() => [{}]),
    sql.query(
      `SELECT COUNT(*) FILTER (WHERE job_type IN ('KEYWORD_DISCOVERY','MAPS_LOCAL_CAPTURE') AND status = 'COMPLETED')::int AS keywords_processed,
              COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS jobs_completed,
              COUNT(*) FILTER (WHERE status IN ('QUEUED','RETRYING','PROCESSING'))::int AS jobs_pending
       FROM automation_jobs WHERE workspace_id = $1`,
      [wsId]
    ).catch(() => [{}]),
    sql.query(
      `SELECT COUNT(*)::int AS businesses_discovered,
              COUNT(DISTINCT COALESCE(NULLIF(LOWER(normalized_domain),''), NULLIF(LOWER(normalized_email),''), id::text))::int AS unique_leads,
              COUNT(*) FILTER (WHERE email IS NOT NULL AND email LIKE '%@%')::int AS valid_public_emails,
              COUNT(*) FILTER (WHERE phone IS NOT NULL AND phone NOT IN ('','Not Listed','Not Found'))::int AS valid_phones,
              COUNT(*) FILTER (WHERE website IS NOT NULL AND website != '')::int AS websites_found,
              COUNT(*) FILTER (WHERE qualification_level = 'High')::int AS score_high,
              COUNT(*) FILTER (WHERE qualification_level = 'Good')::int AS score_good,
              COUNT(*) FILTER (WHERE qualification_level = 'Medium')::int AS score_medium,
              COUNT(*) FILTER (WHERE qualification_level = 'Low' OR qualification_level IS NULL)::int AS score_low
       FROM leads WHERE workspace_id = $1`,
      [wsId]
    ).catch(() => [{}]),
  ]);
  const [auditAgg, draftAgg, sendAgg] = await Promise.all([
    sql.query("SELECT COUNT(*)::int AS audits_generated FROM website_audit_reports WHERE workspace_id = $1", [wsId]).catch(() => [{ audits_generated: 0 }]),
    sql.query(
      `SELECT COUNT(*)::int AS drafts_created,
              COUNT(*) FILTER (WHERE approval_status IN ('APPROVED','EDITED_AND_APPROVED'))::int AS drafts_approved
       FROM personalized_email_drafts WHERE workspace_id = $1`,
      [wsId]
    ).catch(() => [{ drafts_created: 0, drafts_approved: 0 }]),
    sql.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'Submitted')::int AS emails_actually_sent,
              COUNT(*) FILTER (WHERE status = 'Failed' OR bounced = TRUE)::int AS delivery_failures_bounces,
              COUNT(*) FILTER (WHERE status IN ('Ready','Queued'))::int AS recipients_pending
       FROM cold_campaign_recipients WHERE workspace_id = $1`,
      [wsId]
    ).catch(() => [{ emails_actually_sent: 0, delivery_failures_bounces: 0, recipients_pending: 0 }]),
  ]);
  const [replyAgg, propAgg, providerErrs] = await Promise.all([
    sql.query(
      `SELECT COUNT(*)::int AS replies_received,
              COUNT(*) FILTER (WHERE classification IN ('Interested','Meeting Request','Price Inquiry'))::int AS interested_prospects,
              COUNT(*) FILTER (WHERE classification IN ('Unsubscribe','Complaint','Not Interested'))::int AS unsubscribes_negatives
       FROM email_replies WHERE workspace_id = $1`,
      [wsId]
    ).catch(() => [{ replies_received: 0, interested_prospects: 0, unsubscribes_negatives: 0 }]),
    sql.query(
      `SELECT COUNT(*)::int AS proposals_generated,
              COUNT(*) FILTER (WHERE approval_status = 'APPROVED')::int AS proposals_approved
       FROM proposal_meeting_briefs WHERE workspace_id = $1`,
      [wsId]
    ).catch(() => [{ proposals_generated: 0, proposals_approved: 0 }]),
    sql.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'ERROR' OR status = 'FAIL')::int AS provider_error_events
       FROM api_health_logs WHERE checked_at >= NOW() - INTERVAL '24 hours'`
    ).catch(() => [{ provider_error_events: 0 }]),
  ]);

  const r: any = runAgg[0] || {};
  const j: any = jobAgg[0] || {};
  const l: any = leadAgg[0] || {};
  const a = auditAgg[0] || {};
  const d = draftAgg[0] || {};
  const s = sendAgg[0] || {};
  const rp = replyAgg[0] || {};
  const pr = propAgg[0] || {};
  const pe = providerErrs[0] || {};

  const report = {
    generated_at: new Date().toISOString(),
    workspace_id: wsId,
    completed_and_verified: {
      keywords_processed: Number(j.keywords_processed || 0),
      businesses_discovered: Number(l.businesses_discovered || 0),
      unique_leads: Number(l.unique_leads || 0),
      valid_public_emails: Number(l.valid_public_emails || 0),
      valid_phone_numbers: Number(l.valid_phones || 0),
      websites_found: Number(l.websites_found || 0),
      audit_reports_generated: Number(a.audits_generated || 0),
      drafts_created: Number(d.drafts_created || 0),
      drafts_approved: Number(d.drafts_approved || 0),
      emails_actually_sent: Number(s.emails_actually_sent || 0),
      delivery_failures_bounces: Number(s.delivery_failures_bounces || 0),
      replies_received: Number(rp.replies_received || 0),
      interested_prospects: Number(rp.interested_prospects || 0),
      meetings_and_proposals: Number(pr.proposals_generated || 0),
      proposals_approved: Number(pr.proposals_approved || 0),
    },
    pending: {
      pending_automation_jobs: Number(j.jobs_pending || r.pending_jobs || 0),
      pending_campaign_recipients: Number(s.recipients_pending || 0),
      failed_automation_jobs: Number(r.failed_jobs || 0),
    },
    lead_score_distribution: {
      high: Number(l.score_high || 0),
      good: Number(l.score_good || 0),
      medium: Number(l.score_medium || 0),
      low_or_unscored: Number(l.score_low || 0),
    },
    provider_diagnostics: {
      recent_24h_provider_errors: Number(pe.provider_error_events || 0),
    },
  };

  if (format === "csv") {
    const rows = [
      ["Category", "Metric", "Value"],
      ...Object.entries(report.completed_and_verified).map(([k, v]) => ["Completed / Verified", k, String(v)]),
      ...Object.entries(report.pending).map(([k, v]) => ["Pending / Backlog", k, String(v)]),
      ...Object.entries(report.lead_score_distribution).map(([k, v]) => ["Lead Score Distribution", k, String(v)]),
      ...Object.entries(report.provider_diagnostics).map(([k, v]) => ["Provider Diagnostics", k, String(v)]),
    ];
    const csv = rows.map((rRow) => rRow.map(escapeCsvCell).join(",")).join("\n");
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="usman-ai-gtm-intelligence-${new Date().toISOString().slice(0, 10)}.csv"`,
      },
    });
  }

  return NextResponse.json({ report });
}
