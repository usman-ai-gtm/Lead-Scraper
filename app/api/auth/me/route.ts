import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { verifyJwtToken, isAuthorizedOwner } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured, computeAuthoritativeUserStatus, getWorkspaceLeadQuotaState } from "@/lib/neon-db";
import { resolveUserEntitlements, TRIAL_48H_FEATURES } from "@/lib/entitlements";
import { getClientFree48hStatus } from "@/lib/free-48h";
import { DbQuotaExceededError, isQuotaExceededError } from "@/lib/db-usage-governor";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(request: Request) {
  noStore();
  const authHeader = request.headers.get("Authorization") || request.headers.get("authorization");
  let token = authHeader?.replace(/^Bearer\s+/i, "")?.trim() || "";
  if (token === "null" || token === "undefined") {
    token = "";
  }

  // Support cookie fallback if Authorization header not sent or invalid placeholder
  if (!token) {
    const cookieHeader = request.headers.get("cookie") || "";
    const match = cookieHeader.match(/usman_gtm_token=([^;]+)/);
    if (match) {
      const candidate = decodeURIComponent(match[1].trim());
      if (candidate && candidate !== "null" && candidate !== "undefined") {
        token = candidate;
      }
    }
  }

  if (token) {
    const payload = verifyJwtToken(token);
    if (payload) {
      const userId = Number(payload.sub) || 0;
      const wsId = Number(payload.workspace_id) || 1;

      if (isNeonConfigured() && userId > 0) {
        try {
          const sql = getNeonSql();
          if (sql) {
            const users = await sql`
              SELECT id, username, email, full_name, role, account_type, workspace_id, status, plan,
                     plan_type, plan_label, custom_duration_value, custom_duration_unit,
                     custom_price_usd, suggested_price_usd, max_leads_quota, daily_email_limit, google_maps_enabled,
                     features_json, subscription_start, subscription_expires_at, subscription_status,
                     must_change_password, COALESCE(session_version, 1) AS session_version
              FROM users
              WHERE id = ${userId}
              LIMIT 1
            `;
            if (!users || users.length === 0) {
              return NextResponse.json(
                { detail: "User account not found. Please sign in again." },
                { status: 401, headers: { "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate" } }
              );
            }
            {
              const u = users[0];
              const ent = resolveUserEntitlements(u);
              const isOwner = ent.isOwner;
              const tokenSv = payload.sv != null ? Number(payload.sv) : 1;
              const dbSv = Number(u.session_version || 1);
              if (!isOwner && tokenSv !== dbSv) {
                return NextResponse.json(
                  { detail: "Session invalidated. Please sign in again." },
                  { status: 401, headers: { "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate" } }
                );
              }
              const authoritative = computeAuthoritativeUserStatus(u);
              const trial48h =
                !isOwner &&
                (ent.planType === "FREE_PREVIEW" ||
                  String(u.account_type || "").toUpperCase() === "FREE_PREVIEW")
                  ? await getClientFree48hStatus(Number(u.id)).catch(() => null)
                  : null;

              const isTrialActive = Boolean(trial48h?.isActive);
              const isTrialExpired = Boolean(trial48h?.isExpired);
              const effectiveEnt = isTrialActive
                ? resolveUserEntitlements({
                    ...u,
                    status: "ACTIVE",
                    plan: "FREE_PREVIEW",
                    plan_type: "FREE_PREVIEW",
                    subscription_expires_at: trial48h!.expiresAt,
                  })
                : isTrialExpired
                ? resolveUserEntitlements({ ...u, status: "EXPIRED" })
                : ent;

              const quotaState = isOwner
                ? { maxLeadsQuota: null, leadsUsedInPeriod: 0, remainingLeadsQuota: null }
                : await getWorkspaceLeadQuotaState(Number(u.workspace_id) || 1, u);

              const effectiveRole = isOwner ? "SUPER_ADMIN" : (u.role || "CLIENT");
              const effectiveAccountType = isOwner ? "MASTER_OWNER" : (u.account_type || "CLIENT");
              const effectiveStatusStr = isOwner
                ? "ACTIVE"
                : isTrialActive
                ? "ACTIVE"
                : isTrialExpired
                ? "EXPIRED"
                : authoritative.status;

              const { resolveAuthoritativeV3Access } = await import("@/lib/v3-entitlements");
              const v3Access = await resolveAuthoritativeV3Access({ ...u, _skipSessionVersionCheck: true }).catch(() => null);
              const isV3Paid = Boolean(
                !isOwner &&
                  v3Access &&
                  ["STARTER", "PROFESSIONAL", "BUSINESS", "AGENCY"].includes(v3Access.planKey)
              );

              const v3MergedFeatures = v3Access?.features
                ? {
                    ...effectiveEnt.features,
                    ...v3Access.features,
                  }
                : isOwner
                ? effectiveEnt.features
                : isTrialActive
                ? { ...TRIAL_48H_FEATURES }
                : effectiveEnt.features;

              const effectiveStatusFinal = isOwner
                ? "ACTIVE"
                : isV3Paid
                ? v3Access!.status
                : effectiveStatusStr;

              const response = NextResponse.json({
                id: u.id,
                username: u.username,
                email: u.email,
                full_name: u.full_name,
                company: isOwner ? "USMAN AI GTM Command Center" : `${u.full_name}'s Enterprise`,
                role: effectiveRole,
                account_type: effectiveAccountType,
                workspace_id: u.workspace_id,
                status: effectiveStatusFinal,
                plan: isOwner ? "OWNER_LIFETIME" : isV3Paid ? v3Access!.planKey : effectiveEnt.planType,
                plan_type: isOwner ? "OWNER_LIFETIME" : isV3Paid ? v3Access!.planKey : effectiveEnt.planType,
                plan_label: isV3Paid ? v3Access!.planName : v3Access?.isLegacy ? v3Access.planName : effectiveEnt.planLabel,
                is_legacy: Boolean(v3Access?.isLegacy),
                legacy_plan_code: v3Access?.legacyPlanCode || null,
                billing_currency: v3Access?.billingCurrency || "USD",
                quotas: v3Access?.quotas || null,
                overrides_applied: v3Access?.overridesApplied || [],
                release_flags: v3Access?.releaseFlags || { google_maps_research_studio_enabled: false },
                google_maps_enabled: isOwner
                  ? true
                  : isTrialActive
                  ? true
                  : isV3Paid
                  ? Boolean(v3Access!.features.google_maps)
                  : effectiveEnt.googleMapsEnabled,
                daily_email_limit: isV3Paid
                  ? v3Access!.quotas?.daily_emails?.limit ?? 50
                  : effectiveEnt.dailyEmailLimit,
                features: v3MergedFeatures,
                custom_duration_value: effectiveEnt.customDurationValue,
                custom_duration_unit: effectiveEnt.customDurationUnit,
                custom_price_usd: effectiveEnt.customPriceUsd,
                suggested_price_usd: effectiveEnt.suggestedPriceUsd,
                max_leads_quota: trial48h?.hasEntitlement
                  ? 30
                  : isV3Paid
                  ? (v3Access!.quotas?.monthly_leads?.limit < 0 ? null : v3Access!.quotas?.monthly_leads?.limit)
                  : quotaState.maxLeadsQuota,
                leads_used_in_period: trial48h?.hasEntitlement
                  ? trial48h.totalUsed
                  : isV3Paid
                  ? v3Access!.quotas?.monthly_leads?.used ?? quotaState.leadsUsedInPeriod
                  : quotaState.leadsUsedInPeriod,
                remaining_leads_quota: trial48h?.hasEntitlement
                  ? trial48h.totalRemaining
                  : isV3Paid
                  ? v3Access!.quotas?.monthly_leads?.remaining ?? quotaState.remainingLeadsQuota
                  : quotaState.remainingLeadsQuota,
                trial_48h: trial48h,
                is_active: isOwner ? true : effectiveStatusFinal === "ACTIVE",
                is_locked: isOwner ? false : effectiveStatusFinal !== "ACTIVE",
                isLocked: isOwner ? false : effectiveStatusFinal !== "ACTIVE",
                is_expired: isOwner ? false : (isV3Paid ? v3Access!.isExpired : isTrialExpired || authoritative.isExpired),
                must_change_password: isOwner ? false : Boolean(u.must_change_password),
                session_version: dbSv,
                subscription_start: u.subscription_start,
                subscription_expires_at: isV3Paid ? v3Access!.expiresAt : trial48h?.expiresAt || effectiveEnt.subscriptionExpiresAt,
                remaining_days: isOwner
                  ? "Permanent (Master Owner)"
                  : isTrialActive
                  ? `48h Trial (Day ${trial48h?.windowNumber})`
                  : isTrialExpired
                  ? 0
                  : v3Access?.expiresAt
                  ? Math.max(0, Math.ceil((new Date(v3Access.expiresAt).getTime() - Date.now()) / 86400_000))
                  : authoritative.daysRemaining,
                remaining_detailed: isOwner
                  ? "Permanent Access — No Expiry"
                  : isTrialActive
                  ? `48-Hour Trial Active (Day ${trial48h?.windowNumber} · ${trial48h?.totalRemaining}/30 leads remaining)`
                  : isTrialExpired
                  ? "48-Hour Trial Expired — Upgrade Required"
                  : isV3Paid
                  ? `${v3Access!.planName} (${v3Access!.status})`
                  : authoritative.remainingDetailed,
              });

              response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
              return response;
            }
          }
        } catch (err) {
          console.error("[Auth Me] Neon authoritative lookup failed:", err);
          const isQuota = err instanceof DbQuotaExceededError || isQuotaExceededError(err);
          const retryAfter = err instanceof DbQuotaExceededError ? err.retryAfterSeconds : 120;
          return NextResponse.json(
            {
              detail: isQuota
                ? "Database quota exceeded. Account check paused temporarily — please try again after quota reset or upgrade."
                : "Authoritative account check temporarily unavailable. Please retry.",
              ...(isQuota ? { code: "DB_QUOTA_EXCEEDED", retry_after_seconds: retryAfter } : {}),
            },
            {
              status: 503,
              headers: {
                "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
                ...(isQuota ? { "Retry-After": String(retryAfter) } : {}),
              },
            }
          );
        }
      }

      const fallbackEnt = resolveUserEntitlements(payload);
      const response = NextResponse.json({
        id: userId,
        email: payload.email,
        full_name: payload.full_name || payload.email?.split("@")[0],
        company: `${payload.full_name || "Enterprise"} Workspace`,
        role: payload.role || "CLIENT",
        account_type: payload.account_type || "CLIENT",
        workspace_id: wsId,
        status: payload.status || "LOCKED",
        plan: fallbackEnt.planType,
        plan_type: fallbackEnt.planType,
        plan_label: fallbackEnt.planLabel,
        google_maps_enabled: fallbackEnt.googleMapsEnabled,
        daily_email_limit: fallbackEnt.dailyEmailLimit,
        features: fallbackEnt.features,
        is_active: !fallbackEnt.isLocked,
        isLocked: fallbackEnt.isLocked,
      });
      response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      return response;
    }
  }

  return NextResponse.json(
    { detail: "Authentication required" },
    { status: 401, headers: { "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate" } }
  );
}

export async function PATCH() {
  return NextResponse.json(
    { detail: "Customer usernames and account identities are permanent and cannot be modified." },
    { status: 403 }
  );
}

export async function PUT() {
  return NextResponse.json(
    { detail: "Customer usernames and account identities are permanent and cannot be modified." },
    { status: 403 }
  );
}
