import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { verifyStrictMasterOwner } from "@/lib/maps-research-auth";
import { getNeonSql, isNeonConfigured, logAccountAudit } from "@/lib/neon-db";
import {
  resolveAuthoritativeV3Access,
  OfficialPlanKey,
  OFFICIAL_PLAN_ORDER,
  OFFICIAL_PLAN_PRICES,
  OFFICIAL_DEFAULT_QUOTAS,
  getDefaultFeatureSetForPlan,
  V3QuotaKey,
  currentMonthPeriodKey,
  currentDayPeriodKey,
} from "@/lib/v3-entitlements";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  noStore();
  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const clientId = parseInt(params.id, 10);
  if (Number.isNaN(clientId) || clientId <= 0) {
    return NextResponse.json({ detail: "Invalid client ID" }, { status: 400 });
  }
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const sql = getNeonSql()!;
  const [access, overrides, history, auditLogs, customLimits] = await Promise.all([
    resolveAuthoritativeV3Access({ id: clientId, _skipSessionVersionCheck: true }),
    sql.query("SELECT * FROM feature_overrides WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50", [clientId]),
    sql.query("SELECT * FROM subscription_history WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30", [clientId]),
    sql.query("SELECT * FROM feature_access_audit_logs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30", [clientId]),
    sql.query("SELECT * FROM usage_limits WHERE user_id = $1", [clientId]),
  ]);

  if (!access) return NextResponse.json({ detail: "Client not found" }, { status: 404 });

  return NextResponse.json({
    access,
    overrides,
    history,
    audit_logs: auditLogs,
    custom_limits: customLimits,
  });
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const clientId = parseInt(params.id, 10);
  if (Number.isNaN(clientId) || clientId <= 0) {
    return NextResponse.json({ detail: "Invalid client ID" }, { status: 400 });
  }
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const sql = getNeonSql()!;
  const targetRows = await sql.query(
    `SELECT * FROM users
     WHERE id = $1
       AND UPPER(COALESCE(account_type, '')) != 'MASTER_OWNER'
       AND UPPER(COALESCE(role, '')) NOT IN ('SUPER_ADMIN', 'ADMIN')
     LIMIT 1`,
    [clientId]
  );
  if (!targetRows || targetRows.length === 0) {
    return NextResponse.json({ detail: "Target client account not found or protected." }, { status: 404 });
  }
  const client = targetRows[0];
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").toLowerCase();

  // 1. Preview downgrade impact before applying
  if (action === "preview_plan_change") {
    const newPlan = String(body.plan_key || "STARTER").toUpperCase() as OfficialPlanKey;
    if (!OFFICIAL_PLAN_ORDER.includes(newPlan)) {
      return NextResponse.json({ detail: "Invalid plan_key" }, { status: 400 });
    }
    const currentAccess = await resolveAuthoritativeV3Access({ id: clientId, _skipSessionVersionCheck: true });
    const newFeatures = getDefaultFeatureSetForPlan(newPlan);
    const lostFeatures = Object.entries(currentAccess?.features || {})
      .filter(([k, enabled]) => enabled && !newFeatures[k])
      .map(([k]) => k);
    const activeWf = currentAccess?.quotas?.active_workflows?.used || 0;
    const newWfLimit = OFFICIAL_DEFAULT_QUOTAS[newPlan].active_workflows;
    return NextResponse.json({
      current_plan: currentAccess?.planKey,
      target_plan: newPlan,
      lost_features: lostFeatures,
      active_workflows_exceeded: newWfLimit >= 0 && activeWf > newWfLimit ? { current: activeWf, new_limit: newWfLimit } : null,
      new_quotas: OFFICIAL_DEFAULT_QUOTAS[newPlan],
    });
  }

  // 2. Assign Official Plan (STARTER | PROFESSIONAL | BUSINESS | AGENCY) with PKR or USD currency
  if (action === "assign_plan") {
    const planKey = String(body.plan_key || "STARTER").toUpperCase() as OfficialPlanKey;
    const currency = String(body.currency || "USD").toUpperCase() === "PKR" ? "PKR" : "USD";
    const status = ["ACTIVE", "EXPIRED", "SUSPENDED", "REVOKED"].includes(String(body.status || "ACTIVE").toUpperCase())
      ? String(body.status || "ACTIVE").toUpperCase()
      : "ACTIVE";
    const durationDays = Math.max(1, Math.min(3650, Number(body.duration_days || 30)));
    const expiresAtIso = body.expires_at
      ? new Date(body.expires_at).toISOString()
      : new Date(Date.now() + durationDays * 86400_000).toISOString();
    const billingAmount =
      body.billing_amount != null && !Number.isNaN(Number(body.billing_amount))
        ? Number(body.billing_amount)
        : OFFICIAL_PLAN_PRICES[planKey][currency].amount;

    if (!OFFICIAL_PLAN_ORDER.includes(planKey)) {
      return NextResponse.json({ detail: "Use official plans only: STARTER, PROFESSIONAL, BUSINESS, AGENCY" }, { status: 400 });
    }

    const prevAccess = await resolveAuthoritativeV3Access({ id: clientId, _skipSessionVersionCheck: true });
    const defaults = OFFICIAL_DEFAULT_QUOTAS[planKey];
    const featMap = getDefaultFeatureSetForPlan(planKey);
    const planLabel = `${planKey.charAt(0) + planKey.slice(1).toLowerCase()} (${OFFICIAL_PLAN_PRICES[planKey][currency].display}/mo)`;

    await sql.query(
      `INSERT INTO customer_subscriptions (
         user_id, workspace_id, plan_key, billing_currency, billing_amount, billing_interval,
         status, is_legacy, activated_at, expires_at, activated_by_user_id, notes, updated_at
       ) VALUES ($1, $2, $3, $4, $5, 'monthly', $6, FALSE, NOW(), $7::timestamptz, $8, $9, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         plan_key = EXCLUDED.plan_key,
         billing_currency = EXCLUDED.billing_currency,
         billing_amount = EXCLUDED.billing_amount,
         status = EXCLUDED.status,
         is_legacy = FALSE,
         activated_at = NOW(),
         expires_at = EXCLUDED.expires_at,
         activated_by_user_id = EXCLUDED.activated_by_user_id,
         notes = EXCLUDED.notes,
         updated_at = NOW()`,
      [clientId, client.workspace_id, planKey, currency, billingAmount, status, expiresAtIso, auth.ownerUser.id, body.notes || "Owner plan update"]
    );

    await sql.query(
      `UPDATE users SET
         account_type = 'PAID_CLIENT',
         plan = $2::varchar,
         plan_type = $3::text,
         plan_label = $4::text,
         status = $5::text,
         subscription_status = $6::varchar,
         subscription_start = NOW(),
         subscription_expires_at = $7::timestamptz,
         daily_email_limit = $8,
         max_leads_quota = $9,
         google_maps_enabled = TRUE,
         features_json = $10::jsonb,
         updated_at = NOW()::text
       WHERE id = $1`,
      [clientId, planKey, planKey, planLabel, status, status, expiresAtIso, defaults.daily_emails, defaults.monthly_leads, JSON.stringify(featMap)]
    );

    await sql.query(
      `INSERT INTO subscription_history (user_id, workspace_id, previous_plan_key, new_plan_key, billing_currency, billing_amount, action, reason, actor_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, 'OWNER_PLAN_ASSIGNED', $7, $8)`,
      [clientId, client.workspace_id, prevAccess?.planKey || null, planKey, currency, billingAmount, body.notes || "Updated via Owner Entitlements Console", auth.ownerUser.id]
    );

    await logAccountAudit({
      adminId: auth.ownerUser.id,
      adminEmail: auth.ownerUser.email,
      clientId,
      clientEmail: client.username,
      action: "ASSIGN_V3_PLAN",
      details: { plan_key: planKey, currency, amount: billingAmount, status, expires_at: expiresAtIso },
    });

    return NextResponse.json({ status: "success", plan_key: planKey, expires_at: expiresAtIso });
  }

  // 3. Grant temporary or permanent reversible feature override
  if (action === "grant_override") {
    const featureKey = String(body.feature_key || "").trim();
    const isAllowed = typeof body.is_allowed === "boolean" ? body.is_allowed : true;
    const reason = String(body.reason || "Owner temporary override").trim();
    const expiresAtIso = body.expires_at ? new Date(body.expires_at).toISOString() : null;
    if (!featureKey) return NextResponse.json({ detail: "feature_key required" }, { status: 400 });

    const ins = await sql.query(
      `INSERT INTO feature_overrides (user_id, feature_key, is_allowed, reason, expires_at, granted_by_user_id)
       VALUES ($1, $2, $3, $4, $5::timestamptz, $6)
       RETURNING *`,
      [clientId, featureKey, isAllowed, reason, expiresAtIso, auth.ownerUser.id]
    );
    await logAccountAudit({
      adminId: auth.ownerUser.id,
      adminEmail: auth.ownerUser.email,
      clientId,
      clientEmail: client.username,
      action: "GRANT_FEATURE_OVERRIDE",
      details: { feature_key: featureKey, is_allowed: isAllowed, expires_at: expiresAtIso, reason },
    });
    return NextResponse.json({ status: "success", override: ins[0] });
  }

  // 4. Instantly revoke override
  if (action === "revoke_override") {
    const overrideId = Number(body.override_id);
    if (!overrideId) return NextResponse.json({ detail: "override_id required" }, { status: 400 });
    await sql.query(
      "UPDATE feature_overrides SET revoked_at = NOW(), revoked_by_user_id = $2, updated_at = NOW() WHERE id = $1 AND user_id = $3",
      [overrideId, auth.ownerUser.id, clientId]
    );
    return NextResponse.json({ status: "success", revoked_override_id: overrideId });
  }

  // 5. Update customizable client/Agency quota limits
  if (action === "update_quotas") {
    const quotasInput = body.quotas || {};
    const validKeys: V3QuotaKey[] = [
      "active_workflows",
      "monthly_workflow_executions",
      "monthly_leads",
      "daily_emails",
      "monthly_ai_agent_runs",
      "workspaces",
    ];
    for (const qk of validKeys) {
      if (quotasInput[qk] !== undefined && quotasInput[qk] !== null && quotasInput[qk] !== "") {
        const val = parseInt(String(quotasInput[qk]), 10);
        if (!Number.isNaN(val)) {
          await sql.query(
            `INSERT INTO usage_limits (user_id, quota_key, limit_value, updated_by_user_id, reason, updated_at)
             VALUES ($1, $2, $3, $4, $5, NOW())
             ON CONFLICT (user_id, quota_key) DO UPDATE SET
               limit_value = EXCLUDED.limit_value,
               updated_by_user_id = EXCLUDED.updated_by_user_id,
               reason = EXCLUDED.reason,
               updated_at = NOW()`,
            [clientId, qk, val, auth.ownerUser.id, body.reason || "Owner custom quota adjustment"]
          );
        }
      }
    }
    return NextResponse.json({ status: "success", message: "Custom quotas updated." });
  }

  // 6. Reset usage counters cleanly
  if (action === "reset_counters") {
    const quotaKey = body.quota_key ? String(body.quota_key) : null;
    if (quotaKey) {
      await sql.query("UPDATE usage_counters SET used_value = 0, updated_at = NOW() WHERE user_id = $1 AND quota_key = $2", [clientId, quotaKey]);
    } else {
      await sql.query(
        "UPDATE usage_counters SET used_value = 0, updated_at = NOW() WHERE user_id = $1 AND period_key IN ($2, $3)",
        [clientId, currentMonthPeriodKey(), currentDayPeriodKey()]
      );
    }
    return NextResponse.json({ status: "success", message: "Usage counters reset." });
  }

  return NextResponse.json({ detail: "Unsupported action" }, { status: 400 });
}
