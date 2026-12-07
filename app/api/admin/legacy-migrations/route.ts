import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { verifyStrictMasterOwner } from "@/lib/maps-research-auth";
import { getNeonSql, isNeonConfigured, logAccountAudit } from "@/lib/neon-db";
import {
  OfficialPlanKey,
  OFFICIAL_PLAN_ORDER,
  OFFICIAL_PLAN_PRICES,
  OFFICIAL_DEFAULT_QUOTAS,
  getDefaultFeatureSetForPlan,
} from "@/lib/v3-entitlements";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

function recommendV3Target(legacyPlanKey: string, currentPlanRaw: string): OfficialPlanKey {
  const k = `${legacyPlanKey} ${currentPlanRaw}`.toUpperCase();
  if (k.includes("LIFETIME") || k.includes("ANNUAL")) return "PROFESSIONAL";
  if (k.includes("CUSTOM")) return "BUSINESS";
  return "STARTER";
}

export async function GET(req: Request) {
  noStore();
  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  if (!isNeonConfigured()) return NextResponse.json({ legacy_customers: [], migration_logs: [] });

  const sql = getNeonSql()!;
  const [rows, logs] = await Promise.all([
    sql.query(
      `SELECT u.id, u.username, u.email, u.full_name, u.workspace_id, u.plan, u.plan_type, u.plan_label,
              u.status AS user_status, u.subscription_status, u.subscription_expires_at,
              u.google_maps_enabled, u.daily_email_limit, u.max_leads_quota,
              cs.plan_key AS v3_plan_key, cs.is_legacy, cs.legacy_plan_code, cs.status AS v3_status, cs.billing_currency, cs.expires_at AS v3_expires_at
       FROM users u
       LEFT JOIN customer_subscriptions cs ON cs.user_id = u.id
       WHERE UPPER(COALESCE(u.account_type, '')) != 'MASTER_OWNER'
         AND UPPER(COALESCE(u.role, '')) NOT IN ('SUPER_ADMIN', 'ADMIN')
         AND (cs.is_legacy = TRUE OR UPPER(COALESCE(u.plan, '')) IN ('BASIC', 'LIFETIME', 'CUSTOM', 'ANNUAL'))
       ORDER BY u.id ASC`
    ),
    sql
      .query(
        `SELECT l.*, u.username, u.email
         FROM legacy_migration_logs l
         LEFT JOIN users u ON u.id = l.user_id
         ORDER BY l.created_at DESC LIMIT 100`
      )
      .catch(() => []),
  ]);

  const legacyCustomers = (rows || []).map((r: any) => ({
    ...r,
    recommended_plan: recommendV3Target(String(r.v3_plan_key || ""), String(r.plan || "")),
  }));

  return NextResponse.json({
    legacy_customers: legacyCustomers,
    migration_logs: logs,
  });
}

export async function POST(req: Request) {
  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });

  const body = await req.json().catch(() => ({}));
  const targetUserId = Number(body.user_id);
  const targetPlan = String(body.target_plan || "").toUpperCase() as OfficialPlanKey;
  const currency = String(body.currency || "USD").toUpperCase() === "PKR" ? "PKR" : "USD";
  const durationDays = Math.max(1, Math.min(3650, Number(body.duration_days || 30)));
  const notes = String(body.notes || "").trim();

  if (!targetUserId || Number.isNaN(targetUserId)) {
    return NextResponse.json({ detail: "Valid user_id required" }, { status: 400 });
  }
  if (!OFFICIAL_PLAN_ORDER.includes(targetPlan)) {
    return NextResponse.json({ detail: "target_plan must be STARTER, PROFESSIONAL, BUSINESS, or AGENCY" }, { status: 400 });
  }

  const sql = getNeonSql()!;
  const existing = await sql.query(
    `SELECT u.*, cs.plan_key AS cs_plan_key, cs.is_legacy, cs.legacy_plan_code
     FROM users u
     LEFT JOIN customer_subscriptions cs ON cs.user_id = u.id
     WHERE u.id = $1
       AND UPPER(COALESCE(u.account_type, '')) != 'MASTER_OWNER'
       AND UPPER(COALESCE(u.role, '')) NOT IN ('SUPER_ADMIN', 'ADMIN')
     LIMIT 1`,
    [targetUserId]
  );

  if (!existing || existing.length === 0) {
    return NextResponse.json({ detail: "Legacy client not found" }, { status: 404 });
  }

  const prev = existing[0];
  const prevLegacyPlan = String(prev.cs_plan_key || prev.plan || "LEGACY_UNKNOWN");
  const expiresAtIso = new Date(Date.now() + durationDays * 86400_000).toISOString();
  const billingAmount = OFFICIAL_PLAN_PRICES[targetPlan][currency].amount;
  const defaults = OFFICIAL_DEFAULT_QUOTAS[targetPlan];
  const featureSet = getDefaultFeatureSetForPlan(targetPlan);
  const planLabel = `${targetPlan.charAt(0) + targetPlan.slice(1).toLowerCase()} Plan (${OFFICIAL_PLAN_PRICES[targetPlan][currency].display}/mo)`;

  await sql.query(
    `INSERT INTO customer_subscriptions (
       user_id, workspace_id, plan_key, billing_currency, billing_amount, billing_interval,
       status, is_legacy, legacy_plan_code, activated_at, expires_at, activated_by_user_id, notes, updated_at
     ) VALUES ($1, $2, $3, $4, $5, 'monthly', 'ACTIVE', FALSE, $6, NOW(), $7::timestamptz, $8, $9, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       plan_key = EXCLUDED.plan_key,
       billing_currency = EXCLUDED.billing_currency,
       billing_amount = EXCLUDED.billing_amount,
       status = 'ACTIVE',
       is_legacy = FALSE,
       activated_at = NOW(),
       expires_at = EXCLUDED.expires_at,
       activated_by_user_id = EXCLUDED.activated_by_user_id,
       notes = EXCLUDED.notes,
       updated_at = NOW()`,
    [
      targetUserId,
      prev.workspace_id,
      targetPlan,
      currency,
      billingAmount,
      prevLegacyPlan,
      expiresAtIso,
      auth.ownerUser.id,
      notes || `Migrated explicitly from ${prevLegacyPlan} to ${targetPlan} (${currency}) by Master Owner.`,
    ]
  );

  // Sync legacy fields on users cleanly while strictly preserving data & workspace
  await sql.query(
    `UPDATE users SET
       plan = $2::varchar,
       plan_type = $3::text,
       plan_label = $4::text,
       status = 'ACTIVE',
       subscription_status = 'ACTIVE',
       subscription_start = NOW(),
       subscription_expires_at = $5::timestamptz,
       daily_email_limit = $6,
       max_leads_quota = $7,
       google_maps_enabled = TRUE,
       features_json = $8::jsonb,
       updated_at = NOW()::text
     WHERE id = $1`,
    [
      targetUserId,
      targetPlan,
      targetPlan,
      planLabel,
      expiresAtIso,
      defaults.daily_emails,
      defaults.monthly_leads,
      JSON.stringify(featureSet),
    ]
  );

  await Promise.all([
    sql.query(
      `INSERT INTO legacy_migration_logs (user_id, previous_legacy_plan, target_plan_key, billing_currency, actor_user_id, notes, snapshot_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        targetUserId,
        prevLegacyPlan,
        targetPlan,
        currency,
        auth.ownerUser.id,
        notes || `Migrated to ${targetPlan}`,
        JSON.stringify({
          plan: prev.plan,
          plan_type: prev.plan_type,
          status: prev.status,
          daily_email_limit: prev.daily_email_limit,
          max_leads_quota: prev.max_leads_quota,
          google_maps_enabled: prev.google_maps_enabled,
        }),
      ]
    ),
    sql.query(
      `INSERT INTO subscription_history (user_id, workspace_id, previous_plan_key, new_plan_key, billing_currency, billing_amount, action, reason, actor_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, 'LEGACY_MIGRATION', $7, $8)`,
      [targetUserId, prev.workspace_id, prevLegacyPlan, targetPlan, currency, billingAmount, notes || "Master Owner legacy migration", auth.ownerUser.id]
    ),
    logAccountAudit({
      adminId: auth.ownerUser.id,
      adminEmail: auth.ownerUser.email,
      clientId: targetUserId,
      clientEmail: prev.username,
      action: "LEGACY_CUSTOMER_MIGRATED",
      details: { from: prevLegacyPlan, to: targetPlan, currency, expires_at: expiresAtIso },
    }),
  ]);

  return NextResponse.json({
    status: "success",
    message: `Customer #${targetUserId} (${prev.username}) migrated safely from ${prevLegacyPlan} to ${targetPlan} (${currency}).`,
    target_plan: targetPlan,
    expires_at: expiresAtIso,
  });
}
