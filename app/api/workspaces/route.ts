import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "team_workspaces", { routePath: "/api/workspaces" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  const sql = isNeonConfigured() ? getNeonSql() : null;
  if (!sql) return NextResponse.json({ workspaces: [], members: [] });

  const [ownedWorkspaces, memberRows, crossStats] = await Promise.all([
    sql.query(
      `SELECT w.*,
              (SELECT COUNT(*)::int FROM leads l WHERE l.workspace_id = w.id) AS leads_count,
              (SELECT COUNT(*)::int FROM crm_deals d WHERE d.workspace_id = w.id) AS deals_count,
              (SELECT COUNT(*)::int FROM workflow_definitions wf WHERE wf.workspace_id = w.id) AS workflows_count
       FROM workspaces w
       WHERE w.id = $1 OR w.agency_parent_workspace_id = $1
       ORDER BY w.id ASC`,
      [gate.access.workspaceId]
    ),
    sql.query(
      `SELECT * FROM workspace_members WHERE workspace_id = $1 ORDER BY id DESC`,
      [gate.access.workspaceId]
    ),
    sql
      .query(
        `SELECT
           COALESCE(SUM(cnt), 0)::int AS total_leads_across_clients
         FROM (
           SELECT COUNT(*)::int AS cnt FROM leads l
           JOIN workspaces w ON l.workspace_id = w.id
           WHERE w.id = $1 OR w.agency_parent_workspace_id = $1
         ) sub`,
        [gate.access.workspaceId]
      )
      .catch(() => [{ total_leads_across_clients: 0 }]),
  ]);

  return NextResponse.json({
    workspaces: ownedWorkspaces,
    members: memberRows,
    cross_workspace_summary: {
      total_workspaces: (ownedWorkspaces || []).length,
      max_workspaces: gate.access.quotas?.workspaces?.limit ?? 25,
      total_leads_across_clients: crossStats?.[0]?.total_leads_across_clients ?? 0,
    },
    entitlements: {
      agency_workspace_management: gate.access.isMasterOwner || Boolean(gate.access.features.agency_workspace_management),
      cross_workspace_reporting: gate.access.isMasterOwner || Boolean(gate.access.features.cross_workspace_reporting),
      client_level_quotas: gate.access.isMasterOwner || Boolean(gate.access.features.client_level_quotas),
    },
  });
}

export async function POST(req: Request) {
  const gate = await requireV3Feature(req, "team_workspaces", { routePath: "/api/workspaces" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const sql = getNeonSql()!;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "create_workspace").toLowerCase();

  if (action === "create_workspace") {
    const name = String(body.name || "").trim().slice(0, 120);
    const clientLabel = String(body.client_label || "").trim().slice(0, 160);
    const monthlyLeadCap = body.monthly_lead_cap != null ? parseInt(String(body.monthly_lead_cap), 10) : null;
    if (!name) return NextResponse.json({ detail: "Workspace name is required" }, { status: 400 });

    const countRows = await sql.query(
      "SELECT COUNT(*)::int AS cnt FROM workspaces WHERE id = $1 OR agency_parent_workspace_id = $1",
      [gate.access.workspaceId]
    );
    const curCount = Number(countRows?.[0]?.cnt || 1);
    const maxWs = gate.access.quotas?.workspaces?.limit ?? 25;
    if (!gate.access.isMasterOwner && maxWs >= 0 && curCount >= maxWs) {
      return NextResponse.json(
        { detail: `Agency workspace limit reached (${curCount}/${maxWs}). Contact Master Owner to raise your Agency quota.` },
        { status: 403 }
      );
    }

    const ins = await sql.query(
      `INSERT INTO workspaces (name, created_at, tenant_id, description, agency_parent_workspace_id, client_label, monthly_lead_cap)
       VALUES ($1, NOW()::text, 1, $2, $3, $4, $5)
       RETURNING *`,
      [name, `Managed Agency client workspace under WS #${gate.access.workspaceId}`, gate.access.workspaceId, clientLabel || name, monthlyLeadCap]
    );
    return NextResponse.json({ status: "success", workspace: ins[0] }, { status: 201 });
  }

  if (action === "update_client_quota") {
    const targetWsId = parseInt(String(body.workspace_id || ""), 10);
    const monthlyLeadCap = body.monthly_lead_cap != null ? parseInt(String(body.monthly_lead_cap), 10) : null;
    if (Number.isNaN(targetWsId)) return NextResponse.json({ detail: "Valid workspace_id required" }, { status: 400 });

    const upd = await sql.query(
      `UPDATE workspaces SET monthly_lead_cap = $3
       WHERE id = $1 AND (id = $2 OR agency_parent_workspace_id = $2)
       RETURNING *`,
      [targetWsId, gate.access.workspaceId, monthlyLeadCap]
    );
    if (!upd || upd.length === 0) return NextResponse.json({ detail: "Workspace not accessible" }, { status: 404 });
    return NextResponse.json({ status: "success", workspace: upd[0] });
  }

  if (action === "invite_member") {
    const invitedEmail = String(body.email || "").trim().toLowerCase();
    const memberRole = ["OWNER", "MANAGER", "MEMBER", "VIEWER"].includes(String(body.member_role || "MEMBER").toUpperCase())
      ? String(body.member_role || "MEMBER").toUpperCase()
      : "MEMBER";
    const monthlyLeadQuota = body.monthly_lead_quota != null ? parseInt(String(body.monthly_lead_quota), 10) : null;
    if (!invitedEmail || !invitedEmail.includes("@")) {
      return NextResponse.json({ detail: "Valid member email is required" }, { status: 400 });
    }
    const targetWsId = parseInt(String(body.workspace_id || gate.access.workspaceId), 10);
    const ownsWs = await sql.query(
      "SELECT id FROM workspaces WHERE id = $1 AND (id = $2 OR agency_parent_workspace_id = $2) LIMIT 1",
      [targetWsId, gate.access.workspaceId]
    );
    if (!ownsWs || ownsWs.length === 0) {
      return NextResponse.json({ detail: "Forbidden: target workspace not under your Agency" }, { status: 403 });
    }

    const ins = await sql.query(
      `INSERT INTO workspace_members (workspace_id, invited_email, member_role, status, monthly_lead_quota, invited_by_user_id)
       VALUES ($1, $2, $3, 'ACTIVE', $4, $5)
       ON CONFLICT (workspace_id, invited_email) DO UPDATE SET
         member_role = EXCLUDED.member_role,
         monthly_lead_quota = EXCLUDED.monthly_lead_quota,
         status = 'ACTIVE'
       RETURNING *`,
      [targetWsId, invitedEmail, memberRole, monthlyLeadQuota, gate.access.userId]
    );
    return NextResponse.json({ status: "success", member: ins[0] }, { status: 201 });
  }

  return NextResponse.json({ detail: "Unsupported action" }, { status: 400 });
}
