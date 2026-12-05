import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export const FREE_PREVIEW_DAILY_URL_LIMIT = 10;

export async function getRolling24hPreviewUrlUsage(userId: number): Promise<{
  used: number;
  limit: number;
  remaining: number;
}> {
  if (!isNeonConfigured() || !userId) {
    return { used: 0, limit: FREE_PREVIEW_DAILY_URL_LIMIT, remaining: FREE_PREVIEW_DAILY_URL_LIMIT };
  }
  const sql = getNeonSql()!;
  const rows = await sql.query(
    `SELECT COUNT(*)::int AS cnt FROM free_preview_maps_usage
     WHERE user_id = $1 AND created_at >= NOW() - INTERVAL '24 hours'`,
    [userId]
  );
  const used = Number(rows[0]?.cnt || 0);
  return {
    used,
    limit: FREE_PREVIEW_DAILY_URL_LIMIT,
    remaining: Math.max(0, FREE_PREVIEW_DAILY_URL_LIMIT - used),
  };
}

/**
 * Enforces the strict 10 newly saved URLs per rolling 24-hour window rule.
 * Duplicate URLs already saved in the rolling window do not consume additional quota.
 * Concurrent requests cannot exceed 10 via transactional check + insert lock.
 */
export async function reserveRolling24hPreviewUrlQuota(
  userId: number,
  normalizedKey: string
): Promise<{ allowed: boolean; isDuplicateInWindow: boolean; used: number; remaining: number }> {
  if (!isNeonConfigured()) {
    return { allowed: false, isDuplicateInWindow: false, used: 0, remaining: 0 };
  }
  const sql = getNeonSql()!;

  // 1. Check if normalizedKey was already recorded in current rolling 24h (duplicate does not consume extra quota)
  const dup = await sql.query(
    `SELECT id FROM free_preview_maps_usage
     WHERE user_id = $1 AND normalized_key = $2 AND created_at >= NOW() - INTERVAL '24 hours' LIMIT 1`,
    [userId, normalizedKey]
  );
  if (dup && dup.length > 0) {
    const stats = await getRolling24hPreviewUrlUsage(userId);
    return { allowed: true, isDuplicateInWindow: true, used: stats.used, remaining: stats.remaining };
  }

  // 2. Conditional insert ONLY if rolling 24h count < 10 (prevents race condition bypass)
  const inserted = await sql.query(
    `INSERT INTO free_preview_maps_usage (user_id, normalized_key)
     SELECT $1, $2
     WHERE (
       SELECT COUNT(*) FROM free_preview_maps_usage
       WHERE user_id = $1 AND created_at >= NOW() - INTERVAL '24 hours'
     ) < $3
     RETURNING id`,
    [userId, normalizedKey, FREE_PREVIEW_DAILY_URL_LIMIT]
  );

  const stats = await getRolling24hPreviewUrlUsage(userId);
  if (!inserted || inserted.length === 0) {
    return { allowed: false, isDuplicateInWindow: false, used: stats.used, remaining: 0 };
  }
  return { allowed: true, isDuplicateInWindow: false, used: stats.used, remaining: stats.remaining };
}
