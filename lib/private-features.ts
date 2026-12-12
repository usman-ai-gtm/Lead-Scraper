import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export type PrivateFeatureAccessLevel =
  | "MASTER_OWNER_ONLY"
  | "SELECTED_CLIENTS"
  | "ALL_CLIENTS"
  | "DISABLED";

export function isMasterOwnerUser(user: any): boolean {
  if (!user) return false;
  const role = String(user.role || "").toUpperCase();
  const accountType = String(user.account_type || "").toUpperCase();
  const plan = String(user.plan || "").toUpperCase();
  // STRICT: Only true Master Owner / SUPER_ADMIN — ordinary ADMIN must never bypass owner-only features
  return (
    role === "SUPER_ADMIN" ||
    accountType === "MASTER_OWNER" ||
    plan === "OWNER_LIFETIME"
  );
}

export async function checkPrivateFeatureAccess(
  user: any,
  featureKey: string
): Promise<{ allowed: boolean; reason: string; feature?: any }> {
  if (!user) return { allowed: false, reason: "UNAUTHENTICATED" };
  if (!isNeonConfigured()) {
    return isMasterOwnerUser(user)
      ? { allowed: true, reason: "MASTER_OWNER" }
      : { allowed: false, reason: "DB_UNAVAILABLE" };
  }

  const sql = getNeonSql()!;
  const rows = await sql.query(
    "SELECT * FROM private_features WHERE feature_key = $1 LIMIT 1",
    [featureKey]
  );
  if (!rows || rows.length === 0) {
    return { allowed: false, reason: "FEATURE_NOT_FOUND" };
  }

  const feature = rows[0];
  const level = String(feature.access_level || "MASTER_OWNER_ONLY").toUpperCase();

  if (level === "DISABLED") {
    return { allowed: false, reason: "DISABLED", feature };
  }

  if (isMasterOwnerUser(user)) {
    return { allowed: true, reason: "MASTER_OWNER", feature };
  }

  if (level === "ALL_CLIENTS") {
    return { allowed: true, reason: "ALL_CLIENTS", feature };
  }

  if (level === "SELECTED_CLIENTS") {
    const userId = Number(user.id || user.sub);
    if (!userId || Number.isNaN(userId)) {
      return { allowed: false, reason: "INVALID_USER", feature };
    }
    const grants = await sql.query(
      "SELECT id FROM private_feature_access WHERE feature_key = $1 AND user_id = $2 AND is_active = true LIMIT 1",
      [featureKey, userId]
    );
    if (grants && grants.length > 0) {
      return { allowed: true, reason: "SELECTED_CLIENT_GRANTED", feature };
    }
  }

  return { allowed: false, reason: "MASTER_OWNER_ONLY", feature };
}

export async function listAccessiblePrivateFeatures(user: any): Promise<any[]> {
  if (!user || !isNeonConfigured()) return [];
  const sql = getNeonSql()!;
  const features = await sql.query("SELECT * FROM private_features ORDER BY id ASC");
  if (isMasterOwnerUser(user)) {
    return features.filter((f: any) => f.access_level !== "DISABLED");
  }

  const userId = Number(user.id || user.sub);
  const grants = userId
    ? await sql.query(
        "SELECT feature_key FROM private_feature_access WHERE user_id = $1 AND is_active = true",
        [userId]
      )
    : [];
  const grantedKeys = new Set(grants.map((g: any) => g.feature_key));

  return features.filter((f: any) => {
    if (f.access_level === "ALL_CLIENTS") return true;
    if (f.access_level === "SELECTED_CLIENTS" && grantedKeys.has(f.feature_key)) return true;
    return false;
  });
}

export async function logPrivateFeatureAudit(params: {
  featureKey: string;
  actorUserId: number;
  targetUserId?: number | null;
  action: string;
  previousState?: any;
  newState?: any;
}) {
  if (!isNeonConfigured()) return;
  const sql = getNeonSql()!;
  await sql.query(
    `INSERT INTO private_feature_audit_logs
     (feature_key, actor_user_id, target_user_id, action, previous_state, new_state)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
    [
      params.featureKey,
      params.actorUserId,
      params.targetUserId ?? null,
      params.action,
      params.previousState ? JSON.stringify(params.previousState) : null,
      params.newState ? JSON.stringify(params.newState) : null,
    ]
  );
}

export async function listPrivateFeaturesWithGrants(): Promise<{
  features: any[];
  grants: any[];
  auditLogs: any[];
}> {
  if (!isNeonConfigured()) {
    return { features: [], grants: [], auditLogs: [] };
  }
  const sql = getNeonSql()!;
  const [features, grants, auditLogs] = await Promise.all([
    sql.query("SELECT * FROM private_features ORDER BY id ASC").catch(() => []),
    sql
      .query(
        `SELECT pfa.*, u.email, u.username, u.full_name, u.account_type::text AS account_type, u.plan::text AS plan
         FROM private_feature_access pfa
         JOIN users u ON u.id = pfa.user_id
         WHERE pfa.is_active = true
         ORDER BY pfa.updated_at DESC, pfa.id DESC`
      )
      .catch(() => []),
    sql
      .query(
        `SELECT l.*, au.email AS actor_email, tu.email AS target_email
         FROM private_feature_audit_logs l
         LEFT JOIN users au ON au.id = l.actor_user_id
         LEFT JOIN users tu ON tu.id = l.target_user_id
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT 60`
      )
      .catch(() => []),
  ]);
  return { features: features || [], grants: grants || [], auditLogs: auditLogs || [] };
}
