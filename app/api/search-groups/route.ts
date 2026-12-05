import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { isNeonConfigured, getNeonSql } from "@/lib/neon-db";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  const currentUser = getCurrentUserFromRequest(req);
  if (!currentUser) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });

  const subCheck = await verifyClientActiveSubscription(currentUser);
  if (!subCheck.allowed) return NextResponse.json({ detail: subCheck.message }, { status: subCheck.statusCode || 403 });

  const workspaceId = Number(subCheck.userRecord?.workspace_id || currentUser.workspace_id || 1);
  if (!isNeonConfigured()) return NextResponse.json({ groups: [] });

  try {
    const sql = getNeonSql()!;
    const groups = await sql.query(
      `SELECT sg.*,
              COALESCE(ARRAY_AGG(gl.lead_id) FILTER (WHERE gl.lead_id IS NOT NULL), '{}') AS lead_ids,
              COUNT(gl.lead_id)::int AS member_count
       FROM search_groups sg
       LEFT JOIN group_leads gl ON gl.group_id = sg.id AND gl.workspace_id = $1
       WHERE sg.workspace_id = $1
       GROUP BY sg.id
       ORDER BY sg.created_at DESC`,
      [workspaceId]
    );
    return NextResponse.json({ groups });
  } catch (e) {
    console.error("GET search groups error", e);
    return NextResponse.json({ detail: "Failed to fetch search groups" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const currentUser = getCurrentUserFromRequest(req);
  if (!currentUser) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });

  const subCheck = await verifyClientActiveSubscription(currentUser);
  if (!subCheck.allowed) return NextResponse.json({ detail: subCheck.message }, { status: subCheck.statusCode || 403 });

  const workspaceId = Number(subCheck.userRecord?.workspace_id || currentUser.workspace_id || 1);
  if (!isNeonConfigured()) return NextResponse.json({ detail: "Neon DB not configured" }, { status: 500 });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const name = String(body.name || "").trim();
  if (!name) return NextResponse.json({ detail: "Group name required" }, { status: 400 });

  const sql = getNeonSql()!;
  const result = await sql.query(
    `INSERT INTO search_groups (workspace_id, name, keyword, country, city)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [workspaceId, name, body.keyword || null, body.country || null, body.city || null]
  );

  const groupId = result[0]?.id;
  if (groupId && Array.isArray(body.lead_ids)) {
    for (const lid of body.lead_ids) {
      const leadIdNum = Number(lid);
      if (!leadIdNum) continue;
      // Only link leads strictly belonging to caller's workspace
      await sql.query(
        `INSERT INTO group_leads (group_id, lead_id, workspace_id)
         SELECT $1, id, $2 FROM leads WHERE id = $3 AND workspace_id = $2
         ON CONFLICT (group_id, lead_id) DO NOTHING`,
        [groupId, workspaceId, leadIdNum]
      );
    }
  }

  return NextResponse.json({ group: result[0] }, { status: 201 });
}
