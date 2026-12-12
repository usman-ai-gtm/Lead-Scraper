import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import crypto from "node:crypto";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { isMasterOwnerUser } from "@/lib/private-features";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { callUnifiedAiRouter } from "@/lib/ai-router";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "inbound_growth_studio", { routePath: "/api/inbound/content" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  const wsId = gate.access.workspaceId;
  const user = getCurrentUserFromRequest(req);
  const isOwner = user ? isMasterOwnerUser(user) : false;

  if (!isNeonConfigured()) {
    return NextResponse.json({
      posts: [],
      inboundSettings: null,
      leadMagnetAudits: [],
      whatsappInquiries: [],
      isMasterOwner: isOwner,
    });
  }

  const sql = getNeonSql()!;
  const [posts, settingsRows, magnetAudits, waInquiries] = await Promise.all([
    sql
      .query("SELECT * FROM content_studio_posts WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 60", [wsId])
      .catch(() => []),
    sql
      .query("SELECT * FROM public_inbound_settings WHERE workspace_id = $1 LIMIT 1", [wsId])
      .catch(() => []),
    sql
      .query(
        isOwner
          ? "SELECT * FROM lead_magnet_audits ORDER BY created_at DESC LIMIT 60"
          : "SELECT * FROM lead_magnet_audits WHERE owner_workspace_id = $1 ORDER BY created_at DESC LIMIT 40",
        isOwner ? [] : [wsId]
      )
      .catch(() => []),
    sql
      .query(
        `SELECT id, business_name, email, phone, website, source, crm_stage, positive_signals, created_at
         FROM leads
         WHERE workspace_id = $1 AND source IN ('Public WhatsApp Inbound','Public Website Audit Lead Magnet')
         ORDER BY id DESC LIMIT 40`,
        [wsId]
      )
      .catch(() => []),
  ]);

  let inboundSettings = settingsRows?.[0] || null;
  if (!inboundSettings && isOwner) {
    const defRows = await sql
      .query("SELECT * FROM public_inbound_settings ORDER BY workspace_id ASC LIMIT 1")
      .catch(() => []);
    inboundSettings = defRows?.[0] || null;
  }

  return NextResponse.json({
    posts,
    inboundSettings,
    leadMagnetAudits: magnetAudits,
    whatsappInquiries: waInquiries,
    isMasterOwner: isOwner,
  });
}

export async function POST(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "inbound_growth_studio", { routePath: "/api/inbound/content" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const sql = getNeonSql()!;
  const wsId = gate.access.workspaceId;
  const userId = gate.access.userId;
  const user = getCurrentUserFromRequest(req);
  const isOwner = user ? isMasterOwnerUser(user) : false;

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "generate").toLowerCase();

  if (action === "save_settings") {
    const brandName = String(body.brand_name || "USMAN AI GTM").trim().slice(0, 180);
    const tagline = String(body.tagline || "Verified B2B Lead Intelligence & GTM Automation").trim().slice(0, 300);
    const waNum = String(body.whatsapp_number || "").trim().slice(0, 40) || null;
    const services = Array.isArray(body.services)
      ? body.services.map((s: any) => String(s || "").trim()).filter(Boolean).slice(0, 12)
      : [
          "B2B Lead Discovery & Multi-Source Contact Verification",
          "AI Website Intelligence & Conversion Audits",
          "Personalized Cold Email Infrastructure & Gmail Health",
          "Visual Workflow & CRM Pipeline Automation",
        ];
    const magnetEnabled = body.audit_magnet_enabled !== false;
    const waMode = String(body.whatsapp_assistant_mode || "CLICK_TO_CHAT").slice(0, 32);

    const targetWs = isOwner && body.update_global_public_showcase !== false ? 5 : wsId;
    const saved = await sql.query(
      `INSERT INTO public_inbound_settings (
         workspace_id, brand_name, tagline, whatsapp_number, services_json, audit_magnet_enabled, whatsapp_assistant_mode, updated_at
       ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,NOW())
       ON CONFLICT (workspace_id) DO UPDATE SET
         brand_name = EXCLUDED.brand_name,
         tagline = EXCLUDED.tagline,
         whatsapp_number = EXCLUDED.whatsapp_number,
         services_json = EXCLUDED.services_json,
         audit_magnet_enabled = EXCLUDED.audit_magnet_enabled,
         whatsapp_assistant_mode = EXCLUDED.whatsapp_assistant_mode,
         updated_at = NOW()
       RETURNING *`,
      [targetWs, brandName, tagline, waNum, JSON.stringify(services), magnetEnabled, waMode]
    );
    return NextResponse.json({ status: "saved", inboundSettings: saved[0] });
  }

  if (action === "approve" || action === "schedule") {
    const postId = String(body.post_id || "").trim();
    if (!postId) return NextResponse.json({ detail: "post_id is required." }, { status: 400 });
    const statusVal = action === "schedule" ? "SCHEDULED" : "APPROVED";
    const sched = body.scheduled_for ? String(body.scheduled_for) : null;

    const upd = await sql.query(
      `UPDATE content_studio_posts
       SET approval_status = $1,
           scheduled_for = COALESCE($2::timestamptz, scheduled_for),
           body = COALESCE(NULLIF($3, ''), body),
           updated_at = NOW()
       WHERE id = $4 AND workspace_id = $5
       RETURNING *`,
      [statusVal, sched, String(body.body || "").trim(), postId, wsId]
    );
    if (!upd?.[0]) return NextResponse.json({ detail: "Content post not found" }, { status: 404 });
    return NextResponse.json({ status: "updated", post: upd[0] });
  }

  if (action === "delete") {
    const postId = String(body.post_id || "").trim();
    await sql.query("DELETE FROM content_studio_posts WHERE id = $1 AND workspace_id = $2", [postId, wsId]);
    return NextResponse.json({ status: "deleted" });
  }

  // Default action: generate grounded AI social post / video script / verified case study
  const platform = String(body.platform || "LINKEDIN").toUpperCase().slice(0, 40);
  const topic = String(body.topic || "B2B Website Audit & Lead Verification Insights").trim().slice(0, 200);
  const audience = String(body.audience || "B2B agency owners & service founders").trim().slice(0, 160);
  const tone = String(body.tone || "Practical, transparent, non-hype").trim().slice(0, 120);
  const useStats = body.use_verified_workspace_stats !== false;

  let evidenceContext = "Educational market insights only — no invented customer ROI figures.";
  if (useStats) {
    const [leadStats, auditStats] = await Promise.all([
      sql
        .query(
          `SELECT COUNT(*)::int AS total_leads,
                  COUNT(*) FILTER (WHERE email IS NOT NULL AND email LIKE '%@%')::int AS with_email,
                  COUNT(*) FILTER (WHERE website IS NOT NULL AND website != '')::int AS with_website
           FROM leads WHERE workspace_id = $1`,
          [wsId]
        )
        .catch(() => [{ total_leads: 0, with_email: 0, with_website: 0 }]),
      sql
        .query("SELECT COUNT(*)::int AS total_audits FROM website_audit_reports WHERE workspace_id = $1", [wsId])
        .catch(() => [{ total_audits: 0 }]),
    ]);
    const ls = leadStats[0] || {};
    const as = auditStats[0] || {};
    if (Number(ls.total_leads || 0) > 0 || Number(as.total_audits || 0) > 0) {
      evidenceContext = `Real verified workspace activity: ${ls.total_leads || 0} leads researched (${ls.with_website || 0} with official websites, ${ls.with_email || 0} with public contact emails) and ${as.total_audits || 0} live website conversion audits analyzed.`;
    }
  }

  let title = `${platform}: ${topic}`;
  let draftBody = `[${platform} Draft — Pending Human Review]\n\nTopic: ${topic}\nAudience: ${audience}\n\n1. What most B2B teams overlook:\nManual outreach without checking whether the prospect's homepage has a working CTA, mobile viewport, or public contact details wastes domain reputation.\n\n2. Grounded context:\n${evidenceContext}\n\n3. Call to Action:\nWant a real technical & conversion breakdown of your website? Try our free live Website Audit tool.`;
  let hashtags = ["#B2BGTM", "#LeadGeneration", "#WebsiteAudit"];

  try {
    const prompt = [
      `Write a ready-to-review ${platform} post for ${audience}.`,
      `Topic: ${topic}`,
      `Tone: ${tone}`,
      `Verified Workspace Context: ${evidenceContext}`,
      `STRICT RULE: Never fabricate case study revenue, fake client testimonials, or invented metrics. Only reference facts above or general workflow mechanics.`,
      `Return strict JSON only: {"title":string,"body":string,"hashtags":string[]}`,
    ].join("\n");
    const aiRes = await callUnifiedAiRouter(prompt, {
      systemPrompt: "B2B GTM editorial writer. Honest, evidence-grounded, JSON only.",
    });
    if (aiRes.ok && aiRes.text) {
      const parsed = JSON.parse(aiRes.text.replace(/```json|```/gi, "").trim());
      if (parsed.title) title = String(parsed.title).slice(0, 220);
      if (parsed.body) draftBody = String(parsed.body);
      if (Array.isArray(parsed.hashtags)) hashtags = parsed.hashtags.slice(0, 8).map((h: any) => String(h));
    }
  } catch {}

  const postId = `post_${crypto.randomBytes(6).toString("hex")}`;
  const inserted = await sql.query(
    `INSERT INTO content_studio_posts (
       id, workspace_id, user_id, platform, topic, title, body, hashtags_json,
       scheduled_for, approval_status, evidence_source
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,'PENDING_APPROVAL',$10)
     RETURNING *`,
    [
      postId,
      wsId,
      userId,
      platform,
      topic,
      title,
      draftBody,
      JSON.stringify(hashtags),
      body.scheduled_for ? String(body.scheduled_for) : null,
      evidenceContext,
    ]
  );

  return NextResponse.json({ status: "generated", post: inserted[0] });
}
