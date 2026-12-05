import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export const dynamic = "force-dynamic";

const CRM_PIPELINE_STAGES = [
  "New",
  "Researched",
  "Qualified",
  "Contacted",
  "Email Sent",
  "Replied",
  "Interested",
  "Follow-up Required",
  "Converted",
  "Not Interested",
  "Disqualified",
] as const;

export async function GET(req: Request, context: { params: { id: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user);
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const leadId = Number(context.params.id);
  const workspaceId = Number(sub.userRecord?.workspace_id || user.workspace_id || 1);
  const sql = getNeonSql()!;

  const rows = await sql.query(
    "SELECT * FROM leads WHERE id = $1 AND workspace_id = $2 LIMIT 1",
    [leadId, workspaceId]
  );
  if (!rows || rows.length === 0) {
    return NextResponse.json({ detail: "Lead not found in workspace" }, { status: 404 });
  }

  const [activities, outreachHistory] = await Promise.all([
    sql.query(
      "SELECT * FROM lead_activities WHERE lead_id = $1 AND workspace_id = $2 ORDER BY created_at DESC LIMIT 100",
      [leadId, workspaceId]
    ),
    sql.query(
      "SELECT id, recipient_email, subject, outreach_status, sent_at FROM outreach_records WHERE lead_id = $1 AND workspace_id = $2 ORDER BY id DESC LIMIT 50",
      [leadId, workspaceId]
    ),
  ]);

  return NextResponse.json({
    lead: rows[0],
    stages: CRM_PIPELINE_STAGES,
    activities,
    outreach_history: outreachHistory,
  });
}

export async function PATCH(req: Request, context: { params: { id: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user);
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const leadId = Number(context.params.id);
  const workspaceId = Number(sub.userRecord?.workspace_id || user.workspace_id || 1);
  const userId = Number(sub.userRecord?.id || user.id || 1);
  const sql = getNeonSql()!;

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const existing = await sql.query(
    "SELECT id, crm_stage, notes, next_followup FROM leads WHERE id = $1 AND workspace_id = $2 LIMIT 1",
    [leadId, workspaceId]
  );
  if (!existing || existing.length === 0) {
    return NextResponse.json({ detail: "Lead not found in workspace" }, { status: 404 });
  }
  const prev = existing[0];

  if (body.crm_stage !== undefined) {
    const newStage = String(body.crm_stage).trim();
    await sql.query(
      "UPDATE leads SET crm_stage = $1, updated_at = $2 WHERE id = $3 AND workspace_id = $4",
      [newStage, new Date().toISOString(), leadId, workspaceId]
    );
    await sql.query(
      `INSERT INTO lead_activities (workspace_id, lead_id, user_id, activity_type, title, details)
       VALUES ($1,$2,$3,'STATUS_CHANGE',$4,$5)`,
      [workspaceId, leadId, userId, `Stage changed to ${newStage}`, `Previous: ${prev.crm_stage || "New"}`]
    );
  }

  if (body.notes !== undefined) {
    const noteText = String(body.notes || "").trim();
    await sql.query(
      "UPDATE leads SET notes = $1, updated_at = $2 WHERE id = $3 AND workspace_id = $4",
      [noteText, new Date().toISOString(), leadId, workspaceId]
    );
    await sql.query(
      `INSERT INTO lead_activities (workspace_id, lead_id, user_id, activity_type, title, details)
       VALUES ($1,$2,$3,'NOTE','Private CRM Note Updated',$4)`,
      [workspaceId, leadId, userId, noteText.slice(0, 500)]
    );
  }

  if (body.next_followup !== undefined) {
    const fDate = String(body.next_followup || "").trim();
    await sql.query(
      "UPDATE leads SET next_followup = $1, updated_at = $2 WHERE id = $3 AND workspace_id = $4",
      [fDate, new Date().toISOString(), leadId, workspaceId]
    );
    await sql.query(
      `INSERT INTO lead_activities (workspace_id, lead_id, user_id, activity_type, title, details)
       VALUES ($1,$2,$3,'FOLLOWUP','Follow-up Scheduled',$4)`,
      [workspaceId, leadId, userId, `Scheduled for ${fDate}`]
    );
  }

  if (body.interaction_note) {
    await sql.query(
      `INSERT INTO lead_activities (workspace_id, lead_id, user_id, activity_type, title, details)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        workspaceId,
        leadId,
        userId,
        String(body.interaction_type || "INTERACTION"),
        String(body.interaction_title || "Interaction Recorded"),
        String(body.interaction_note),
      ]
    );
  }

  const [updatedLead, activities] = await Promise.all([
    sql.query("SELECT * FROM leads WHERE id = $1 AND workspace_id = $2", [leadId, workspaceId]),
    sql.query(
      "SELECT * FROM lead_activities WHERE lead_id = $1 AND workspace_id = $2 ORDER BY created_at DESC LIMIT 100",
      [leadId, workspaceId]
    ),
  ]);

  return NextResponse.json({ lead: updatedLead[0], activities });
}
