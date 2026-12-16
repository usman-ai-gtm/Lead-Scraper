import { NextResponse } from "next/server";
import { verifyOAuthState } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured, logAccountAudit } from "@/lib/neon-db";
import { resolveWorkspaceGmailOAuthCredentials } from "@/lib/platform-settings-db";
import { encryptToken } from "@/lib/token-crypto";
import { ensureMailMergeSchema, loadOrCreateMailMergeConfig } from "@/lib/google-sheets-mail-merge";

export const dynamic = "force-dynamic";

function getSheetsRedirectUri(req: Request): string {
  const url = new URL(req.url);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
    return `${url.origin}/api/mail-merge/oauth/callback`;
  }
  return "https://lead-scraper-mxs5.vercel.app/api/mail-merge/oauth/callback";
}

function getAppBase(req: Request): string {
  const url = new URL(req.url);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
    return url.origin;
  }
  return "https://lead-scraper-mxs5.vercel.app";
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  const state = url.searchParams.get("state");
  const appBase = getAppBase(req);
  const verified = state ? verifyOAuthState(state, 60 * 60 * 1000) : null;
  const safeReturnTo =
    verified?.return_to === "/app/admin/daily-mail-merge"
      ? "/app/admin/daily-mail-merge"
      : "/app/admin/mail-merge";

  if (error || !code) {
    return NextResponse.redirect(
      `${appBase}${safeReturnTo}?status=error&message=${encodeURIComponent(error || "Google authorization cancelled")}`
    );
  }

  if (!verified || verified.action !== "sheets_mail_merge_connect") {
    return NextResponse.redirect(
      `${appBase}${safeReturnTo}?status=error&message=${encodeURIComponent("Invalid or expired OAuth security state")}`
    );
  }

  const workspaceId = Number(verified.workspace_id || 5);
  const userId = Number(verified.user_id || 2);
  const creds = await resolveWorkspaceGmailOAuthCredentials(
    workspaceId,
    verified.oauth_source === "customer" ? "customer" : "shared"
  );

  if (!creds.clientId || !creds.clientSecret) {
    return NextResponse.redirect(
      `${appBase}${safeReturnTo}?status=error&message=${encodeURIComponent("Server OAuth client missing")}`
    );
  }

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      redirect_uri: getSheetsRedirectUri(req),
      grant_type: "authorization_code",
    }),
  });
  const tokens = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokens.access_token) {
    return NextResponse.redirect(
      `${appBase}${safeReturnTo}?status=error&message=${encodeURIComponent(tokens.error_description || tokens.error || "Token exchange failed")}`
    );
  }

  let googleEmail = "";
  try {
    const uRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    if (uRes.ok) {
      const u = await uRes.json();
      googleEmail = String(u.email || "");
    }
  } catch {}

  if (!isNeonConfigured()) {
    return NextResponse.redirect(`${appBase}${safeReturnTo}?status=error&message=DB+unavailable`);
  }

  const sql = getNeonSql()!;
  await ensureMailMergeSchema(sql);
  const cfgRow = await loadOrCreateMailMergeConfig(sql, workspaceId, userId);

  const encAccess = encryptToken(String(tokens.access_token));
  const encRefresh = tokens.refresh_token ? encryptToken(String(tokens.refresh_token)) : null;
  const expiresSec = Number(tokens.expires_in || 3500);

  await sql.query(
    `UPDATE google_sheets_mail_merge_configs
     SET connected_google_email = COALESCE(NULLIF($2, ''), connected_google_email),
         oauth_access_token_encrypted = $3,
         oauth_refresh_token_encrypted = COALESCE($4, oauth_refresh_token_encrypted),
         oauth_token_expires_at = NOW() + ($5::int4 * INTERVAL '1 second'),
         oauth_scopes = $6,
         last_error = NULL,
         updated_at = NOW()
     WHERE id = $1`,
    [
      cfgRow.id,
      googleEmail,
      encAccess,
      encRefresh,
      Math.max(60, Math.floor(expiresSec)),
      String(tokens.scope || "spreadsheets userinfo.email"),
    ]
  );

  await logAccountAudit({
    adminId: userId,
    adminEmail: googleEmail || "sheets_oauth",
    clientId: userId,
    workspaceId,
    action: "MAIL_MERGE_GOOGLE_SHEETS_CONNECTED",
    details: { email: googleEmail, has_refresh: Boolean(encRefresh) },
  }).catch(() => {});

  return NextResponse.redirect(
    `${appBase}${safeReturnTo}?status=connected&email=${encodeURIComponent(googleEmail)}`
  );
}
