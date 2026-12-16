import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import {
  isMasterOwnerUser,
  listPrivateFeaturesWithGrants,
  logPrivateFeatureAudit,
  PrivateFeatureAccessLevel,
} from "@/lib/private-features";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

const GENUINE_PRIVATE_MODULE_KEYS = new Set<string>([
  "google_maps_research_studio",
  "google_sheets_mail_merge",
  "business_contact_enrichment_studio",
  "linkedin_research_studio",
  "linkedin_profile_enrichment",
  "whatsapp_contacts_management",
  "software_buyer_discovery",
  "all_other_resources_research",
  "lead_distribution_studio",
  "daily_mail_merge_manager",
]);

async function syncDynamicCatalogToPrivateFeatures(sql: any) {
  const catalogRows = await sql
    .query(
      `SELECT feature_key, name, category, description, is_owner_controlled_release, sort_order
       FROM feature_catalog
       WHERE is_owner_controlled_release = TRUE
       ORDER BY sort_order ASC`
    )
    .catch(() => []);

  for (const row of catalogRows || []) {
    const fk = String(row.feature_key || "").trim();
    if (!fk || !GENUINE_PRIVATE_MODULE_KEYS.has(fk)) continue;
    const defaultLevel: PrivateFeatureAccessLevel = "MASTER_OWNER_ONLY";
    const routeHint =
      fk === "google_maps_research_studio"
        ? "/app/admin/maps-research"
        : fk === "google_sheets_mail_merge"
        ? "/app/admin/mail-merge"
        : fk === "business_contact_enrichment_studio"
        ? "/app/admin/business-enrichment"
        : fk === "lead_distribution_studio"
        ? "/app/admin/lead-distribution"
        : fk === "daily_mail_merge_manager"
        ? "/app/admin/daily-mail-merge"
        : null;

    await sql
      .query(
        `INSERT INTO private_features (feature_key, name, description, access_level, route_path, category, created_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, 2)
         ON CONFLICT (feature_key) DO UPDATE SET
           category = COALESCE(private_features.category, EXCLUDED.category),
           description = COALESCE(private_features.description, EXCLUDED.description)`,
        [
          fk,
          String(row.name || fk),
          String(row.description || ""),
          defaultLevel,
          routeHint,
          String(row.category || "Owner Research"),
        ]
      )
      .catch(() => {});
  }
}

export async function GET(req: Request) {
  noStore();
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  if (!isMasterOwnerUser(user)) {
    return NextResponse.json({ detail: "Master Owner access required" }, { status: 403 });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ features: [], grants: [], auditLogs: [], clients: [] });
  }

  const sql = getNeonSql()!;
  await syncDynamicCatalogToPrivateFeatures(sql);
  const data = await listPrivateFeaturesWithGrants();

  // Include ALL registered non-owner clients with active + revoked history visibility
  const clients = await sql.query(
    `SELECT u.id, u.email, u.username, u.full_name, u.role::text AS role, u.account_type::text AS account_type,
            u.plan::text AS plan, u.status::text AS status, u.workspace_id, u.subscription_expires_at, u.created_at,
            CASE WHEN UPPER(COALESCE(u.account_type::text, '')) = 'FREE_PREVIEW' OR UPPER(COALESCE(u.plan::text, '')) = 'FREE_PREVIEW'
                 THEN TRUE ELSE FALSE END AS is_free_preview
     FROM users u
     WHERE UPPER(COALESCE(u.role::text, '')) != 'SUPER_ADMIN'
       AND UPPER(COALESCE(u.account_type::text, '')) != 'MASTER_OWNER'
       AND UPPER(COALESCE(u.plan::text, '')) != 'OWNER_LIFETIME'
     ORDER BY u.created_at DESC, u.id DESC`
  );

  // Pull all active & revoked private_feature_access rows cleanly
  const allAccessRows = await sql
    .query(
      `SELECT pfa.*, u.email, u.username, u.full_name, u.account_type::text AS account_type, u.plan::text AS plan, u.status::text AS status
       FROM private_feature_access pfa
       JOIN users u ON u.id = pfa.user_id
       ORDER BY pfa.updated_at DESC, pfa.id DESC`
    )
    .catch(() => data.grants || []);

  const enrichedClients = await Promise.all(
    clients.map(async (c: any) => {
      if (c.is_free_preview) {
        const previewCounts = await sql
          .query(
            `SELECT COUNT(*)::int AS cnt FROM free_preview_maps_usage WHERE user_id = $1 AND created_at >= NOW() - INTERVAL '24 hours'`,
            [c.id]
          )
          .catch(() => []);
        const used24h = Number(previewCounts?.[0]?.cnt || 0);
        return {
          ...c,
          preview_urls_used_24h: used24h,
          preview_urls_remaining_24h: Math.max(0, 10 - used24h),
        };
      }
      return c;
    })
  );

  const filteredFeatures = (data.features || []).filter((f: any) => {
    const fk = String(f.feature_key || "");
    const lvl = String(f.access_level || "").toUpperCase();
    const cat = String(f.category || "");
    if (lvl === "DISABLED") return false;
    return GENUINE_PRIVATE_MODULE_KEYS.has(fk) || cat === "Owner Research" || cat === "Custom Private Tool";
  });

  return NextResponse.json({
    ...data,
    features: filteredFeatures,
    grants: allAccessRows,
    clients: enrichedClients,
  });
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

  const sql = getNeonSql()!;
  const actorId = Number(user.id || user.sub || 2);

  // Bulk Client Multi-Feature Grant / Revoke action (Part 2)
  if (body.action === "bulk_client_update") {
    const targetUserId = Number(body.client_user_id);
    const featureKeys: string[] = Array.isArray(body.feature_keys)
      ? body.feature_keys.map((k: any) => String(k).trim()).filter(Boolean)
      : [];
    const selectedSet = new Set(featureKeys);

    if (!targetUserId || Number.isNaN(targetUserId)) {
      return NextResponse.json({ detail: "Valid client_user_id required" }, { status: 400 });
    }
    const clientRows = await sql.query("SELECT id, workspace_id, email FROM users WHERE id = $1 LIMIT 1", [targetUserId]);
    if (!clientRows?.[0]) {
      return NextResponse.json({ detail: "Client account not found" }, { status: 404 });
    }
    const workspaceId = Number(clientRows[0].workspace_id || 1);

    const allFeatures = await sql.query("SELECT feature_key, access_level FROM private_features");
    for (const f of allFeatures) {
      const fk = String(f.feature_key);
      const shouldEnable = selectedSet.has(fk);
      if (shouldEnable && String(f.access_level).toUpperCase() === "MASTER_OWNER_ONLY") {
        // Automatically promote from MASTER_OWNER_ONLY -> SELECTED_CLIENTS so selected grant takes effect safely without opening ALL_CLIENTS
        await sql.query(
          "UPDATE private_features SET access_level = 'SELECTED_CLIENTS', updated_at = NOW() WHERE feature_key = $1",
          [fk]
        );
      }

      const prevRow = await sql
        .query("SELECT is_active FROM private_feature_access WHERE feature_key = $1 AND user_id = $2 LIMIT 1", [fk, targetUserId])
        .catch(() => []);
      const wasActive = Boolean(prevRow?.[0]?.is_active);
      if (shouldEnable || wasActive) {
        await sql.query(
          `INSERT INTO private_feature_access (feature_key, user_id, workspace_id, granted_by_user_id, is_active, updated_at)
           VALUES ($1, $2, $3, $4, $5, NOW())
           ON CONFLICT (feature_key, user_id) DO UPDATE SET
             is_active = EXCLUDED.is_active,
             granted_by_user_id = EXCLUDED.granted_by_user_id,
             updated_at = NOW()`,
          [fk, targetUserId, workspaceId, actorId, shouldEnable]
        );
        if (shouldEnable !== wasActive) {
          await logPrivateFeatureAudit({
            featureKey: fk,
            actorUserId: actorId,
            targetUserId,
            action: shouldEnable ? "GRANT_CLIENT_ACCESS" : "REVOKE_CLIENT_ACCESS",
            newState: { is_active: shouldEnable },
          });
        }
      }
    }

    return NextResponse.json({
      ok: true,
      client_user_id: targetUserId,
      active_feature_keys: featureKeys,
    });
  }

  // Standard register new private feature (ALWAYS MASTER_OWNER_ONLY by default)
  const featureKey = String(body.feature_key || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_");
  const name = String(body.name || "").trim();
  const description = String(body.description || "").trim();
  const routePath = String(body.route_path || "").trim() || null;
  const category = String(body.category || "Owner Research").trim();

  if (!featureKey || !name) {
    return NextResponse.json({ detail: "feature_key and name are required" }, { status: 400 });
  }

  const inserted = await sql.query(
    `INSERT INTO private_features (feature_key, name, description, access_level, route_path, category, created_by_user_id)
     VALUES ($1, $2, $3, 'MASTER_OWNER_ONLY', $4, $5, $6)
     ON CONFLICT (feature_key) DO UPDATE SET
       name = EXCLUDED.name,
       description = COALESCE(NULLIF(EXCLUDED.description, ''), private_features.description),
       route_path = COALESCE(EXCLUDED.route_path, private_features.route_path),
       category = EXCLUDED.category,
       updated_at = NOW()
     RETURNING *`,
    [featureKey, name, description, routePath, category, actorId]
  );

  await logPrivateFeatureAudit({
    featureKey,
    actorUserId: actorId,
    action: "CREATE_PRIVATE_FEATURE",
    newState: inserted[0],
  });

  return NextResponse.json({ feature: inserted[0] }, { status: 201 });
}
