import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { resolveAuthoritativeV3Access } from "@/lib/v3-entitlements";
import { CONNECTOR_CATALOG } from "@/lib/integrations-hub";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  const access = await resolveAuthoritativeV3Access(user);
  if (!access || !access.authenticated) {
    return NextResponse.json({ detail: "Session invalid or expired" }, { status: 401 });
  }

  const sql = isNeonConfigured() ? getNeonSql() : null;
  let savedRows: any[] = [];
  let apiKeys: any[] = [];
  let webhooks: any[] = [];
  let gmailCount = 0;

  if (sql) {
    const [conns, keys, hooks, gmailRows] = await Promise.all([
      sql
        .query(
          "SELECT id, connector_key, display_name, category, auth_type, config_json, masked_preview, status, last_tested_at, last_error, is_enabled FROM integration_connections WHERE workspace_id = $1",
          [access.workspaceId]
        )
        .catch(() => []),
      sql
        .query(
          "SELECT id, name, key_prefix, scopes_json, is_active, last_used_at, created_at FROM developer_api_keys WHERE workspace_id = $1 ORDER BY id DESC",
          [access.workspaceId]
        )
        .catch(() => []),
      sql
        .query(
          "SELECT id, name, target_url, events_json, is_active, last_delivery_status, last_delivered_at, created_at FROM webhook_endpoints WHERE workspace_id = $1 ORDER BY id DESC",
          [access.workspaceId]
        )
        .catch(() => []),
      sql
        .query("SELECT COUNT(*)::int AS cnt FROM email_accounts WHERE workspace_id = $1 AND is_active = 1", [access.workspaceId])
        .catch(() => [{ cnt: 0 }]),
    ]);
    savedRows = conns || [];
    apiKeys = keys || [];
    webhooks = hooks || [];
    gmailCount = Number(gmailRows?.[0]?.cnt || 0);
  }

  const savedMap = new Map(savedRows.map((r: any) => [String(r.connector_key), r]));
  const integrations = CONNECTOR_CATALOG.map((def) => {
    const dbRow = savedMap.get(def.connector_key);
    const unlocked = access.isMasterOwner || Boolean(access.features[def.required_feature]);
    const status =
      def.connector_key === "gmail"
        ? gmailCount > 0
          ? "CONNECTED"
          : "NOT_CONNECTED"
        : dbRow?.status || "NOT_CONNECTED";

    return {
      ...def,
      unlocked,
      status,
      config_json: dbRow?.config_json || {},
      masked_preview: dbRow?.masked_preview || null,
      last_tested_at: dbRow?.last_tested_at || null,
      last_error: dbRow?.last_error || null,
    };
  });

  return NextResponse.json({
    integrations,
    api_keys: apiKeys,
    webhooks,
    entitlements: {
      custom_integrations: access.isMasterOwner || Boolean(access.features.custom_integrations),
      developer_api: access.isMasterOwner || Boolean(access.features.developer_api),
      webhooks: access.isMasterOwner || Boolean(access.features.webhooks),
      workflow_webhooks_http: access.isMasterOwner || Boolean(access.features.workflow_webhooks_http),
    },
  });
}
