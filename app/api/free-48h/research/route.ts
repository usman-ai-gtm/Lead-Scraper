import { NextResponse } from "next/server";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { consumeFree48hFeatureQuota, getClientFree48hStatus, SPECIAL_PLAN_DISPLAY_NAME } from "@/lib/free-48h";
import { executeMultiProviderSearch } from "@/lib/search-providers";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const userId = Number(user.id || user.sub);
  const status = await getClientFree48hStatus(userId);
  return NextResponse.json({ plan_name: SPECIAL_PLAN_DISPLAY_NAME, status });
}

export async function POST(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const userId = Number(user.id || user.sub);
  const workspaceId = Number(user.workspace_id || 1);
  const status = await getClientFree48hStatus(userId);

  if (!status.isActive || !status.entitlementId || !status.windowNumber) {
    return NextResponse.json(
      { detail: status.isExpired ? "48 Hours Per Day 10 Lead plan has expired." : "48 Hours Per Day 10 Lead plan is not active for your account." },
      { status: 403 }
    );
  }

  if (status.remainingFindInCurrentDay <= 0) {
    return NextResponse.json(
      { detail: `Day ${status.windowNumber} Find Leads allowance reached (${status.windowNumber === 1 ? "5/5" : "10/10"} used).` },
      { status: 429 }
    );
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const keyword = String(body.keyword || "").trim();
  const country = String(body.country || "United States").trim();
  const city = String(body.city || "").trim();
  const requested = Math.min(
    status.remainingFindInCurrentDay,
    Math.max(1, Number(body.quantity) || status.remainingFindInCurrentDay)
  );

  if (!keyword) return NextResponse.json({ detail: "keyword is required" }, { status: 400 });

  const searchRes = await executeMultiProviderSearch([keyword, city, country].filter(Boolean).join(" "), {
    numResults: requested,
    targetCountry: country,
  });

  const sql = getNeonSql()!;
  if (searchRes.results.length === 0) {
    await sql.query(
      `INSERT INTO free_48h_usage_logs (entitlement_id, user_id, workspace_id, window_number, leads_generated, keyword, provider_used, error_message)
       VALUES ($1,$2,$3,$4,0,$5,$6,$7)`,
      [status.entitlementId, userId, workspaceId, status.windowNumber, keyword, searchRes.providerUsed, searchRes.error || "No results"]
    );
    return NextResponse.json(
      { detail: searchRes.error || "No source-backed leads found", leads: [] },
      { status: 502 }
    );
  }

  const leads = searchRes.results.slice(0, requested).map((r) => ({
    business_name: r.title,
    source_url: r.link,
    snippet: r.snippet,
    source_provider: "Public Business Index",
    country,
    city,
  }));

  const reserved = await consumeFree48hFeatureQuota(status.entitlementId, status.windowNumber, "find_leads", leads.length);
  if (!reserved) {
    return NextResponse.json(
      { detail: "Concurrent quota limit reached for this 24-hour window." },
      { status: 429 }
    );
  }

  await sql.query(
    `INSERT INTO free_48h_usage_logs (entitlement_id, user_id, workspace_id, window_number, leads_generated, keyword, provider_used)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [status.entitlementId, userId, workspaceId, status.windowNumber, leads.length, keyword, searchRes.providerUsed]
  );

  const updatedStatus = await getClientFree48hStatus(userId);
  return NextResponse.json({
    plan_name: SPECIAL_PLAN_DISPLAY_NAME,
    leads,
    status: updatedStatus,
  });
}
