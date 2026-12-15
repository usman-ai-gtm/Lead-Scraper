import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  const { requireV3Feature } = await import("@/lib/v3-entitlements");
  const gate = await requireV3Feature(req, "basic_analytics", { routePath: "/api/analytics/dashboard" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode || 403 });
  }

  const workspaceId = gate.access.workspaceId;
  const url = new URL(req.url);
  const daysParam = url.searchParams.get("days") || "all";
  const daysNum = daysParam === "all" ? null : Math.max(1, parseInt(daysParam, 10) || 30);

  if (!isNeonConfigured()) {
    return NextResponse.json({
      total_leads: 0,
      unique_leads: 0,
      leads_with_email: 0,
      leads_with_phone: 0,
      leads_with_both: 0,
      searches_count: 0,
      campaigns_created: 0,
      emails_submitted: 0,
      failed_emails: 0,
      replies_detected: 0,
      leads_by_country: [],
      leads_by_category: [],
      leads_by_search: [],
      pipeline_by_stage: [],
    });
  }

  const sql = getNeonSql()!;
  const dateFilterLeads = daysNum
    ? `AND created_at::timestamptz >= NOW() - INTERVAL '${daysNum} days'`
    : "";
  const dateFilterSimple = daysNum
    ? `AND created_at >= NOW() - INTERVAL '${daysNum} days'`
    : "";

  try {
    const [
      leadStatsRows,
      byCountryRows,
      byCategoryRows,
      bySearchRows,
      totalSearchesCountRows,
      pipelineRows,
      campaignStatsRows,
      outreachStatsRows,
      coldStatsRows,
    ] = await Promise.all([
      sql.query(
        `SELECT
           COUNT(*)::int AS total_leads,
           COUNT(DISTINCT COALESCE(NULLIF(LOWER(normalized_email), ''), NULLIF(LOWER(normalized_domain), ''), id::text))::int AS unique_leads,
           COUNT(*) FILTER (WHERE email IS NOT NULL AND email != '' AND email LIKE '%@%')::int AS leads_with_email,
           COUNT(*) FILTER (WHERE phone IS NOT NULL AND phone != '' AND phone NOT IN ('Not Listed', 'Not Found'))::int AS leads_with_phone,
           COUNT(*) FILTER (WHERE email IS NOT NULL AND email != '' AND email LIKE '%@%' AND phone IS NOT NULL AND phone != '' AND phone NOT IN ('Not Listed', 'Not Found'))::int AS leads_with_both
         FROM leads
         WHERE workspace_id = $1 ${dateFilterLeads}`,
        [workspaceId]
      ),
      sql.query(
        `SELECT COALESCE(NULLIF(TRIM(country), ''), 'Unspecified') AS country, COUNT(*)::int AS count
         FROM leads WHERE workspace_id = $1 ${dateFilterLeads}
         GROUP BY 1 ORDER BY count DESC LIMIT 12`,
        [workspaceId]
      ),
      sql.query(
        `SELECT COALESCE(NULLIF(TRIM(category), ''), NULLIF(TRIM(industry), ''), 'General') AS category, COUNT(*)::int AS count
         FROM leads WHERE workspace_id = $1 ${dateFilterLeads}
         GROUP BY 1 ORDER BY count DESC LIMIT 12`,
        [workspaceId]
      ),
      sql.query(
        `SELECT id, keyword, country, qualified_quantity, search_date
         FROM search_records WHERE workspace_id = $1
         ORDER BY created_at DESC LIMIT 15`,
        [workspaceId]
      ),
      sql.query(
        `SELECT COUNT(*)::int AS cnt FROM search_records WHERE workspace_id = $1`,
        [workspaceId]
      ),
      sql.query(
        `SELECT COALESCE(NULLIF(TRIM(crm_stage), ''), 'New') AS stage, COUNT(*)::int AS count
         FROM leads WHERE workspace_id = $1 ${dateFilterLeads}
         GROUP BY 1 ORDER BY count DESC`,
        [workspaceId]
      ),
      sql.query(
        `SELECT
           (SELECT COUNT(*)::int FROM email_campaigns WHERE workspace_id = $1) +
           (SELECT COUNT(*)::int FROM cold_campaigns WHERE workspace_id = $1) AS total_campaigns`,
        [workspaceId]
      ),
      sql.query(
        `SELECT
           COUNT(*) FILTER (WHERE UPPER(COALESCE(outreach_status, '')) IN ('SENT', 'SUBMITTED', 'REPLIED'))::int AS submitted,
           COUNT(*) FILTER (WHERE UPPER(COALESCE(outreach_status, '')) = 'FAILED')::int AS failed,
           COUNT(*) FILTER (WHERE UPPER(COALESCE(outreach_status, '')) = 'REPLIED')::int AS replied
         FROM outreach_records WHERE workspace_id = $1`,
        [workspaceId]
      ),
      sql.query(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'Submitted')::int AS submitted,
           COUNT(*) FILTER (WHERE status = 'Failed')::int AS failed
         FROM cold_campaign_recipients WHERE workspace_id = $1 ${dateFilterSimple}`,
        [workspaceId]
      ).catch(() => [{ submitted: 0, failed: 0 }]),
    ]);

    const ls = leadStatsRows[0] || {};
    const os = outreachStatsRows[0] || {};
    const cs = coldStatsRows[0] || {};

    return NextResponse.json({
      workspace_id: workspaceId,
      days_filter: daysParam,
      total_leads: Number(ls.total_leads || 0),
      unique_leads: Number(ls.unique_leads || 0),
      leads_with_email: Number(ls.leads_with_email || 0),
      leads_with_phone: Number(ls.leads_with_phone || 0),
      leads_with_both: Number(ls.leads_with_both || 0),
      searches_count: Number(totalSearchesCountRows?.[0]?.cnt ?? bySearchRows.length),
      campaigns_created: Number(campaignStatsRows[0]?.total_campaigns || 0),
      emails_submitted: Number(os.submitted || 0) + Number(cs.submitted || 0),
      failed_emails: Number(os.failed || 0) + Number(cs.failed || 0),
      replies_detected: Number(os.replied || 0),
      leads_by_country: byCountryRows,
      leads_by_category: byCategoryRows,
      leads_by_search: bySearchRows,
      pipeline_by_stage: pipelineRows,
    });
  } catch (err: any) {
    console.error("[Analytics Dashboard GET] Error:", err);
    return NextResponse.json(
      { detail: err?.message || "Failed to load dashboard analytics." },
      { status: 500 }
    );
  }
}
