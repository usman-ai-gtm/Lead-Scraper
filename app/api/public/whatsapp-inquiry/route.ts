import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { consumeRateLimit, getClientIp, rateLimitExceededResponse } from "@/lib/rate-limit";
import { callUnifiedAiRouter } from "@/lib/ai-router";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  // Official Meta WhatsApp Cloud API Webhook verification support when configured
  const url = new URL(req.url);
  const hubMode = url.searchParams.get("hub.mode");
  const hubChallenge = url.searchParams.get("hub.challenge");
  const hubToken = url.searchParams.get("hub.verify_token");
  if (hubMode === "subscribe" && hubChallenge) {
    const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "";
    if (expected && hubToken === expected) {
      return new Response(hubChallenge, { status: 200 });
    }
    return NextResponse.json({ detail: "Invalid verify token" }, { status: 403 });
  }

  if (!isNeonConfigured()) {
    return NextResponse.json({
      brand_name: "USMAN AI GTM",
      tagline: "Verified B2B Lead Intelligence, Enrichment & Outreach Automation",
      whatsapp_number: null,
      whatsapp_configured: false,
      services: [],
    });
  }

  const sql = getNeonSql()!;
  const rows = await sql
    .query("SELECT * FROM public_inbound_settings ORDER BY workspace_id ASC LIMIT 1")
    .catch(() => []);
  const s = rows?.[0] || {};
  const digits = String(s.whatsapp_number || "").replace(/[^\d]/g, "");

  return NextResponse.json({
    brand_name: s.brand_name || "USMAN AI GTM",
    tagline: s.tagline || "Verified B2B Lead Intelligence, Enrichment & Outreach Automation",
    whatsapp_number: s.whatsapp_number || null,
    whatsapp_digits: digits || null,
    whatsapp_configured: digits.length >= 7,
    whatsapp_assistant_mode: s.whatsapp_assistant_mode || "CLICK_TO_CHAT",
    services: Array.isArray(s.services_json) ? s.services_json : [],
  });
}

export async function POST(req: Request) {
  noStore();
  const rl = await consumeRateLimit({
    bucket: "public_whatsapp_inquiry",
    identifier: getClientIp(req),
    limit: 10,
    windowSeconds: 900,
  });
  if (!rl.allowed) {
    return rateLimitExceededResponse(rl.retryAfterSeconds);
  }

  const body = await req.json().catch(() => ({}));
  // Check official Meta webhook incoming message shape or direct public page consent form
  if (String(body.company_fax || "").trim() !== "") {
    return NextResponse.json({ detail: "Submission rejected." }, { status: 400 });
  }

  const name = String(body.name || "").trim();
  const phoneOrWhatsapp = String(body.whatsapp_number || body.phone || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const serviceInterest = String(body.service_interest || "B2B Lead Intelligence & GTM Automation").trim();
  const message = String(body.message || "").trim();
  const website = String(body.website || "").trim();
  const consentGiven = body.consent_given === true;

  if (!name || (!phoneOrWhatsapp && !email) || !message) {
    return NextResponse.json(
      { detail: "Name, contact detail (WhatsApp/Phone or Email), and inquiry message are required." },
      { status: 400 }
    );
  }
  if (!consentGiven) {
    return NextResponse.json(
      { detail: "Please confirm you wish to receive a response regarding your inquiry." },
      { status: 400 }
    );
  }

  let qualification = {
    intent: "Service Inquiry",
    recommended_next_step: "Schedule a 15-minute discovery chat via official WhatsApp or email.",
    assistant_preview: `Thanks ${name}! We received your inquiry about "${serviceInterest}". Our team can review your goals for ${website || "your business"} directly over official WhatsApp or email.`,
  };

  try {
    const aiRes = await callUnifiedAiRouter(
      `Qualify this consensual inbound business inquiry politely in 2 sentences and suggest the clearest next step.\nName: ${name}\nService Interest: ${serviceInterest}\nWebsite: ${website || "Not specified"}\nMessage: ${message}\nReturn JSON only: {"intent":string,"recommended_next_step":string,"assistant_preview":string}`,
      { systemPrompt: "Official inbound sales qualifier. Polite, factual, zero invented pricing or guarantees. JSON only." }
    );
    if (aiRes.ok && aiRes.text) {
      const parsed = JSON.parse(aiRes.text.replace(/```json|```/gi, "").trim());
      if (parsed.assistant_preview) {
        qualification = {
          intent: String(parsed.intent || qualification.intent),
          recommended_next_step: String(parsed.recommended_next_step || qualification.recommended_next_step),
          assistant_preview: String(parsed.assistant_preview),
        };
      }
    }
  } catch {}

  let leadId: number | null = null;
  let ownerWaDigits = "";

  if (isNeonConfigured()) {
    const sql = getNeonSql()!;
    const setRows = await sql
      .query("SELECT workspace_id, whatsapp_number FROM public_inbound_settings ORDER BY workspace_id ASC LIMIT 1")
      .catch(() => [{ workspace_id: 5, whatsapp_number: null }]);
    const ownerWsId = Number(setRows?.[0]?.workspace_id || 5);
    ownerWaDigits = String(setRows?.[0]?.whatsapp_number || "").replace(/[^\d]/g, "");

    const insLead = await sql
      .query(
        `INSERT INTO leads (
           workspace_id, business_name, email, phone, website, normalized_email,
           category, industry, source, crm_stage, positive_signals, recommended_action, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,'Inbound WhatsApp Inquiry','Public WhatsApp Inbound','NEW',$8,$9,NOW()::text,NOW()::text
         ) RETURNING id`,
        [
          ownerWsId,
          `${name}${website ? ` (${website})` : ""}`,
          email || null,
          phoneOrWhatsapp || null,
          website || null,
          email || null,
          serviceInterest,
          `Inbound WhatsApp Inquiry (${qualification.intent}): ${message.slice(0, 300)}`,
          qualification.recommended_next_step,
        ]
      )
      .catch(() => []);
    leadId = insLead?.[0]?.id ? Number(insLead[0].id) : null;

    if (leadId) {
      await sql
        .query(
          `INSERT INTO crm_deals (workspace_id, title, stage, amount, currency, probability, expected_value, owner, source, payment_status, is_manual, is_legacy_unverified, lead_id, created_at, updated_at)
           VALUES ($1,$2,'NEW',0,'USD',45,0,'Owner','Public WhatsApp Inbound','UNPAID',FALSE,FALSE,$3,NOW()::text,NOW()::text)`,
          [ownerWsId, `${name} - WhatsApp Inbound (${serviceInterest})`, leadId]
        )
        .catch(() => {});
    }

    await sql
      .query(
        `INSERT INTO system_notifications (workspace_id, title, message, type, created_at)
         VALUES ($1, $2, $3, 'lead', NOW())`,
        [
          ownerWsId,
          `New WhatsApp Inbound Inquiry from ${name}`,
          `${serviceInterest}: "${message.slice(0, 140)}" (${phoneOrWhatsapp || email})`,
        ]
      )
      .catch(() => {});
  }

  const prefilledText = encodeURIComponent(
    `Hi, I'm ${name}. I just submitted an inquiry about ${serviceInterest}: ${message.slice(0, 120)}`
  );

  return NextResponse.json({
    status: "recorded",
    lead_id: leadId,
    qualification,
    click_to_chat_url: ownerWaDigits ? `https://wa.me/${ownerWaDigits}?text=${prefilledText}` : null,
  });
}
