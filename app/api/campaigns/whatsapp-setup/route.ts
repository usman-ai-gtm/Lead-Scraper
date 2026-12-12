import { NextResponse } from "next/server";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { encryptProviderSecret, maskApiKey } from "@/lib/provider-credentials";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = getCurrentUserFromRequest(req);
    if (!user) {
      return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
    }
    const gate = await requireV3Feature(req, "whatsapp_outreach", { routePath: "/api/campaigns/whatsapp-setup" });
    if (!gate.allowed) {
      return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode || 403 });
    }

    const body = await req.json().catch(() => ({}));
    const token = String(body.permanent_token || "").trim();
    const phoneId = String(body.phone_number_id || "").trim();
    const wabaId = String(body.waba_id || "").trim();

    if (!token || !phoneId || !wabaId || token.length < 20 || token.startsWith("your_")) {
      return NextResponse.json(
        {
          status: "error",
          detail: "Meta Cloud API credentials required: valid Permanent Access Token, WABA ID, and Phone Number ID must be provided from Meta Business Suite.",
        },
        { status: 400 }
      );
    }

    if (!isNeonConfigured()) {
      return NextResponse.json({ status: "error", detail: "Database unavailable to persist WhatsApp configuration." }, { status: 503 });
    }

    const wsId = gate.access.workspaceId;
    const sql = getNeonSql()!;

    // Optional live Graph API verification if internet permits; store verification status honestly
    let graphVerified = false;
    let verificationDetail = "Saved encrypted credentials. Graph API live verification pending or unreachable.";
    try {
      const checkRes = await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(phoneId)}?fields=verified_name,display_phone_number`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      });
      if (checkRes.ok) {
        graphVerified = true;
        verificationDetail = "Meta Graph API verified phone_number_id successfully.";
      } else {
        const errJson = await checkRes.json().catch(() => ({}));
        verificationDetail = `Saved encrypted credentials; Meta Graph verification returned HTTP ${checkRes.status}: ${errJson?.error?.message || "unverified"}`;
      }
    } catch {
      verificationDetail = "Saved encrypted credentials; Meta Graph endpoint unreachable during check.";
    }

    const encrypted = encryptProviderSecret(token);
    const masked = maskApiKey(token);

    await sql.query(
      `INSERT INTO integration_connections (
         workspace_id, user_id, connector_key, display_name, category, auth_type,
         config_json, credentials_encrypted, masked_preview, status, last_tested_at, last_error, is_enabled
       ) VALUES ($1, $2, 'whatsapp_cloud', 'WhatsApp Meta Cloud API', 'OUTREACH', 'TOKEN', $3::jsonb, $4, $5, $6, NOW(), $7, TRUE)
       ON CONFLICT (workspace_id, connector_key) DO UPDATE SET
         config_json = EXCLUDED.config_json,
         credentials_encrypted = EXCLUDED.credentials_encrypted,
         masked_preview = EXCLUDED.masked_preview,
         status = EXCLUDED.status,
         last_tested_at = NOW(),
         last_error = EXCLUDED.last_error,
         updated_at = NOW()`,
      [
        wsId,
        gate.access.userId,
        JSON.stringify({ waba_id: wabaId, phone_number_id: phoneId, graph_verified: graphVerified }),
        encrypted,
        masked,
        graphVerified ? "CONNECTED" : "CONFIGURED_UNVERIFIED",
        graphVerified ? null : verificationDetail,
      ]
    );

    return NextResponse.json({
      status: "success",
      message: verificationDetail,
      graph_verified: graphVerified,
      waba_id: wabaId,
      phone_number_id: phoneId,
      masked_token: masked,
    });
  } catch (err: any) {
    return NextResponse.json({ status: "error", detail: err?.message || "Setup failed" }, { status: 500 });
  }
}
