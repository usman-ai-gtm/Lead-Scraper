import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { runRealWebsiteAudit, scoreAutopilotLead } from "@/lib/autopilot-engine";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  { params }: { params: { id: string } }
) {
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  const subCheck = await verifyClientActiveSubscription(user, "ai_research");
  if (!subCheck.allowed) {
    return NextResponse.json({ detail: subCheck.message }, { status: subCheck.statusCode || 403 });
  }

  const fid = parseInt(params.id, 10);
  const body = await req.json().catch(() => ({}));
  const leadId = body.lead_id ? Number(body.lead_id) : null;
  const wsId = Number(subCheck.userRecord?.workspace_id || user.workspace_id) || 1;

  if (!leadId || !isNeonConfigured()) {
    return NextResponse.json(
      {
        detail: "Provide a valid workspace lead_id to execute real evidence-grounded analysis (never uses static demo scores). You can also use /api/autopilot/audit or /api/autopilot.",
      },
      { status: 400 }
    );
  }

  const sql = getNeonSql()!;
  const rows = await sql.query("SELECT * FROM leads WHERE id = $1 AND workspace_id = $2 LIMIT 1", [leadId, wsId]);
  const lead = rows?.[0];
  if (!lead) {
    return NextResponse.json({ detail: "Lead not found in workspace" }, { status: 404 });
  }

  let audit: any = undefined;
  if (lead.website) {
    try {
      audit = await runRealWebsiteAudit(lead.website);
    } catch {}
  }

  const scoring = scoreAutopilotLead(lead, {}, audit);
  await sql.query(
    `UPDATE leads
     SET final_lead_score = $1, qualification_level = $2, missing_info = $3,
         recommended_action = $4, positive_signals = $5, updated_at = NOW()::text
     WHERE id = $6 AND workspace_id = $7`,
    [
      scoring.score,
      scoring.priority,
      scoring.missing_information.join("; "),
      scoring.recommended_next_action,
      scoring.qualification_reason,
      lead.id,
      wsId,
    ]
  );

  return NextResponse.json({
    feature_id: fid,
    status: "completed",
    timestamp: new Date().toISOString(),
    lead_id: lead.id,
    business_name: lead.business_name,
    score_breakdown: {
      lead_score: scoring.score,
      qualification_level: scoring.priority,
      positive_signals: scoring.qualification_reason,
      missing_information: scoring.missing_information,
    },
    audit,
    recommended_action: scoring.recommended_next_action,
  });
}
