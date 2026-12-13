import { NextResponse } from "next/server";
import { verifyStrictWhatsAppOwner, getWaVerifySql, logWaVerificationEvent } from "@/lib/whatsapp-verify-auth";
import { executeWhatsAppSingleVerification, WaProviderKey } from "@/lib/whatsapp-verify-providers";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const auth = await verifyStrictWhatsAppOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON body" }, { status: 400 });
  }

  const rawPhone = String(body.phone_number || "").trim();
  const explicitCountry = body.country ? String(body.country).trim() : null;
  const providerKey = (String(body.provider_key || "e164_numbering_intel").trim() ||
    "e164_numbering_intel") as WaProviderKey;
  const website = body.website ? String(body.website).trim() : null;
  const checkWebsiteSignal = Boolean(body.check_website_signal);
  const confirmPaidLookup = Boolean(body.confirm_paid_lookup);

  if (!rawPhone) {
    return NextResponse.json({ detail: "Enter a phone number to test." }, { status: 400 });
  }

  // Safeguard: require explicit Owner confirmation before triggering paid per-request lookup APIs
  if (providerKey === "twilio_lookup" && !confirmPaidLookup) {
    return NextResponse.json(
      {
        detail:
          "Twilio Lookup v2 Line Type Intelligence uses paid Twilio credits (~$0.008/lookup). Confirm paid credit usage before running single-number test.",
        requires_paid_confirmation: true,
      },
      { status: 400 }
    );
  }

  const result = await executeWhatsAppSingleVerification({
    rawPhone,
    explicitCountry,
    providerKey,
    website,
    checkWebsiteSignal,
  });

  const sql = getWaVerifySql()!;
  await sql
    .query(
      `INSERT INTO wa_single_number_tests (
         owner_user_id, original_phone, selected_country, normalized_phone, wa_me_link,
         whatsapp_status, verification_provider, verification_method, confidence_classification,
         error_details, evidence_json, business_profile_json
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb)`,
      [
        auth.ownerUser.id,
        rawPhone.slice(0, 100),
        explicitCountry,
        result.normalized.normalizedE164,
        result.normalized.waMeLink,
        result.whatsapp_status,
        result.verification_provider,
        result.verification_method,
        result.confidence_classification,
        result.error_details,
        JSON.stringify(result.evidence_json || {}),
        JSON.stringify(result.business_profile || {}),
      ]
    )
    .catch(() => {});

  await logWaVerificationEvent(sql, {
    ownerUserId: auth.ownerUser.id,
    eventType: "OWNER_SINGLE_TEST",
    status: result.whatsapp_status === "VERIFICATION_FAILED" ? "ERROR" : "INFO",
    provider: providerKey,
    message: `Tested ${result.normalized.normalizedE164 || rawPhone} -> ${result.whatsapp_status} (${result.verification_method}).`,
  });

  return NextResponse.json({ result });
}
