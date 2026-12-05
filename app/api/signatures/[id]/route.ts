import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { buildSignatureOutputs } from "@/lib/signature-sanitizer";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, context: { params: { id: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user);
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const id = Number(context.params.id);
  const workspaceId = Number(user.workspace_id || 1);
  const sql = getNeonSql()!;

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  if (body.is_default) {
    await sql.query("UPDATE email_signatures SET is_default = false WHERE workspace_id = $1", [workspaceId]);
  }

  const { html_body, text_body } = buildSignatureOutputs(body);
  const updated = await sql.query(
    `UPDATE email_signatures
     SET name = COALESCE(NULLIF($1, ''), name),
         is_default = COALESCE($2, is_default),
         full_name = $3,
         job_title = $4,
         company = $5,
         contact_email = $6,
         whatsapp_url = $7,
         linkedin_url = $8,
         website_url = $9,
         portfolio_url = $10,
         calendly_url = $11,
         custom_links = $12::jsonb,
         cta_line = $13,
         logo_url = $14,
         alignment = COALESCE($15, alignment),
         font_size = COALESCE($16, font_size),
         html_body = $17,
         text_body = $18,
         updated_at = NOW()
     WHERE id = $19 AND workspace_id = $20
     RETURNING *`,
    [
      String(body.name || "").trim(),
      typeof body.is_default === "boolean" ? body.is_default : null,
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
      body.alignment || null,
      body.font_size || null,
      html_body,
      text_body,
      id,
      workspaceId,
    ]
  );

  if (!updated || updated.length === 0) {
    return NextResponse.json({ detail: "Signature not found" }, { status: 404 });
  }
  return NextResponse.json({ signature: updated[0] });
}

export async function DELETE(req: Request, context: { params: { id: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user);
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const id = Number(context.params.id);
  const workspaceId = Number(user.workspace_id || 1);
  const sql = getNeonSql()!;
  await sql.query("DELETE FROM email_signatures WHERE id = $1 AND workspace_id = $2", [id, workspaceId]);
  return NextResponse.json({ deleted: true });
}
