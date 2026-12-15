import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, isAuthorizedOwner, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { getNeonSql, isNeonConfigured, getNeonEmailsSentTodayUtc } from "@/lib/neon-db";
import {
  GOOGLE_CLOUD_CONSOLE_LINKS,
  classifyGoogleOAuthError,
} from "@/lib/google-oauth-diagnostics";
import {
  getOwnerPlatformSettings,
  getProductionRedirectUri,
  resolveWorkspaceGmailOAuthCredentials,
} from "@/lib/platform-settings-db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const gate = await requireV3Feature(req, "gmail_connection", { routePath: "/api/integrations/gmail/health" });
  if (!gate.allowed) {
    return NextResponse.json(
      { detail: gate.detail || "Gmail connection & deliverability diagnostics require Professional plan or higher.", code: "ENTITLEMENT_REQUIRED" },
      { status: gate.statusCode || 403 }
    );
  }

  const subCheck = await verifyClientActiveSubscription(user).catch(() => null);
  const workspaceId = Number(gate.access.workspaceId || subCheck?.userRecord?.workspace_id || user.workspace_id) || 1;
  const authoritativeLimit = gate.access.quotas?.daily_emails ?? subCheck?.entitlements?.dailyEmailLimit ?? 0;
  const isOwner = isAuthorizedOwner(user);
  const [platformSettings, resolvedCreds] = await Promise.all([
    getOwnerPlatformSettings(),
    resolveWorkspaceGmailOAuthCredentials(workspaceId),
  ]);
  const clientIdConfigured = Boolean(resolvedCreds.clientId);
  const clientSecretConfigured = Boolean(resolvedCreds.clientSecret);
  const expectedCallbackUri = getProductionRedirectUri();
  const oauthConfigured = clientIdConfigured && clientSecretConfigured;

  let workspaceMailboxes: any[] = [];
  if (isNeonConfigured()) {
    const sql = getNeonSql();
    if (sql) {
      try {
        const rawRows = await sql.query(
          `SELECT id, sender_email, health_status, last_error, is_active, last_refreshed_at, revoked_at,
                  COALESCE(sent_today, 0)::int AS sent_today,
                  COALESCE(daily_limit, 10)::int AS daily_limit
           FROM email_accounts
           WHERE workspace_id = $1 AND is_active = 1
           ORDER BY id DESC`,
          [workspaceId]
        );
        workspaceMailboxes = await Promise.all(
          (rawRows || []).map(async (m: any) => {
            const liveSentToday = await getNeonEmailsSentTodayUtc(workspaceId, m.sender_email).catch(() => Number(m.sent_today || 0));
            return {
              ...m,
              sent_today: liveSentToday,
              daily_limit: authoritativeLimit > 0 ? authoritativeLimit : Number(m.daily_limit || 0),
            };
          })
        );
      } catch {
        workspaceMailboxes = [];
      }
    }
  }

  let diagnostic = null;
  if (!oauthConfigured) {
    diagnostic = classifyGoogleOAuthError("credentials_missing", undefined, "config");
  } else {
    const revokedOrErr = workspaceMailboxes.find(
      (m) => m.revoked_at || String(m.health_status || "").toUpperCase() !== "CONNECTED" || m.last_error
    );
    if (revokedOrErr) {
      diagnostic = classifyGoogleOAuthError(
        revokedOrErr.health_status,
        revokedOrErr.last_error,
        "send"
      );
    }
  }

  return NextResponse.json({
    oauthConfigured,
    clientIdConfigured,
    clientSecretConfigured,
    databaseConfigured: isNeonConfigured(),
    callbackUri: expectedCallbackUri,
    gmailScope: "https://www.googleapis.com/auth/gmail.send",
    isOwner,
    oauthSource: resolvedCreds.source,
    oauthProjectId: resolvedCreds.projectId || platformSettings.oauthProjectId,
    oauthAudienceStatus: platformSettings.oauthAudienceStatus,
    oauthMode: platformSettings.oauthMode,
    consoleLinks: GOOGLE_CLOUD_CONSOLE_LINKS,
    activeMailboxCount: workspaceMailboxes.length,
    accounts: workspaceMailboxes,
    diagnostic,
  });
}
