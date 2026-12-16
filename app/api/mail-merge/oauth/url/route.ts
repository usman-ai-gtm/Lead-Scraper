import { NextResponse } from "next/server";
import { verifyWorkspaceToolOrOwnerAccess } from "@/lib/enrichment-auth";
import { signOAuthState } from "@/lib/serverless-auth";
import { resolveWorkspaceGmailOAuthCredentials } from "@/lib/platform-settings-db";

export const dynamic = "force-dynamic";

function getSheetsRedirectUri(req: Request): string {
  if (process.env.GOOGLE_GMAIL_REDIRECT_URI && process.env.GOOGLE_GMAIL_REDIRECT_URI.trim()) {
    return process.env.GOOGLE_GMAIL_REDIRECT_URI.trim();
  }
  const url = new URL(req.url);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
    return `${url.origin}/api/integrations/gmail/callback`;
  }
  return "https://lead-scraper-mxs5.vercel.app/api/integrations/gmail/callback";
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const rawReturnTo = String(url.searchParams.get("return_to") || "").trim();
  const safeReturnTo =
    rawReturnTo === "/app/admin/daily-mail-merge"
      ? "/app/admin/daily-mail-merge"
      : "/app/admin/mail-merge";

  const auth =
    safeReturnTo === "/app/admin/daily-mail-merge"
      ? await verifyWorkspaceToolOrOwnerAccess(req, "daily_mail_merge_manager", "daily_mail_merge_manager")
      : await verifyWorkspaceToolOrOwnerAccess(req, "google_sheets_mail_merge", "google_sheets_mail_merge");
  if (!auth.ok || !auth.ownerUser) {
    return NextResponse.json({ detail: auth.detail || "Forbidden" }, { status: auth.status });
  }

  const workspaceId = Number(auth.ownerUser.workspace_id || 5);
  const userId = Number(auth.ownerUser.id);
  const creds = await resolveWorkspaceGmailOAuthCredentials(workspaceId);
  if (!creds.clientId || !creds.clientSecret) {
    return NextResponse.json(
      { detail: "Google OAuth client credentials are not configured on the server." },
      { status: 503 }
    );
  }

  const redirectUri = getSheetsRedirectUri(req);
  const statePayload = signOAuthState({
    action: "sheets_mail_merge_connect",
    workspace_id: workspaceId,
    user_id: userId,
    oauth_source: creds.source,
    return_to: safeReturnTo,
  });

  const scopes = [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/userinfo.email",
  ].join(" ");

  const authUrl =
    "https://accounts.google.com/o/oauth2/v2/auth?" +
    `client_id=${encodeURIComponent(creds.clientId)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&response_type=code` +
    `&scope=${encodeURIComponent(scopes)}` +
    `&access_type=offline` +
    `&prompt=consent` +
    `&include_granted_scopes=true` +
    `&state=${encodeURIComponent(statePayload)}`;

  return NextResponse.json({
    auth_url: authUrl,
    redirect_uri: redirectUri,
    scopes: scopes.split(" "),
  });
}
