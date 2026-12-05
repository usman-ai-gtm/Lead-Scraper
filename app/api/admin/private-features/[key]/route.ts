import { NextResponse } from "next/server";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { isMasterOwnerUser, logPrivateFeatureAudit, PrivateFeatureAccessLevel } from "@/lib/private-features";

export const dynamic = "force-dynamic";

const ALLOWED_LEVELS: PrivateFeatureAccessLevel[] = [
  "MASTER_OWNER_ONLY",
  "SELECTED_CLIENTS",
  "ALL_CLIENTS",
  "DISABLED",
];

export async function PATCH(req: Request, context: { params: { key: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  if (!isMasterOwnerUser(user)) {
    return NextResponse.json({ detail: "Master Owner access required" }, { status: 403 });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database not configured" }, { status: 500 });
  }

  const featureKey = decodeURIComponent(context.params.key || "").trim();
  if (!featureKey) return NextResponse.json({ detail: "Feature key required" }, { status: 400 });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const sql = getNeonSql()!;
  const actorId = Number(user.id || user.sub || 1);

  const existing = await sql.query("SELECT * FROM private_features WHERE feature_key = $1 LIMIT 1", [featureKey]);
  if (!existing || existing.length === 0) {
    return NextResponse.json({ detail: "Feature not found" }, { status: 404 });
  }
  const prevFeature = existing[0];

  // Update access_level if provided
  if (body.access_level) {
    const level = String(body.access_level).toUpperCase() as PrivateFeatureAccessLevel;
    if (!ALLOWED_LEVELS.includes(level)) {
      return NextResponse.json({ detail: "Invalid access_level" }, { status: 400 });
    }
    await sql.query(
      "UPDATE private_features SET access_level = $1, updated_at = NOW() WHERE feature_key = $2",
      [level, featureKey]
    );
    await logPrivateFeatureAudit({
      featureKey,
      actorUserId: actorId,
      action: `SET_ACCESS_LEVEL_${level}`,
      previousState: { access_level: prevFeature.access_level },
      newState: { access_level: level },
    });
  }

  // Grant or revoke for specific client
  if (body.client_user_id != null && typeof body.grant === "boolean") {
    const targetUserId = Number(body.client_user_id);
    if (Number.isNaN(targetUserId)) {
      return NextResponse.json({ detail: "Invalid client_user_id" }, { status: 400 });
    }
    const clientRows = await sql.query("SELECT id, workspace_id FROM users WHERE id = $1 LIMIT 1", [targetUserId]);
    const workspaceId = clientRows[0]?.workspace_id || null;

    await sql.query(
      `INSERT INTO private_feature_access (feature_key, user_id, workspace_id, granted_by_user_id, is_active, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       ON CONFLICT (feature_key, user_id) DO UPDATE SET
         is_active = EXCLUDED.is_active,
         granted_by_user_id = EXCLUDED.granted_by_user_id,
         updated_at = NOW()`,
      [featureKey, targetUserId, workspaceId, actorId, body.grant]
    );

    await logPrivateFeatureAudit({
      featureKey,
      actorUserId: actorId,
      targetUserId,
      action: body.grant ? "GRANT_CLIENT_ACCESS" : "REVOKE_CLIENT_ACCESS",
      newState: { is_active: body.grant },
    });
  }

  const updated = await sql.query("SELECT * FROM private_features WHERE feature_key = $1 LIMIT 1", [featureKey]);
  return NextResponse.json({ feature: updated[0] });
}
