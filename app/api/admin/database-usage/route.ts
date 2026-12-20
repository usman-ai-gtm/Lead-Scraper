import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getCurrentUserFromRequest, isAuthorizedOwner } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import {
  DbProjectSlot,
  fetchDbFootprintReadOnly,
  fetchNeonQuotaSnapshot,
  getCompliancePolicySummary,
  getGovernorState,
  getProjectSlotsSummary,
  getRuntimeTelemetrySnapshot,
  pingProjectSlotReadOnly,
  resetCircuitBreaker,
} from "@/lib/db-usage-governor";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

function requireOwner(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return { ok: false as const, response: NextResponse.json({ detail: "Authentication required." }, { status: 401 }) };
  }
  const roleUpper = String(user.role || "").toUpperCase();
  const typeUpper = String(user.account_type || "").toUpperCase();
  if (!isAuthorizedOwner(user) || (roleUpper !== "SUPER_ADMIN" && typeUpper !== "MASTER_OWNER")) {
    return {
      ok: false as const,
      response: NextResponse.json({ detail: "Forbidden: Master Owner access required." }, { status: 403 }),
    };
  }
  return { ok: true as const, user };
}

export async function GET(req: Request) {
  noStore();
  const auth = requireOwner(req);
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const bypassCache = url.searchParams.get("refresh") === "1";

  const sql = isNeonConfigured() ? getNeonSql() : null;
  const [neonQuota, footprint] = await Promise.all([
    fetchNeonQuotaSnapshot({ bypassCache }),
    fetchDbFootprintReadOnly(sql, { bypassCache }),
  ]);

  const governor = getGovernorState(neonQuota);

  return NextResponse.json(
    {
      governor,
      neon_quota: neonQuota,
      footprint,
      project_slots: getProjectSlotsSummary(),
      runtime_telemetry: getRuntimeTelemetrySnapshot(),
      compliance: getCompliancePolicySummary(),
      generated_at: new Date().toISOString(),
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: Request) {
  noStore();
  const auth = requireOwner(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").trim();

  if (action === "reset_and_probe") {
    const rawSlot = String(body.slot || "PRODUCTION").toUpperCase();
    const slot: DbProjectSlot =
      rawSlot === "DEV_TEST" ? "DEV_TEST" : rawSlot === "RESEARCH_SANDBOX" ? "RESEARCH_SANDBOX" : "PRODUCTION";
    resetCircuitBreaker(slot);
    const probe = await pingProjectSlotReadOnly(slot);
    const neonQuota = await fetchNeonQuotaSnapshot({ bypassCache: true });
    const governor = getGovernorState(neonQuota);
    return NextResponse.json({
      probe,
      governor,
      neon_quota: neonQuota,
      project_slots: getProjectSlotsSummary(),
    });
  }

  if (action === "ping_slot") {
    const rawSlot = String(body.slot || "PRODUCTION").toUpperCase();
    const slot: DbProjectSlot =
      rawSlot === "DEV_TEST" ? "DEV_TEST" : rawSlot === "RESEARCH_SANDBOX" ? "RESEARCH_SANDBOX" : "PRODUCTION";
    const probe = await pingProjectSlotReadOnly(slot);
    return NextResponse.json({ probe, project_slots: getProjectSlotsSummary() });
  }

  return NextResponse.json({ detail: "Unsupported action." }, { status: 400 });
}
