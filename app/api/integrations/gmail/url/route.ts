import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription, signOAuthState, isAuthorizedOwner } from "@/lib/serverless-auth";
import { resolveWorkspaceGmailOAuthCredentials } from "@/lib/platform-settings-db";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

function getExactRedirectUri(request: Request): string {
  if (process.env.GOOGLE_GMAIL_REDIRECT_URI) {
    return process.env.GOOGLE_GMAIL_REDIRECT_URI;
  }
  const url = new URL(request.url);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
    return `${url.origin}/api/integrations/gmail/callback`;
  }
  return "https://lead-scraper-mxs5.vercel.app/api/integrations/gmail/callback";
}

export async function GET(request: Request) {
  const currentUser = getCurrentUserFromRequest(request);
  const subCheck = await verifyClientActiveSubscription(currentUser, "cold_email");
  if (!subCheck.allowed) {
    return NextResponse.json(
      { error: subCheck.message || "Active subscription required to connect Gmail.", status: "error" },
      { status: subCheck.statusCode || 403 }
    );
  }
  const workspaceId = Number(subCheck.userRecord?.workspace_id || currentUser.workspace_id) || 1;
  const userId = Number(subCheck.userRecord?.id || currentUser.id) || 1;

  const reqUrl = new URL(request.url);
  const allowReplace = reqUrl.searchParams.get("replace") === "1";

  // Enforce max 1 connected Gmail account on normal customer workspaces unless replacing explicitly
  if (!isAuthorizedOwner(subCheck.userRecord || currentUser) && !allowReplace && isNeonConfigured()) {
    const sql = getNeonSql();
    if (sql) {
      const activeRows = await sql
        .query(
          "SELECT COUNT(*)::int AS cnt, MIN(sender_email) AS email FROM email_accounts WHERE workspace_id = $1 AND is_active = 1 AND health_status = 'CONNECTED'",
          [workspaceId]
        )
        .catch(() => [{ cnt: 0 }]);
      if (Number(activeRows?.[0]?.cnt || 0) >= 1) {
        return NextResponse.json(
          {
            error: `Client workspaces support 1 connected Gmail account (${(activeRows[0] as any).email || "already connected"}). Disconnect it first before connecting a different Gmail address.`,
            single_gmail_limit: true,
          },
          { status: 409 }
        );
      }
    }
  }

  const preferParam = reqUrl.searchParams.get("oauth_source");
  const forceSource = preferParam === "shared" ? "shared" : preferParam === "customer" ? "customer" : undefined;
  const creds = await resolveWorkspaceGmailOAuthCredentials(workspaceId, forceSource);
  const clientId = creds.clientId;
  const clientSecret = creds.clientSecret;
  const isConfigured = Boolean(clientId.length > 0 && clientSecret.length > 0);

  const redirectUri = getExactRedirectUri(request);

  // HMAC-SHA256 signed state parameter preventing workspace_id / CSRF tampering
  const statePayload = signOAuthState({
    action: "gmail_connect",
    workspace_id: workspaceId,
    user_id: userId,
    oauth_source: creds.source,
  });

  // Least-privileged scopes strictly required for user-initiated Gmail sending + sender email identity
  const scopes = [
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/userinfo.email",
  ].join(" ");

  const authUrl = isConfigured
    ? `https://accounts.google.com/o/oauth2/v2/auth?` +
      `client_id=${encodeURIComponent(clientId)}&` +
      `redirect_uri=${encodeURIComponent(redirectUri)}&` +
      `response_type=code&` +
      `scope=${encodeURIComponent(scopes)}&` +
      `access_type=offline&` +
      `prompt=consent&` +
      `include_granted_scopes=true&` +
      `state=${encodeURIComponent(statePayload)}`
    : "";

  return NextResponse.json({
    configured: isConfigured,
    error_code: isConfigured ? null : "credentials_missing",
    error: isConfigured
      ? undefined
      : "OAuth credentials are missing on server (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).",
    redirect_uri: redirectUri,
    auth_url: authUrl,
    scopes: ["https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/userinfo.email"],
    note: "Official Google OAuth 2.0 authorization for direct personal Gmail outreach."
  });
}
