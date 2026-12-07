import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { assertSafeOutboundHttpUrl } from "@/lib/workflow-engine";
import { encryptProviderSecret } from "@/lib/provider-credentials";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const gate = await requireV3Feature(req, "webhooks", { routePath: "/api/integrations/webhooks" });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const body = await req.json().catch(() => ({}));
  const name = String(body.name || "Outbound Event Webhook").trim().slice(0, 120);
  const targetUrl = String(body.target_url || "").trim();
  const events = Array.isArray(body.events) && body.events.length > 0 ? body.events : ["lead.created", "workflow.completed", "deal.won"];

  try {
    await assertSafeOutboundHttpUrl(targetUrl);
  } catch (e: any) {
    return NextResponse.json({ detail: e?.message || "Invalid webhook URL" }, { status: 400 });
  }

  const secret = `whsec_${crypto.randomBytes(16).toString("hex")}`;
  const sql = getNeonSql()!;
  const inserted = await sql.query(
    `INSERT INTO webhook_endpoints (workspace_id, user_id, name, target_url, events_json, signing_secret_encrypted)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     RETURNING id, name, target_url, events_json, is_active, created_at`,
    [gate.access.workspaceId, gate.access.userId, name, targetUrl, JSON.stringify(events), encryptProviderSecret(secret)]
  );

  return NextResponse.json({ status: "success", webhook: inserted[0], signing_secret: secret });
}

export async function DELETE(req: Request) {
  const gate = await requireV3Feature(req, "webhooks", { routePath: "/api/integrations/webhooks" });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const url = new URL(req.url);
  const id = parseInt(url.searchParams.get("id") || "", 10);
  if (Number.isNaN(id)) return NextResponse.json({ detail: "Valid id required" }, { status: 400 });

  const sql = getNeonSql()!;
  await sql.query("DELETE FROM webhook_endpoints WHERE id = $1 AND workspace_id = $2", [id, gate.access.workspaceId]);
  return NextResponse.json({ status: "deleted", id });
}
