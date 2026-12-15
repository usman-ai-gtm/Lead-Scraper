import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { verifyStrictMasterOwner } from "@/lib/maps-research-auth";
import { getNeonSql, isNeonConfigured, logAccountAudit } from "@/lib/neon-db";
import { getPlanCatalog, OfficialPlanKey, OFFICIAL_PLAN_ORDER } from "@/lib/v3-entitlements";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  }
  const catalog = await getPlanCatalog({ includeLegacy: true });
  return NextResponse.json(catalog);
}

export async function POST(req: Request) {
  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }
  const sql = getNeonSql()!;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").toLowerCase();

  // Toggle global Google Maps Research Studio release gate (default FALSE = strictly Master Owner only)
  if (action === "toggle_release_flag") {
    const flagKey = String(body.flag_key || "google_maps_research_studio_enabled").trim();
    const isEnabled = Boolean(body.is_enabled);
    await sql.query(
      `INSERT INTO platform_release_flags (flag_key, is_enabled, updated_by_user_id, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (flag_key) DO UPDATE SET
         is_enabled = EXCLUDED.is_enabled,
         updated_by_user_id = EXCLUDED.updated_by_user_id,
         updated_at = NOW()`,
      [flagKey, isEnabled, auth.ownerUser.id]
    );
    await logAccountAudit({
      adminId: auth.ownerUser.id,
      adminEmail: auth.ownerUser.email,
      clientId: auth.ownerUser.id,
      clientEmail: auth.ownerUser.email,
      action: "TOGGLE_PLATFORM_RELEASE_FLAG",
      details: { flag_key: flagKey, is_enabled: isEnabled },
    });
    return NextResponse.json({ status: "success", flag_key: flagKey, is_enabled: isEnabled });
  }

  // Update official plan pricing in PKR or USD directly in DB
  if (action === "update_plan_price") {
    const planKey = String(body.plan_key || "").toUpperCase() as OfficialPlanKey;
    const currency = String(body.currency || "USD").toUpperCase();
    const billingInterval = String(body.billing_interval || "monthly").toLowerCase() === "yearly" ? "yearly" : "monthly";
    const amount = Number(body.amount);
    if (!OFFICIAL_PLAN_ORDER.includes(planKey)) {
      return NextResponse.json({ detail: "Invalid official plan_key" }, { status: 400 });
    }
    if (!["PKR", "USD"].includes(currency) || Number.isNaN(amount) || amount < 0) {
      return NextResponse.json({ detail: "Invalid currency or amount" }, { status: 400 });
    }
    const isStartingFrom = planKey === "AGENCY" ? true : Boolean(body.is_starting_from);
    const displayPrice =
      body.display_price && String(body.display_price).trim()
        ? String(body.display_price).trim()
        : currency === "PKR"
        ? `PKR ${Math.round(amount).toLocaleString("en-US")}${isStartingFrom ? "+" : ""}`
        : `$${Number.isInteger(amount) ? amount : amount.toFixed(2)}${isStartingFrom ? "+" : ""}`;

    await sql.query(
      `INSERT INTO plan_prices (plan_key, currency, billing_interval, amount, display_price, is_starting_from, is_active, updated_at)
       VALUES ($1, $2, $6, $3, $4, $5, TRUE, NOW())
       ON CONFLICT (plan_key, currency, billing_interval) DO UPDATE SET
         amount = EXCLUDED.amount,
         display_price = EXCLUDED.display_price,
         is_starting_from = EXCLUDED.is_starting_from,
         updated_at = NOW()`,
      [planKey, currency, amount, displayPrice, isStartingFrom, billingInterval]
    );
    return NextResponse.json({ status: "success", plan_key: planKey, currency, amount, display_price: displayPrice });
  }

  // Toggle feature inclusion for an official plan
  if (action === "toggle_plan_feature") {
    const planKey = String(body.plan_key || "").toUpperCase() as OfficialPlanKey;
    const featureKey = String(body.feature_key || "").trim();
    const isEnabled = Boolean(body.is_enabled);
    if (!OFFICIAL_PLAN_ORDER.includes(planKey) || !featureKey) {
      return NextResponse.json({ detail: "Invalid official plan_key or feature_key" }, { status: 400 });
    }
    await sql.query(
      `INSERT INTO plan_features (plan_key, feature_key, is_enabled)
       VALUES ($1, $2, $3)
       ON CONFLICT (plan_key, feature_key) DO UPDATE SET is_enabled = EXCLUDED.is_enabled`,
      [planKey, featureKey, isEnabled]
    );
    return NextResponse.json({ status: "success", plan_key: planKey, feature_key: featureKey, is_enabled: isEnabled });
  }

  return NextResponse.json({ detail: "Unsupported action" }, { status: 400 });
}
