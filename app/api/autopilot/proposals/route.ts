import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { generateProposalBriefContent } from "@/lib/autopilot-engine";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "ai_gtm_autopilot", { routePath: "/api/autopilot/proposals" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) return NextResponse.json({ proposals: [] });

  const sql = getNeonSql()!;
  const proposals = await sql.query(
    "SELECT * FROM proposal_meeting_briefs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 40",
    [gate.access.workspaceId]
  );
  return NextResponse.json({ proposals });
}

export async function POST(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "ai_gtm_autopilot", { routePath: "/api/autopilot/proposals" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const sql = getNeonSql()!;
  const wsId = gate.access.workspaceId;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "generate").toLowerCase();

  if (action === "approve") {
    const propId = String(body.proposal_id || "").trim();
    const upd = await sql.query(
      `UPDATE proposal_meeting_briefs
       SET approval_status = 'APPROVED',
           proposal_subject = COALESCE(NULLIF($3,''), proposal_subject),
           proposal_body = COALESCE(NULLIF($4,''), proposal_body),
           updated_at = NOW()
       WHERE id = $1 AND workspace_id = $2
       RETURNING *`,
      [propId, wsId, String(body.proposal_subject || ""), String(body.proposal_body || "")]
    );
    if (!upd?.[0]) return NextResponse.json({ detail: "Proposal not found" }, { status: 404 });

    if (upd[0].lead_id) {
      await sql
        .query("UPDATE crm_deals SET stage = 'PROPOSAL', updated_at = NOW()::text WHERE workspace_id = $1 AND lead_id = $2", [
          wsId,
          upd[0].lead_id,
        ])
        .catch(() => {});
    }
    return NextResponse.json({ status: "approved", proposal: upd[0] });
  }

  const leadId = body.lead_id ? Number(body.lead_id) : null;
  let businessName = String(body.business_name || "").trim();
  let website = String(body.website || "").trim();
  let industry = String(body.industry || "").trim();
  let auditSummary = String(body.audit_summary || "").trim();
  let replySummary = String(body.reply_summary || "").trim();

  if (leadId) {
    const lRows = await sql.query("SELECT * FROM leads WHERE id = $1 AND workspace_id = $2 LIMIT 1", [leadId, wsId]);
    const lead = lRows?.[0];
    if (lead) {
      if (!businessName) businessName = String(lead.business_name || "");
      if (!website) website = String(lead.website || "");
      if (!industry) industry = String(lead.category || lead.industry || "");
      if (!auditSummary) {
        const aud = await sql
          .query("SELECT audit_summary FROM website_audit_reports WHERE workspace_id = $1 AND lead_id = $2 ORDER BY created_at DESC LIMIT 1", [wsId, leadId])
          .catch(() => []);
        if (aud?.[0]?.audit_summary) auditSummary = aud[0].audit_summary;
      }
      if (!replySummary) {
        const rep = await sql
          .query("SELECT classification, reply_text FROM email_replies WHERE workspace_id = $1 AND lead_id = $2 ORDER BY created_at DESC LIMIT 1", [wsId, leadId])
          .catch(() => []);
        if (rep?.[0]) replySummary = `[${rep[0].classification}] ${rep[0].reply_text}`;
      }
    }
  }

  if (!businessName) {
    return NextResponse.json({ detail: "business_name or valid lead_id is required." }, { status: 400 });
  }

  const brief = await generateProposalBriefContent({
    businessName,
    website,
    industry,
    auditSummary,
    replySummary,
    notes: body.notes,
  });

  const saved = await sql.query(
    `INSERT INTO proposal_meeting_briefs (
       id, workspace_id, lead_id, deal_id, business_name, requirements_summary,
       recommended_services_json, proposal_subject, proposal_body, meeting_prep_notes, approval_status
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,'PENDING_APPROVAL')
     RETURNING *`,
    [
      brief.id,
      wsId,
      leadId,
      body.deal_id ? Number(body.deal_id) : null,
      businessName,
      brief.requirementsSummary,
      JSON.stringify(brief.recommendedServices),
      brief.proposalSubject,
      brief.proposalBody,
      brief.meetingPrepNotes,
    ]
  );

  // Add follow-up task in CRM
  if (leadId) {
    await sql
      .query(
        `INSERT INTO crm_notes_tasks (workspace_id, lead_id, author_user_id, entry_type, content, is_completed)
         VALUES ($1, $2, $3, 'TASK', $4, FALSE)`,
        [wsId, leadId, gate.access.userId, `Review & approve proposal draft "${brief.proposalSubject}" before sending.`]
      )
      .catch(() => {});
  }

  return NextResponse.json({ status: "generated", proposal: saved[0] });
}
