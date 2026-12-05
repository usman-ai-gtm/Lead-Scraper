import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export const SPECIAL_PLAN_DISPLAY_NAME = "48 Hours Per Day 10 Lead";

export interface Free48hStatus {
  hasEntitlement: boolean;
  isActive: boolean;
  isExpired: boolean;
  windowNumber: 1 | 2 | null;
  window1Used: number;
  window2Used: number;
  remainingInCurrentWindow: number;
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
    windowNumber: null,
    window1Used: 0,
    window2Used: 0,
    remainingInCurrentWindow: 0,
    totalRemaining: 0,
    activatedAt: null,
    expiresAt: null,
    entitlementId: null,
  };
  if (!isNeonConfigured() || !userId) return empty;

  const sql = getNeonSql()!;
  const rows = await sql.query(
    `SELECT * FROM free_48h_entitlements
     WHERE user_id = $1 AND is_active = true AND revoked_at IS NULL
     ORDER BY id DESC LIMIT 1`,
    [userId]
  );
  if (!rows || rows.length === 0) return empty;

  const ent = rows[0];
  const activatedMs = new Date(ent.activated_at).getTime();
  const expiresMs = new Date(ent.expires_at).getTime();
  const nowMs = nowDate.getTime();

  if (nowMs >= expiresMs) {
    return {
      ...empty,
      hasEntitlement: true,
      isExpired: true,
      window1Used: Number(ent.window1_used || 0),
      window2Used: Number(ent.window2_used || 0),
      activatedAt: new Date(ent.activated_at).toISOString(),
      expiresAt: new Date(ent.expires_at).toISOString(),
      entitlementId: ent.id,
    };
  }

  const elapsedMs = Math.max(0, nowMs - activatedMs);
  const windowNumber: 1 | 2 = elapsedMs < 24 * 3600 * 1000 ? 1 : 2;
  const w1 = Number(ent.window1_used || 0);
  const w2 = Number(ent.window2_used || 0);
  const currentUsed = windowNumber === 1 ? w1 : w2;
  const remainingInCurrentWindow = Math.max(0, 10 - currentUsed);
  const totalRemaining = Math.max(0, 20 - (w1 + w2));

  return {
    hasEntitlement: true,
    isActive: true,
    isExpired: false,
    windowNumber,
    window1Used: w1,
    window2Used: w2,
    remainingInCurrentWindow,
    totalRemaining,
    activatedAt: new Date(ent.activated_at).toISOString(),
    expiresAt: new Date(ent.expires_at).toISOString(),
    entitlementId: ent.id,
  };
}

/**
 * Atomically reserves up to `requested` leads in the active 24h window.
 * Prevents concurrent tabs/requests from exceeding 10 leads/window.
 */
export async function consumeFree48hQuota(
  entitlementId: number,
  windowNumber: 1 | 2,
  count: number
): Promise<boolean> {
  if (!isNeonConfigured() || count <= 0) return false;
  const sql = getNeonSql()!;
  const col = windowNumber === 1 ? "window1_used" : "window2_used";

  const updated = await sql.query(
    `UPDATE free_48h_entitlements
     SET ${col} = ${col} + $1, gemini_calls = gemini_calls + 1, updated_at = NOW()
     WHERE id = $2 AND is_active = true AND revoked_at IS NULL AND expires_at > NOW()
       AND (${col} + $1) <= 10
     RETURNING id`,
    [count, entitlementId]
  );
  return updated && updated.length > 0;
}
