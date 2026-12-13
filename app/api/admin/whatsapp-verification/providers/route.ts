import { NextResponse } from "next/server";
import { verifyStrictWhatsAppOwner, getWaVerifySql, logWaVerificationEvent } from "@/lib/whatsapp-verify-auth";
import {
  listWaProvidersStatus,
  saveWaProviderCredentials,
  testWaProviderHealth,
  WaProviderKey,
} from "@/lib/whatsapp-verify-providers";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await verifyStrictWhatsAppOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const providers = await listWaProvidersStatus();
  return NextResponse.json({ providers });
}

export async function POST(req: Request) {
  const auth = await verifyStrictWhatsAppOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON body" }, { status: 400 });
  }

  const sql = getWaVerifySql()!;
  const action = String(body.action || "").trim();
  const providerKey = String(body.provider_key || "").trim() as WaProviderKey;

  if (action === "save_credentials") {
    try {
      const fields = typeof body.fields === "object" && body.fields ? body.fields : {};
      const testRes = await saveWaProviderCredentials(providerKey, fields, body.is_enabled !== false);
      await logWaVerificationEvent(sql, {
        ownerUserId: auth.ownerUser.id,
        eventType: "PROVIDER_CONFIG_SAVED",
        status: testRes.ok ? "SUCCESS" : "WARN",
        provider: providerKey,
        message: `Updated ${providerKey} credentials (${testRes.health_status}): ${testRes.message}`,
      });
      const providers = await listWaProvidersStatus();
      return NextResponse.json({ status: "saved", test_result: testRes, providers });
    } catch (err: any) {
      return NextResponse.json({ detail: err?.message || "Failed to save provider credentials" }, { status: 400 });
    }
  }

  if (action === "test_connection") {
    const testRes = await testWaProviderHealth(providerKey);
    await logWaVerificationEvent(sql, {
      ownerUserId: auth.ownerUser.id,
      eventType: "PROVIDER_HEALTH_TEST",
      status: testRes.ok ? "SUCCESS" : "ERROR",
      provider: providerKey,
      message: testRes.message,
    });
    const providers = await listWaProvidersStatus();
    return NextResponse.json({ test_result: testRes, providers });
  }

  if (action === "toggle_enabled") {
    if (providerKey === "e164_numbering_intel") {
      return NextResponse.json({ detail: "Built-in E.164 engine cannot be disabled." }, { status: 400 });
    }
    await sql.query(
      `UPDATE owner_provider_credentials
       SET is_enabled = $1, updated_at = NOW()
       WHERE provider_key = $2`,
      [Boolean(body.is_enabled), `wa_${providerKey}`]
    );
    const providers = await listWaProvidersStatus();
    return NextResponse.json({ providers });
  }

  return NextResponse.json({ detail: `Unsupported provider action: ${action}` }, { status: 400 });
}
