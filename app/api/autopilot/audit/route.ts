import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import crypto from "node:crypto";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { runRealWebsiteAudit, scoreAutopilotLead } from "@/lib/autopilot-engine";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 30;

export async function GET(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "ai_gtm_autopilot", { routePath: "/api/autopilot/audit" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) return NextResponse.json({ audits: [] });

  const sql = getNeonSql()!;
  const audits = await sql.query(
    "SELECT * FROM website_audit_reports WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 50",
    [gate.access.workspaceId]
  );
  return NextResponse.json({ audits });
}

export async function POST(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "ai_gtm_autopilot", { routePath: "/api/autopilot/audit" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const sql = getNeonSql()!;
  const wsId = gate.access.workspaceId;
  const body = await req.json().catch(() => ({}));
  const leadId = body.lead_id ? Number(body.lead_id) : null;
  let targetUrl = String(body.website_url || body.website || "").trim();
  let leadRow: any = null;

  if (leadId) {
    const lRows = await sql.query("SELECT * FROM leads WHERE id = $1 AND workspace_id = $2 LIMIT 1", [leadId, wsId]);
    leadRow = lRows?.[0] || null;
    if (!leadRow) return NextResponse.json({ detail: "Lead not found in workspace" }, { status: 404 });
    if (!targetUrl) targetUrl = String(leadRow.website || "").trim();
  }

  if (!targetUrl) {
    return NextResponse.json({ detail: "Website URL is required to perform a real website audit." }, { status: 400 });
  }

  let audit;
  try {
    audit = await runRealWebsiteAudit(targetUrl);
  } catch (e: any) {
    return NextResponse.json({ detail: e?.message || "Invalid or blocked URL" }, { status: 400 });
  }

  const auditId = `aud_${crypto.randomBytes(6).toString("hex")}`;
  await sql.query(
    `INSERT INTO website_audit_reports (
       id, workspace_id, lead_id, autopilot_campaign_id, website_url, normalized_domain,
       http_status, measured_latency_ms, page_title, meta_description, has_cta,
       has_mobile_viewport, has_contact_link, has_email_or_phone, broken_links_json,
       seo_issues_json, trust_signals_json, observed_issues_json, audit_summary, confidence_level
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17::jsonb,$18::jsonb,$19,$20)`,
    [
      auditId,
      wsId,
      leadId,
      body.autopilot_campaign_id || null,
      audit.website_url,
      audit.normalized_domain,
      audit.http_status,
      audit.measured_latency_ms,
      audit.page_title,
      audit.meta_description,
      audit.has_cta,
      audit.has_mobile_viewport,
      audit.has_contact_link,
      audit.has_email_or_phone,
      JSON.stringify(audit.broken_links),
      JSON.stringify(audit.seo_issues),
      JSON.stringify(audit.trust_signals),
      JSON.stringify(audit.observed_issues),
      audit.audit_summary,
      audit.confidence_level,
    ]
  );

  let scoring = null;
  if (leadRow) {
    scoring = scoreAutopilotLead(leadRow, {}, audit);
    await sql.query(
      `UPDATE leads
       SET final_lead_score = $1, qualification_level = $2, missing_info = $3,
           recommended_action = $4, enrichment_data = COALESCE(enrichment_data, '{}'::jsonb) || $5::jsonb,
           updated_at = NOW()::text
       WHERE id = $6 AND workspace_id = $7`,
      [
        scoring.score,
        scoring.priority,
        scoring.missing_information.join("; "),
        scoring.recommended_next_action,
        JSON.stringify({ audit_report_id: auditId, observed_issues_count: audit.observed_issues.length, audit_summary: audit.audit_summary }),
        leadId,
        wsId,
      ]
    );
  }

  return NextResponse.json({
    status: "audited",
    audit_id: auditId,
    audit,
    scoring,
  });
}
