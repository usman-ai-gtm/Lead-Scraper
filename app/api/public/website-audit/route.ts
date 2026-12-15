import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import crypto from "node:crypto";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { consumeRateLimit, getClientIp, rateLimitExceededResponse } from "@/lib/rate-limit";
import { runRealWebsiteAudit, scoreAutopilotLead } from "@/lib/autopilot-engine";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 30;

export async function GET() {
  noStore();
  if (!isNeonConfigured()) {
    return NextResponse.json({ enabled: true, brand_name: "USMAN AI GTM" });
  }
  const sql = getNeonSql()!;
  const rows = await sql
    .query("SELECT brand_name, tagline, audit_magnet_enabled, services_json FROM public_inbound_settings ORDER BY workspace_id ASC LIMIT 1")
    .catch(() => []);
  const s = rows?.[0] || {};
  return NextResponse.json({
    enabled: s.audit_magnet_enabled !== false,
    brand_name: s.brand_name || "USMAN AI GTM",
    tagline: s.tagline || "Free Real-Time B2B Website Intelligence & Conversion Audit",
    services: Array.isArray(s.services_json) ? s.services_json : [],
  });
}

export async function POST(req: Request) {
  noStore();
  const ip = getClientIp(req);
  const rl = await consumeRateLimit({
    bucket: "public_website_audit",
    identifier: ip,
    limit: 6,
    windowSeconds: 900,
  });
  if (!rl.allowed) {
    return rateLimitExceededResponse(rl.retryAfterSeconds);
  }

  const body = await req.json().catch(() => ({}));
  // Honeypot anti-spam trap (legitimate browser UI leaves empty)
  if (String(body.company_fax || "").trim() !== "") {
    return NextResponse.json({ detail: "Submission rejected." }, { status: 400 });
  }

  const websiteUrl = String(body.website_url || "").trim();
  const contactName = String(body.contact_name || body.name || "").trim();
  const contactEmail = String(body.contact_email || body.email || "").trim().toLowerCase();
  const contactPhone = String(body.contact_phone || body.phone || "").trim();
  const companyName = String(body.company_name || "").trim();
  const consentGiven = body.consent_given === true;

  if (!websiteUrl || !contactName || (!contactEmail && !contactPhone)) {
    return NextResponse.json(
      { detail: "Website URL, your name, and either email or phone/WhatsApp are required." },
      { status: 400 }
    );
  }
  if (!consentGiven) {
    return NextResponse.json(
      { detail: "Please confirm consent to run the live website check and receive your requested audit summary." },
      { status: 400 }
    );
  }

  let audit;
  try {
    audit = await runRealWebsiteAudit(websiteUrl);
  } catch (e: any) {
    return NextResponse.json(
      { detail: e?.message || "Please provide a valid public http(s) website URL." },
      { status: 400 }
    );
  }

  const syntheticLead = {
    business_name: companyName || audit.normalized_domain,
    website: audit.website_url,
    email: contactEmail || null,
    phone: contactPhone || null,
    category: "Inbound Audit Request",
  };
  const scoring = scoreAutopilotLead(syntheticLead, {}, audit);

  let auditId = `lm_${crypto.randomBytes(6).toString("hex")}`;
  let crmLeadId: number | null = null;

  if (isNeonConfigured()) {
    const sql = getNeonSql()!;
    const setRows = await sql
      .query("SELECT workspace_id, audit_magnet_enabled FROM public_inbound_settings ORDER BY workspace_id ASC LIMIT 1")
      .catch(() => [{ workspace_id: 5, audit_magnet_enabled: true }]);
    if (setRows?.[0]?.audit_magnet_enabled === false) {
      return NextResponse.json({ detail: "Public website audit tool is currently paused by the owner." }, { status: 503 });
    }
    const ownerWsId = Number(setRows?.[0]?.workspace_id || 5);

    const existingLead = await sql
      .query("SELECT id FROM leads WHERE workspace_id = $1 AND LOWER(normalized_domain) = $2 LIMIT 1", [
        ownerWsId,
        audit.normalized_domain,
      ])
      .catch(() => []);

    if (existingLead?.[0]?.id) {
      crmLeadId = Number(existingLead[0].id);
      await sql
        .query(
          `UPDATE leads
           SET final_lead_score = $1, qualification_level = $2, missing_info = $3,
               recommended_action = $4, positive_signals = $5, email = COALESCE(email, $6),
               phone = COALESCE(phone, $7), updated_at = NOW()::text
           WHERE id = $8`,
          [
            scoring.score,
            scoring.priority,
            scoring.missing_information.join("; "),
            scoring.recommended_next_action,
            scoring.qualification_reason,
            contactEmail || null,
            contactPhone || null,
            crmLeadId,
          ]
        )
        .catch(() => {});
    } else {
      const insertedLead = await sql
        .query(
          `INSERT INTO leads (
             workspace_id, business_name, email, phone, website, domain, normalized_domain, normalized_email,
             country, category, industry, source, source_url, crm_stage, final_lead_score, qualification_level,
             missing_info, recommended_action, positive_signals, enrichment_data, created_at, updated_at
           ) VALUES (
             $1,$2,$3,$4,$5,$6,$7,$8,'International','Inbound Audit Prospect','Inbound Lead Magnet',
             'Public Website Audit Lead Magnet',$9,'QUALIFIED',$10,$11,$12,$13,$14,$15::jsonb,NOW()::text,NOW()::text
           ) RETURNING id`,
          [
            ownerWsId,
            companyName || audit.normalized_domain || contactName,
            contactEmail || null,
            contactPhone || null,
            audit.website_url,
            audit.normalized_domain,
            audit.normalized_domain,
            contactEmail || null,
            audit.website_url,
            scoring.score,
            scoring.priority,
            scoring.missing_information.join("; "),
            scoring.recommended_next_action,
            `Requested by ${contactName}: ${audit.audit_summary}`,
            JSON.stringify({ observed_issues_count: audit.observed_issues.length, consent_given: true }),
          ]
        )
        .catch(() => []);
      crmLeadId = insertedLead?.[0]?.id ? Number(insertedLead[0].id) : null;
    }

    if (crmLeadId) {
      await sql
        .query(
          `INSERT INTO crm_deals (workspace_id, title, stage, amount, currency, probability, expected_value, owner, source, payment_status, is_manual, is_legacy_unverified, lead_id, created_at, updated_at)
           VALUES ($1,$2,'QUALIFIED',0,'USD',55,0,'Owner','Website Audit Lead Magnet','UNPAID',FALSE,FALSE,$3,NOW()::text,NOW()::text)`,
          [ownerWsId, `${companyName || audit.normalized_domain} - Free Website Audit`, crmLeadId]
        )
        .catch(() => {});
    }

    await sql
      .query(
        `INSERT INTO lead_magnet_audits (
           id, owner_workspace_id, website_url, normalized_domain, contact_name, contact_email,
           contact_phone, company_name, consent_given, audit_json, lead_score, crm_lead_id, ip_address, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,'COMPLETED')`,
        [
          auditId,
          ownerWsId,
          audit.website_url,
          audit.normalized_domain,
          contactName,
          contactEmail || null,
          contactPhone || null,
          companyName || null,
          true,
          JSON.stringify(audit),
          scoring.score,
          crmLeadId,
          ip,
        ]
      )
      .catch(() => {});

    await sql
      .query(
        `INSERT INTO system_notifications (workspace_id, title, message, type, created_at)
         VALUES ($1, $2, $3, 'lead', NOW())`,
        [
          ownerWsId,
          `New Free Website Audit Request (${audit.normalized_domain})`,
          `${contactName} (${contactEmail || contactPhone}) requested a live website audit. Score: ${scoring.score}/100.`,
        ]
      )
      .catch(() => {});
  }

  return NextResponse.json({
    status: "completed",
    audit_id: auditId,
    lead_score: scoring.score,
    priority: scoring.priority,
    audit,
  });
}
