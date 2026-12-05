import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export const dynamic = "force-dynamic";

async function getSelectionSnapshot(workspaceId: number, userId: number) {
  const sql = getNeonSql()!;
  const rows = await sql.query(
    `SELECT wls.lead_id, wls.source_group_id, wls.created_at AS selected_at,
            l.business_name, l.email, l.phone, l.website, l.city, l.country, l.industry, l.crm_stage, l.email_status
     FROM workspace_lead_selections wls
     JOIN leads l ON l.id = wls.lead_id AND l.workspace_id = $1
     WHERE wls.workspace_id = $1 AND wls.user_id = $2
     ORDER BY wls.created_at DESC`,
    [workspaceId, userId]
  );

  // Compute unique email recipient count (prevent duplicate emails within campaign)
  const seenEmails = new Set<string>();
  const uniqueEmailLeads: any[] = [];
  for (const r of rows) {
    const email = String(r.email || "").trim().toLowerCase();
    if (email && email.includes("@")) {
      if (!seenEmails.has(email)) {
        seenEmails.add(email);
        uniqueEmailLeads.push(r);
      }
    }
  }

  return {
    selected_leads: rows,
    selected_lead_ids: rows.map((r: any) => r.lead_id),
    total_selected_count: rows.length,
    unique_email_recipients_count: seenEmails.size,
  };
}

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user);
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ selected_leads: [], selected_lead_ids: [], total_selected_count: 0, unique_email_recipients_count: 0 });

  const workspaceId = Number(sub.userRecord?.workspace_id || user.workspace_id || 1);
  const userId = Number(sub.userRecord?.id || user.id || 1);
  return NextResponse.json(await getSelectionSnapshot(workspaceId, userId));
}

export async function POST(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user);
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const workspaceId = Number(sub.userRecord?.workspace_id || user.workspace_id || 1);
  const userId = Number(sub.userRecord?.id || user.id || 1);
  const sql = getNeonSql()!;

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const action = String(body.action || "");

  if (action === "clear") {
    await sql.query(
      "DELETE FROM workspace_lead_selections WHERE workspace_id = $1 AND user_id = $2",
      [workspaceId, userId]
    );
  } else if (action === "add_leads" && Array.isArray(body.lead_ids)) {
    const groupId = body.source_group_id ? Number(body.source_group_id) : null;
    for (const rawId of body.lead_ids) {
      const leadId = Number(rawId);
      if (!leadId) continue;
      // Strict workspace isolation: only insert if lead belongs to caller's workspace
      await sql.query(
        `INSERT INTO workspace_lead_selections (workspace_id, user_id, lead_id, source_group_id)
         SELECT $1, $2, id, $4 FROM leads WHERE id = $3 AND workspace_id = $1
         ON CONFLICT (workspace_id, user_id, lead_id) DO NOTHING`,
        [workspaceId, userId, leadId, groupId]
      );
    }
  } else if (action === "remove_leads" && Array.isArray(body.lead_ids)) {
    const ids = body.lead_ids.map((x: any) => Number(x)).filter(Boolean);
    if (ids.length > 0) {
      await sql.query(
        "DELETE FROM workspace_lead_selections WHERE workspace_id = $1 AND user_id = $2 AND lead_id = ANY($3::int[])",
        [workspaceId, userId, ids]
      );
    }
  } else if (action === "select_group" && body.group_id) {
    const groupId = Number(body.group_id);
    await sql.query(
      `INSERT INTO workspace_lead_selections (workspace_id, user_id, lead_id, source_group_id)
       SELECT $1, $2, gl.lead_id, $3
       FROM group_leads gl
       WHERE gl.group_id = $3 AND gl.workspace_id = $1
       ON CONFLICT (workspace_id, user_id, lead_id) DO NOTHING`,
      [workspaceId, userId, groupId]
    );
  } else if (action === "deselect_group" && body.group_id) {
    const groupId = Number(body.group_id);
    await sql.query(
      `DELETE FROM workspace_lead_selections
       WHERE workspace_id = $1 AND user_id = $2
         AND lead_id IN (SELECT lead_id FROM group_leads WHERE group_id = $3 AND workspace_id = $1)`,
      [workspaceId, userId, groupId]
    );
  } else {
    return NextResponse.json({ detail: "Unsupported selection action" }, { status: 400 });
  }

  return NextResponse.json(await getSelectionSnapshot(workspaceId, userId));
}
