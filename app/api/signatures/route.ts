import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { buildSignatureOutputs } from "@/lib/signature-sanitizer";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const { requireV3Feature } = await import("@/lib/v3-entitlements");
  const gate = await requireV3Feature(req, "email_signature", { routePath: "/api/signatures" });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ signatures: [] });

  const workspaceId = gate.access.workspaceId;
  const sql = getNeonSql()!;
  const signatures = await sql.query(
    "SELECT * FROM email_signatures WHERE workspace_id = $1 ORDER BY is_default DESC, id DESC",
    [workspaceId]
  );
  return NextResponse.json({ signatures });
}

export async function POST(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const { requireV3Feature } = await import("@/lib/v3-entitlements");
  const gate = await requireV3Feature(req, "email_signature", { routePath: "/api/signatures" });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const name = String(body.name || "").trim();
  if (!name) return NextResponse.json({ detail: "Signature name is required" }, { status: 400 });

  const workspaceId = Number(user.workspace_id || 1);
  const userId = Number(user.id || user.sub || 1);
  const sql = getNeonSql()!;

  if (body.is_default) {
    await sql.query("UPDATE email_signatures SET is_default = false WHERE workspace_id = $1", [workspaceId]);
  }

  const { html_body, text_body } = buildSignatureOutputs(body);

  const inserted = await sql.query(
    `INSERT INTO email_signatures
     (workspace_id, user_id, name, is_default, full_name, job_title, company, contact_email, whatsapp_url, linkedin_url, website_url, portfolio_url, calendly_url, custom_links, cta_line, logo_url, layout, alignment, font_size, html_body, text_body)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19,$20,$21)
     RETURNING *`,
    [
      workspaceId,
      userId,
      name,
      Boolean(body.is_default),
      body.full_name || null,
      body.job_title || null,
      body.company || null,
      body.contact_email || null,
      body.whatsapp_url || null,
      body.linkedin_url || null,
      body.website_url || null,
      body.portfolio_url || null,
      body.calendly_url || null,
      JSON.stringify(Array.isArray(body.custom_links) ? body.custom_links : []),
      body.cta_line || null,
      body.logo_url || null,
      body.layout || "classic",
      body.alignment || "left",
      body.font_size || "14px",
      html_body,
      text_body,
    ]
  );

  return NextResponse.json({ signature: inserted[0] }, { status: 201 });
}
