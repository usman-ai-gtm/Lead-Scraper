import { NextResponse } from "next/server";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { isMasterOwnerUser, logPrivateFeatureAudit } from "@/lib/private-features";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  if (!isMasterOwnerUser(user)) {
    return NextResponse.json({ detail: "Master Owner access required" }, { status: 403 });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database not configured" }, { status: 500 });
  }

  const sql = getNeonSql()!;
  const [features, grants, auditLogs, clients, previewUsageRows] = await Promise.all([
    sql.query("SELECT * FROM private_features ORDER BY id ASC"),
    sql.query(
      `SELECT pfa.*, u.email, u.username, u.full_name, u.account_type, u.plan, u.status
       FROM private_feature_access pfa
       LEFT JOIN users u ON u.id = pfa.user_id
       ORDER BY pfa.updated_at DESC`
    ),
    sql.query(
      `SELECT l.*, a.email as actor_email, t.email as target_email
       FROM private_feature_audit_logs l
       LEFT JOIN users a ON a.id = l.actor_user_id
       LEFT JOIN users t ON t.id = l.target_user_id
       ORDER BY l.created_at DESC LIMIT 100`
    ),
    // Fetch ALL non-owner real client accounts (paid, Google free-preview, pending, expired)
    sql.query(
      `SELECT id, username, email, full_name, company, role, account_type, plan, plan_type,
              status, auth_provider, subscription_start, subscription_expires_at, workspace_id, created_at
       FROM users
       WHERE UPPER(COALESCE(account_type, '')) != 'MASTER_OWNER'
         AND UPPER(COALESCE(role, '')) NOT IN ('SUPER_ADMIN', 'ADMIN')
       ORDER BY id DESC`
    ),
    sql.query(
      `SELECT user_id, COUNT(*)::int AS used_24h
       FROM free_preview_maps_usage
       WHERE created_at >= NOW() - INTERVAL '24 hours'
       GROUP BY user_id`
    ).catch(() => []),
  ]);

  const usageMap = new Map<number, number>();
  for (const r of previewUsageRows) usageMap.set(Number(r.user_id), Number(r.used_24h || 0));

  const enrichedClients = clients.map((c: any) => {
    const used24h = usageMap.get(Number(c.id)) || 0;
    const isFreePreview =
      String(c.account_type || "").toUpperCase() === "FREE_PREVIEW" ||
      String(c.plan || "").toUpperCase() === "FREE_PREVIEW" ||
      String(c.status || "").toUpperCase() === "PREVIEW_ONLY";
    return {
      ...c,
      is_free_preview: isFreePreview,
      preview_urls_used_24h: used24h,
      preview_urls_remaining_24h: Math.max(0, 10 - used24h),
    };
  });

  return NextResponse.json({ features, grants, auditLogs, clients: enrichedClients });
}

export async function POST(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  if (!isMasterOwnerUser(user)) {
    return NextResponse.json({ detail: "Master Owner access required" }, { status: 403 });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database not configured" }, { status: 500 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const featureKey = String(body.feature_key || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_");
  const name = String(body.name || "").trim();
  const description = String(body.description || "").trim();
  const routePath = String(body.route_path || "").trim();

  if (!featureKey || !name) {
    return NextResponse.json({ detail: "feature_key and name are required" }, { status: 400 });
  }

  const sql = getNeonSql()!;
  const actorId = Number(user.id || user.sub || 2);

  try {
    const inserted = await sql.query(
      `INSERT INTO private_features (feature_key, name, description, route_path, access_level, created_by_user_id)
       VALUES ($1, $2, $3, $4, 'MASTER_OWNER_ONLY', $5)
       RETURNING *`,
      [featureKey, name, description || null, routePath || null, actorId]
    );
    await logPrivateFeatureAudit({
      featureKey,
      actorUserId: actorId,
      action: "CREATE_FEATURE",
      newState: { access_level: "MASTER_OWNER_ONLY", name },
    });
    return NextResponse.json({ feature: inserted[0] }, { status: 201 });
  } catch (e: any) {
    return NextResponse.json({ detail: e?.message || "Failed to create private feature" }, { status: 400 });
  }
}
