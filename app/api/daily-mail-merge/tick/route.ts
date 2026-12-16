import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { verifyWorkspaceToolOrOwnerAccess } from "@/lib/enrichment-auth";
import {
  ensureDailyMailMergeSchema,
  getImportedTodayPktCount,
  getKarachiDateParts,
  logDailyAudit,
  prepareNextOneByOneItem,
  resolveDailyQuotaForPktDate,
} from "@/lib/daily-mail-merge";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

async function executeScheduledDailyTick(workspaceFilter?: number) {
  const sql = getNeonSql()!;
  await ensureDailyMailMergeSchema(sql);

  const schedules = workspaceFilter
    ? await sql.query(
        `SELECT * FROM daily_mail_merge_schedules WHERE workspace_id = $1 AND schedule_status = 'ACTIVE'`,
        [workspaceFilter]
      )
    : await sql.query(`SELECT * FROM daily_mail_merge_schedules WHERE schedule_status = 'ACTIVE'`);

  const pkt = getKarachiDateParts();
  const results: any[] = [];

  for (const sched of schedules || []) {
    const wsId = Number(sched.workspace_id);
    const importedToday = await getImportedTodayPktCount(sql, wsId, sched);
    const quota = resolveDailyQuotaForPktDate(sched, pkt.pktDate);
    const remaining = Math.max(0, quota.target_limit - importedToday);

    const readyCheck = await sql.query(
      `SELECT COUNT(*)::int AS cnt FROM daily_mail_merge_items WHERE workspace_id = $1 AND review_status = 'READY_FOR_REVIEW'`,
      [wsId]
    );
    const readyCount = Number(readyCheck?.[0]?.cnt || 0);

    let preparedNow = 0;
    const toStage = Math.max(0, Math.min(remaining - readyCount, 2));
    for (let i = 0; i < toStage; i++) {
      const prep = await prepareNextOneByOneItem(sql, {
        schedule: sched,
        workspaceId: wsId,
        allowAiPolish: true,
      }).catch(() => null);
      if (!prep?.item) break;
      preparedNow++;
    }

    await sql
      .query(`UPDATE daily_mail_merge_schedules SET last_worker_run_at = NOW(), updated_at = NOW() WHERE id = $1`, [
        sched.id,
      ])
      .catch(() => {});

    if (preparedNow > 0) {
      await logDailyAudit(sql, {
        scheduleId: sched.id,
        workspaceId: wsId,
        actorLabel: "daily_scheduler_tick",
        action: "SCHEDULED_TICK_PREPARED",
        detail: `Prepared ${preparedNow} record(s) for Owner review (PKT ${pkt.pktDate} quota ${importedToday}/${quota.target_limit}). Never auto-writes unapproved rows to Google Sheets.`,
      }).catch(() => {});
    }

    results.push({
      workspace_id: wsId,
      pkt_date: pkt.pktDate,
      imported_today: importedToday,
      target_limit: quota.target_limit,
      remaining_today: remaining,
      ready_for_review: readyCount + preparedNow,
      prepared_now: preparedNow,
    });
  }

  return results;
}

function isAuthorizedCron(req: Request): boolean {
  const cronSecret = process.env.CRON_SECRET;
  const authHdr = req.headers.get("authorization") || "";
  if (cronSecret && authHdr === `Bearer ${cronSecret}`) return true;
  if (req.headers.get("x-vercel-cron") === "1" && cronSecret && authHdr === `Bearer ${cronSecret}`) return true;
  return false;
}

export async function GET(req: Request) {
  noStore();
  if (!isNeonConfigured()) {
    return NextResponse.json({ ok: true, processed: [] });
  }

  if (isAuthorizedCron(req)) {
    const processed = await executeScheduledDailyTick();
    return NextResponse.json({ ok: true, mode: "cron", processed });
  }

  const auth = await verifyWorkspaceToolOrOwnerAccess(
    req,
    "daily_mail_merge_manager",
    "daily_mail_merge_manager"
  );
  if (!auth.ok || !auth.ownerUser) {
    return NextResponse.json({ detail: auth.detail || "Forbidden" }, { status: auth.status });
  }
  const processed = await executeScheduledDailyTick(Number(auth.ownerUser.workspace_id || 5));
  return NextResponse.json({ ok: true, mode: "workspace", processed });
}

export async function POST(req: Request) {
  return GET(req);
}
