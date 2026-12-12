import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { verifyStrictMasterOwner } from "@/lib/maps-research-auth";
import { getNeonSql, isNeonConfigured, logAccountAudit } from "@/lib/neon-db";
import { ensureApiHealthMonitorTables, runApiHealthSweep } from "@/lib/api-health-monitor";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 30;

function isAuthorizedCronRequest(req: Request): boolean {
  const secret = (process.env.CRON_SECRET || "").trim();
  if (!secret || secret.length < 8) return false;
  const auth = req.headers.get("authorization") || "";
  return auth === `Bearer ${secret}`;
}

export async function GET(req: Request) {
  noStore();

  // Allow scheduled Vercel Cron runs cleanly when CRON_SECRET matches
  if (isAuthorizedCronRequest(req)) {
    const result = await runApiHealthSweep({ triggeredBy: "CRON", force: false });
    return NextResponse.json({ status: "ok", mode: "cron", ...result });
  }

  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  }

  const sql = isNeonConfigured() ? getNeonSql() : null;
  if (!sql) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  await ensureApiHealthMonitorTables(sql);

  const [cfgRows, logsRows, latestPerProvider] = await Promise.all([
    sql.query("SELECT * FROM api_health_monitor_config WHERE id = 1 LIMIT 1").catch(() => []),
    sql
      .query(
        `SELECT id, provider_key, provider_name, status, http_status, latency_ms, detail, checked_by, checked_at
         FROM api_health_logs
         ORDER BY checked_at DESC, id DESC
         LIMIT 50`
      )
      .catch(() => []),
    sql
      .query(
        `SELECT DISTINCT ON (provider_key)
           provider_key, provider_name, status, http_status, latency_ms, detail, checked_by, checked_at
         FROM api_health_logs
         ORDER BY provider_key, checked_at DESC, id DESC`
      )
      .catch(() => []),
  ]);

  return NextResponse.json({
    config: cfgRows?.[0] || {
      id: 1,
      check_interval_minutes: 60,
      is_enabled: true,
      notify_on_failure: true,
      last_run_at: null,
      next_run_at: null,
      last_summary_json: null,
    },
    logs: logsRows || [],
    latest_by_provider: latestPerProvider || [],
  });
}

export async function POST(req: Request) {
  noStore();

  if (isAuthorizedCronRequest(req)) {
    const result = await runApiHealthSweep({ triggeredBy: "CRON", force: false });
    return NextResponse.json({ status: "ok", mode: "cron", ...result });
  }

  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  }

  const sql = isNeonConfigured() ? getNeonSql() : null;
  if (!sql) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  await ensureApiHealthMonitorTables(sql);
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "run_now").toLowerCase();

  if (action === "update_config") {
    const rawInterval = Number(body.check_interval_minutes || 60);
    const interval = [60, 120, 1440].includes(rawInterval) ? rawInterval : 60;
    const isEnabled = body.is_enabled === undefined ? true : Boolean(body.is_enabled);
    const notifyOnFailure = body.notify_on_failure === undefined ? true : Boolean(body.notify_on_failure);

    const updated = await sql.query(
      `UPDATE api_health_monitor_config
       SET check_interval_minutes = $1::int4,
           is_enabled = $2::boolean,
           notify_on_failure = $3::boolean,
           next_run_at = CASE WHEN $2::boolean THEN COALESCE(last_run_at, NOW()) + ($1::int4 * INTERVAL '1 minute') ELSE NULL END,
           updated_by_user_id = $4::int4,
           updated_at = NOW()
       WHERE id = 1
       RETURNING *`,
      [interval, isEnabled, notifyOnFailure, auth.ownerUser.id]
    );

    await logAccountAudit({
      adminId: auth.ownerUser.id,
      adminEmail: auth.ownerUser.email,
      clientId: auth.ownerUser.id,
      action: "API_HEALTH_MONITOR_CONFIG_UPDATED",
      details: { interval, is_enabled: isEnabled, notify_on_failure: notifyOnFailure },
    }).catch(() => {});

    return NextResponse.json({ status: "saved", config: updated?.[0] });
  }

  if (action === "run_now") {
    const result = await runApiHealthSweep({
      triggeredBy: "MANUAL",
      force: true,
      actorUserId: auth.ownerUser.id,
    });

    await logAccountAudit({
      adminId: auth.ownerUser.id,
      adminEmail: auth.ownerUser.email,
      clientId: auth.ownerUser.id,
      action: "API_HEALTH_MONITOR_RUN_MANUAL",
      details: { checked_count: result.checked_count, failures: result.failures.length },
    }).catch(() => {});

    return NextResponse.json({ status: "completed", ...result });
  }

  return NextResponse.json({ detail: "Unsupported action" }, { status: 400 });
}
