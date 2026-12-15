import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getPlanCatalog } from "@/lib/v3-entitlements";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

/**
 * Public Plan Catalogue API — Database-Backed Dual-Market (PKR & USD).
 * Returns ONLY active official plans (STARTER, PROFESSIONAL, BUSINESS, AGENCY).
 * Legacy retired plans are never returned on public pricing/checkout routes.
 */
export async function GET(req: Request) {
  noStore();
  try {
    const url = new URL(req.url);
    const currencyParam = String(url.searchParams.get("currency") || "").toUpperCase();
    const catalog = await getPlanCatalog({ includeLegacy: false });
    let agencyAddonOptions: Array<{ feature_key: string; name: string; category: string; description: string }> = [];
    if (isNeonConfigured()) {
      const sql = getNeonSql();
      if (sql) {
        const rows = await sql
          .query(
            `SELECT feature_key, name, category, description
             FROM private_features
             WHERE access_level != 'DISABLED'
             ORDER BY id ASC`
          )
          .catch(() => []);
        agencyAddonOptions = (rows || []).map((r: any) => ({
          feature_key: String(r.feature_key),
          name: String(r.name),
          category: String(r.category || "Add-On"),
          description: String(r.description || ""),
        }));
      }
    }

    return NextResponse.json({
      plans: catalog.plans,
      feature_catalog: catalog.feature_catalog,
      release_flags: catalog.release_flags,
      agency_addon_options: agencyAddonOptions,
      agency_max_addons: 2,
      preferred_currency: currencyParam === "PKR" ? "PKR" : currencyParam === "USD" ? "USD" : null,
      currencies_supported: ["PKR", "USD"],
      trial_note: "48-Hour Free Trial stays separate (Day 1: 5 Maps + 5 Find Leads, Day 2: 10 Maps + 10 Find Leads, 30 max, auto-lock at 48h).",
    });
  } catch (err: any) {
    console.error("[GET /api/plans] Error:", err);
    return NextResponse.json({ detail: err?.message || "Failed to load plan catalog" }, { status: 500 });
  }
}
