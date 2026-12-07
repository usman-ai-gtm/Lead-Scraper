import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export const SPECIAL_PLAN_DISPLAY_NAME = "48-Hour Free Trial (30 Leads: Day 1 5+5, Day 2 10+10)";

export const TRIAL_DAY1_MAPS_LIMIT = 5;
export const TRIAL_DAY1_FIND_LIMIT = 5;
export const TRIAL_DAY2_MAPS_LIMIT = 10;
export const TRIAL_DAY2_FIND_LIMIT = 10;
export const TRIAL_TOTAL_LIMIT =
  TRIAL_DAY1_MAPS_LIMIT + TRIAL_DAY1_FIND_LIMIT + TRIAL_DAY2_MAPS_LIMIT + TRIAL_DAY2_FIND_LIMIT; // 30

export type TrialFeatureKind = "google_maps" | "find_leads";

export interface Free48hStatus {
  hasEntitlement: boolean;
  isActive: boolean;
  isExpired: boolean;
  locked: boolean;
  windowNumber: 1 | 2 | null;
  day1MapsUsed: number;
  day1FindUsed: number;
  day2MapsUsed: number;
  day2FindUsed: number;
  day1MapsRemaining: number;
  day1FindRemaining: number;
  day2MapsRemaining: number;
  day2FindRemaining: number;
  remainingMapsInCurrentDay: number;
  remainingFindInCurrentDay: number;
  window1Used: number;
  window2Used: number;
  remainingInCurrentWindow: number;
  totalUsed: number;
  totalRemaining: number;
  activatedAt: string | null;
  expiresAt: string | null;
  entitlementId: number | null;
}

export async function getClientFree48hStatus(
  userId: number,
  nowDate: Date = new Date()
): Promise<Free48hStatus> {
  const empty: Free48hStatus = {
    hasEntitlement: false,
    isActive: false,
    isExpired: false,
    locked: false,
    windowNumber: null,
    day1MapsUsed: 0,
    day1FindUsed: 0,
    day2MapsUsed: 0,
    day2FindUsed: 0,
    day1MapsRemaining: 0,
    day1FindRemaining: 0,
    day2MapsRemaining: 0,
    day2FindRemaining: 0,
    remainingMapsInCurrentDay: 0,
    remainingFindInCurrentDay: 0,
    window1Used: 0,
    window2Used: 0,
    remainingInCurrentWindow: 0,
    totalUsed: 0,
    totalRemaining: 0,
    activatedAt: null,
    expiresAt: null,
    entitlementId: null,
  };
  if (!isNeonConfigured() || !userId) return empty;

  const sql = getNeonSql()!;
  const rows = await sql.query(
    `SELECT * FROM free_48h_entitlements
     WHERE user_id = $1 AND revoked_at IS NULL
     ORDER BY id DESC LIMIT 1`,
    [userId]
  );
  if (!rows || rows.length === 0) return empty;

  const ent = rows[0];
  const d1Maps = Number(ent.day1_maps_used || 0);
  const d1Find = Number(ent.day1_find_used || 0);
  const d2Maps = Number(ent.day2_maps_used || 0);
  const d2Find = Number(ent.day2_find_used || 0);
  const legacyW1 = Number(ent.window1_used || 0);
  const legacyW2 = Number(ent.window2_used || 0);
  const effectiveW1 = Math.max(d1Maps + d1Find, legacyW1);
  const effectiveW2 = Math.max(d2Maps + d2Find, legacyW2);

  const activatedMs = new Date(ent.activated_at).getTime();
  const expiresMs = new Date(ent.expires_at).getTime();
  const nowMs = nowDate.getTime();

  if (!ent.is_active || nowMs >= expiresMs) {
    // Enforce server-side auto-lock at exact 48h expiration without modifying paid/converted accounts
    if (nowMs >= expiresMs && !ent.auto_locked_on_expiry) {
      await sql.query(
        `UPDATE users
         SET status = 'EXPIRED',
             subscription_status = 'EXPIRED',
             google_maps_enabled = FALSE,
             updated_at = NOW()::text
         WHERE id = $1
           AND UPPER(COALESCE(account_type, '')) = 'FREE_PREVIEW'
           AND UPPER(COALESCE(plan, '')) IN ('FREE_PREVIEW', 'FREE', 'BASIC')`,
        [userId]
      ).catch(() => {});
      await sql.query(
        `UPDATE free_48h_entitlements
         SET is_active = false, auto_locked_on_expiry = true, updated_at = NOW()
         WHERE id = $1`,
        [ent.id]
      ).catch(() => {});
    }

    return {
      ...empty,
      hasEntitlement: true,
      isActive: false,
      isExpired: true,
      locked: true,
      day1MapsUsed: d1Maps,
      day1FindUsed: d1Find,
      day2MapsUsed: d2Maps,
      day2FindUsed: d2Find,
      window1Used: effectiveW1,
      window2Used: effectiveW2,
      totalUsed: effectiveW1 + effectiveW2,
      activatedAt: new Date(ent.activated_at).toISOString(),
      expiresAt: new Date(ent.expires_at).toISOString(),
      entitlementId: ent.id,
    };
  }

  const elapsedMs = Math.max(0, nowMs - activatedMs);
  const windowNumber: 1 | 2 = elapsedMs < 24 * 3600 * 1000 ? 1 : 2;

  const day1MapsRemaining = Math.max(0, TRIAL_DAY1_MAPS_LIMIT - d1Maps);
  const day1FindRemaining = Math.max(0, TRIAL_DAY1_FIND_LIMIT - d1Find);
  const day2MapsRemaining = Math.max(0, TRIAL_DAY2_MAPS_LIMIT - d2Maps);
  const day2FindRemaining = Math.max(0, TRIAL_DAY2_FIND_LIMIT - d2Find);

  const remainingMapsInCurrentDay = windowNumber === 1 ? day1MapsRemaining : day2MapsRemaining;
  const remainingFindInCurrentDay = windowNumber === 1 ? day1FindRemaining : day2FindRemaining;
  const totalUsed = d1Maps + d1Find + d2Maps + d2Find;

  return {
    hasEntitlement: true,
    isActive: true,
    isExpired: false,
    locked: false,
    windowNumber,
    day1MapsUsed: d1Maps,
    day1FindUsed: d1Find,
    day2MapsUsed: d2Maps,
    day2FindUsed: d2Find,
    day1MapsRemaining,
    day1FindRemaining,
    day2MapsRemaining,
    day2FindRemaining,
    remainingMapsInCurrentDay,
    remainingFindInCurrentDay,
    window1Used: effectiveW1,
    window2Used: effectiveW2,
    remainingInCurrentWindow: remainingMapsInCurrentDay + remainingFindInCurrentDay,
    totalUsed,
    totalRemaining: Math.max(0, TRIAL_TOTAL_LIMIT - totalUsed),
    activatedAt: new Date(ent.activated_at).toISOString(),
    expiresAt: new Date(ent.expires_at).toISOString(),
    entitlementId: ent.id,
  };
}

/**
 * Atomically deducts lead allowance STRICTLY within the active feature bucket
 * (Google Maps Leads vs Find Leads) and 24-hour Day window (Day 1 = 5+5, Day 2 = 10+10).
 * Never transfers unused Google Maps quota into Find Leads or vice versa.
 */
export async function consumeFree48hFeatureQuota(
  entitlementId: number,
  windowNumber: 1 | 2,
  feature: TrialFeatureKind,
  count: number
): Promise<boolean> {
  if (!isNeonConfigured() || count <= 0) return false;
  const sql = getNeonSql()!;

  const featureCol =
    windowNumber === 1
      ? feature === "google_maps"
        ? "day1_maps_used"
        : "day1_find_used"
      : feature === "google_maps"
      ? "day2_maps_used"
      : "day2_find_used";

  const legacyWindowCol = windowNumber === 1 ? "window1_used" : "window2_used";
  const featureCap =
    windowNumber === 1
      ? feature === "google_maps"
        ? TRIAL_DAY1_MAPS_LIMIT
        : TRIAL_DAY1_FIND_LIMIT
      : feature === "google_maps"
      ? TRIAL_DAY2_MAPS_LIMIT
      : TRIAL_DAY2_FIND_LIMIT;

  const updated = await sql.query(
    `UPDATE free_48h_entitlements
     SET ${featureCol} = ${featureCol} + $1,
         ${legacyWindowCol} = ${legacyWindowCol} + $1,
         gemini_calls = gemini_calls + 1,
         updated_at = NOW()
     WHERE id = $2
       AND is_active = true
       AND revoked_at IS NULL
       AND expires_at > NOW()
       AND (${featureCol} + $1) <= $3
     RETURNING id`,
    [count, entitlementId, featureCap]
  );
  return Boolean(updated && updated.length > 0);
}

/**
 * Legacy compatible wrapper (maps onto find_leads bucket).
 */
export async function consumeFree48hQuota(
  entitlementId: number,
  windowNumber: 1 | 2,
  count: number
): Promise<boolean> {
  return consumeFree48hFeatureQuota(entitlementId, windowNumber, "find_leads", count);
}
