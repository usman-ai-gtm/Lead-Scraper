import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export const dynamic = "force-dynamic";

export async function GET(req: Request, context: { params: { id: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user);
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const campaignId = Number(context.params.id);
  const workspaceId = Number(user.workspace_id || 1);
  const sql = getNeonSql()!;

  const rows = await sql.query(
    "SELECT * FROM cold_campaigns WHERE id = $1 AND workspace_id = $2 LIMIT 1",
    [campaignId, workspaceId]
  );
  if (!rows || rows.length === 0) {
    return NextResponse.json({ detail: "Campaign not found" }, { status: 404 });
  }

  const recipients = await sql.query(
    "SELECT * FROM cold_campaign_recipients WHERE campaign_id = $1 AND workspace_id = $2 ORDER BY id ASC",
    [campaignId, workspaceId]
  );
  return NextResponse.json({ campaign: rows[0], recipients });
}

export async function PATCH(req: Request, context: { params: { id: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user);
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const campaignId = Number(context.params.id);
  const workspaceId = Number(user.workspace_id || 1);
  const sql = getNeonSql()!;

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const existing = await sql.query(
    "SELECT * FROM cold_campaigns WHERE id = $1 AND workspace_id = $2 LIMIT 1",
    [campaignId, workspaceId]
  );
  if (!existing || existing.length === 0) {
    return NextResponse.json({ detail: "Campaign not found" }, { status: 404 });
  }

  if (body.action === "start" || body.action === "resume") {
    await sql.query(
      `UPDATE cold_campaigns SET status = 'RUNNING', next_send_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND workspace_id = $2`,
      [campaignId, workspaceId]
    );
    await sql.query(
      `UPDATE cold_campaign_recipients SET status = 'Queued', updated_at = NOW()
       WHERE campaign_id = $1 AND workspace_id = $2 AND selected = true AND status IN ('Draft', 'Ready')`,
      [campaignId, workspaceId]
    );
  } else if (body.action === "pause") {
    await sql.query(
      "UPDATE cold_campaigns SET status = 'PAUSED', updated_at = NOW() WHERE id = $1 AND workspace_id = $2",
      [campaignId, workspaceId]
    );
  } else if (body.action === "cancel") {
    await sql.query(
      "UPDATE cold_campaigns SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1 AND workspace_id = $2",
      [campaignId, workspaceId]
    );
  } else if (body.name) {
    await sql.query(
      "UPDATE cold_campaigns SET name = $1, updated_at = NOW() WHERE id = $2 AND workspace_id = $3",
      [String(body.name).trim(), campaignId, workspaceId]
    );
  }

  const updated = await sql.query("SELECT * FROM cold_campaigns WHERE id = $1", [campaignId]);
  return NextResponse.json({ campaign: updated[0] });
}

export async function DELETE(req: Request, context: { params: { id: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user);
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const campaignId = Number(context.params.id);
  const workspaceId = Number(user.workspace_id || 1);
  const sql = getNeonSql()!;

  await sql.query("DELETE FROM cold_campaigns WHERE id = $1 AND workspace_id = $2", [
    campaignId,
    workspaceId,
  ]);
  return NextResponse.json({ deleted: true });
}
