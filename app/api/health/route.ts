import { NextResponse } from "next/server";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { DbQuotaExceededError, isBreakerOpen, isQuotaExceededError } from "@/lib/db-usage-governor";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET() {
  const started = Date.now();
  const timestamp = new Date().toISOString();

  if (!isNeonConfigured()) {
    return NextResponse.json(
      {
        status: "degraded",
        service: "usman-ai-gtm",
        database: "unconfigured",
        timestamp,
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const breaker = isBreakerOpen("PRODUCTION");
  if (breaker.open) {
    return NextResponse.json(
      {
        status: "degraded",
        service: "usman-ai-gtm",
        database: "quota_exceeded",
        code: "DB_QUOTA_EXCEEDED",
        retry_after_seconds: breaker.retryAfterSeconds,
        timestamp,
      },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(breaker.retryAfterSeconds),
        },
      }
    );
  }

  const sql = getNeonSql();
  if (!sql) {
    return NextResponse.json(
      {
        status: "degraded",
        service: "usman-ai-gtm",
        database: "unavailable",
        timestamp,
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    await sql.query("SELECT 1 AS ok");
    return NextResponse.json(
      {
        status: "ok",
        service: "usman-ai-gtm",
        database: "connected",
        latency_ms: Date.now() - started,
        timestamp,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const isQuota = err instanceof DbQuotaExceededError || isQuotaExceededError(err);
    const retryAfter = err instanceof DbQuotaExceededError ? err.retryAfterSeconds : 120;
    return NextResponse.json(
      {
        status: "degraded",
        service: "usman-ai-gtm",
        database: isQuota ? "quota_exceeded" : "error",
        ...(isQuota ? { code: "DB_QUOTA_EXCEEDED", retry_after_seconds: retryAfter } : {}),
        latency_ms: Date.now() - started,
        timestamp,
      },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
          ...(isQuota ? { "Retry-After": String(retryAfter) } : {}),
        },
      }
    );
  }
}
