import { NextResponse } from "next/server";
import crypto from "crypto";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user);
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ campaigns: [] });

  const workspaceId = Number(user.workspace_id || 1);
  const sql = getNeonSql()!;
  const campaigns = await sql.query(
    "SELECT * FROM cold_campaigns WHERE workspace_id = $1 ORDER BY created_at DESC",
    [workspaceId]
  );
  return NextResponse.json({ campaigns });
}

export async function POST(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const sub = await verifyClientActiveSubscription(user);
  if (!sub.allowed) return NextResponse.json({ detail: sub.message }, { status: sub.statusCode || 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const name = String(body.name || "").trim();
  const recipients: any[] = Array.isArray(body.recipients) ? body.recipients : [];
  const timingMode = String(body.timing_mode || "FIXED").toUpperCase() === "RANDOM" ? "RANDOM" : "FIXED";
  const fixedDelay = Math.max(1, Math.min(120, Number(body.fixed_delay_minutes) || 4));
  const randomMin = Math.max(1, Math.min(120, Number(body.random_min_minutes) || 6));
  const randomMax = Math.max(randomMin, Math.min(180, Number(body.random_max_minutes) || 8));
  const senderAccountId = body.sender_account_id ? Number(body.sender_account_id) : null;
  const signatureId = body.signature_id ? Number(body.signature_id) : null;

  if (!name) return NextResponse.json({ detail: "Campaign name is required" }, { status: 400 });
  if (recipients.length === 0) {
    return NextResponse.json({ detail: "At least one recipient is required" }, { status: 400 });
  }

  const workspaceId = Number(user.workspace_id || 1);
  const userId = Number(user.id || user.sub || 1);
  const sql = getNeonSql()!;

  const created = await sql.query(
    `INSERT INTO cold_campaigns
     (workspace_id, user_id, name, status, sender_account_id, signature_id, timing_mode, fixed_delay_minutes, random_min_minutes, random_max_minutes, total_recipients)
     VALUES ($1,$2,$3,'DRAFT',$4,$5,$6,$7,$8,$9,$10)
     RETURNING *`,
    [
      workspaceId,
      userId,
      name,
      senderAccountId,
      signatureId,
      timingMode,
      fixedDelay,
      randomMin,
      randomMax,
      recipients.length,
    ]
  );

  const campaign = created[0];

  for (const r of recipients) {
    const email = String(r.email || "").trim();
    const subject = String(r.subject || "").trim();
    const message = String(r.message || "").trim();
    const rName = String(r.name || "").trim();
    const selected = r.selected !== false;
    const status = selected ? "Ready" : "Skipped";
    const idempKey = `cold-${campaign.id}-${crypto.randomBytes(8).toString("hex")}`;

    await sql.query(
      `INSERT INTO cold_campaign_recipients
       (campaign_id, workspace_id, email, name, subject, message, signature_id, status, selected, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        campaign.id,
        workspaceId,
        email,
        rName || null,
        subject,
        message,
        r.signature_id ? Number(r.signature_id) : signatureId,
        status,
        selected,
        idempKey,
      ]
    );
  }

  return NextResponse.json({ campaign }, { status: 201 });
}
