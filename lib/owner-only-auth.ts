import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { execEnrichmentSql } from "@/lib/enrichment-auth";
import { checkPrivateFeatureAccess } from "@/lib/private-features";

export function getOwnerModuleSql() {
  const rawSql = getNeonSql();
  if (!rawSql) return null;
  return {
    query: (text: string, params: any[] = []) => execEnrichmentSql(rawSql, text, params, 2),
  };
}

/**
 * Strict server-side authorization for Master Owner-exclusive modules.
 * Verifies live DB account status, MASTER_OWNER / SUPER_ADMIN identity,
 * and private_features DISABLED governance override.
 */
export async function verifyStrictOwnerModule(
  req: Request,
  featureKey: "whatsapp_contacts_management" | "software_buyer_discovery" | "all_other_resources_research"
): Promise<{
  ok: boolean;
  status: number;
  detail?: string;
  ownerUser?: any;
  workspaceId?: number;
}> {
  const tokenUser = getCurrentUserFromRequest(req);
  if (!tokenUser) {
    return { ok: false, status: 401, detail: "Authentication required" };
  }

  const userId = Number(tokenUser.id || tokenUser.sub);
  if (!userId || Number.isNaN(userId)) {
    return { ok: false, status: 403, detail: "Master Owner access required" };
  }

  if (!isNeonConfigured()) {
    return { ok: false, status: 503, detail: "Database not configured" };
  }

  const sql = getOwnerModuleSql()!;
  const rows = await sql.query(
    `SELECT id, email, full_name, role, account_type, status, plan, workspace_id
     FROM users WHERE id = $1 LIMIT 1`,
    [userId]
  );

  if (!rows || rows.length === 0) {
    return { ok: false, status: 403, detail: "Account not found" };
  }

  const dbUser = rows[0];
  const roleUpper = String(dbUser.role || "").toUpperCase();
  const typeUpper = String(dbUser.account_type || "").toUpperCase();
  const statusUpper = String(dbUser.status || "").toUpperCase();

  const isTrueMasterOwner =
    statusUpper === "ACTIVE" &&
    (typeUpper === "MASTER_OWNER" || roleUpper === "SUPER_ADMIN");

  if (!isTrueMasterOwner) {
    const privRes = await checkPrivateFeatureAccess(dbUser, featureKey).catch(() => ({ allowed: false }));
    const notExpired =
      !dbUser.subscription_expires_at ||
      Number.isNaN(Date.parse(dbUser.subscription_expires_at)) ||
      Date.parse(dbUser.subscription_expires_at) > Date.now();
    if (!(privRes?.allowed && statusUpper === "ACTIVE" && notExpired)) {
      return {
        ok: false,
        status: 403,
        detail: "Forbidden: Strictly restricted to verified Master Owner or authorized Private Feature clients.",
      };
    }
  }

  const pfRows = await sql
    .query("SELECT access_level FROM private_features WHERE feature_key = $1 LIMIT 1", [featureKey])
    .catch(() => []);
  if (String(pfRows?.[0]?.access_level || "").toUpperCase() === "DISABLED") {
    return {
      ok: false,
      status: 403,
      detail: `This Master Owner studio (${featureKey}) is currently DISABLED in Private Features governance.`,
    };
  }

  return {
    ok: true,
    status: 200,
    ownerUser: dbUser,
    workspaceId: Number(dbUser.workspace_id || 5),
  };
}
