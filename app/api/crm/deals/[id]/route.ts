import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { CRM_PAYMENT_STATUSES } from "@/lib/crm-helpers";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  const subCheck = await verifyClientActiveSubscription(user, "saved_leads");
  if (!subCheck.allowed) {
    return NextResponse.json({ detail: subCheck.message }, { status: subCheck.statusCode || 403 });
  }

  const dealId = Number(params.id);
  if (!dealId || Number.isNaN(dealId)) {
    return NextResponse.json({ error: "Invalid deal ID" }, { status: 400 });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ error: "Database unavailable" }, { status: 503 });
  }
  const sql = getNeonSql();
  if (!sql) {
    return NextResponse.json({ error: "Database connection failed" }, { status: 503 });
  }

  const workspaceId = Number(subCheck.userRecord?.workspace_id || user.workspace_id || 0);
  const existingRows = await sql.query(
    `SELECT * FROM crm_deals WHERE id = $1 AND workspace_id = $2 LIMIT 1`,
    [dealId, workspaceId]
  );
  if (!existingRows || existingRows.length === 0) {
    return NextResponse.json({ error: "Deal not found in workspace" }, { status: 404 });
  }
  const cur = existingRows[0];

  const body = await req.json().catch(() => ({}));
  const stage = body.stage !== undefined ? String(body.stage).trim() : cur.stage;
  const amount =
    body.amount !== undefined && Number.isFinite(Number(body.amount)) && Number(body.amount) >= 0
      ? Number(Number(body.amount).toFixed(2))
      : Number(cur.amount || 0);
  const currency =
    body.currency !== undefined
      ? String(body.currency).toUpperCase() === "PKR"
        ? "PKR"
        : "USD"
      : cur.currency || "USD";
  const probability =
    body.win_probability !== undefined || body.probability !== undefined
      ? Math.min(100, Math.max(0, Math.round(Number(body.win_probability ?? body.probability ?? 0))))
      : Number(cur.probability ?? 0);
  const paymentStatusRaw =
    body.payment_status !== undefined ? String(body.payment_status).trim() : cur.payment_status || "UNPAID";
  const paymentStatus = (CRM_PAYMENT_STATUSES as readonly string[]).includes(paymentStatusRaw)
    ? paymentStatusRaw
    : cur.payment_status || "UNPAID";
  const paymentMethod =
    body.payment_method !== undefined ? (body.payment_method ? String(body.payment_method).trim() : null) : cur.payment_method;
  const dealDateIso = (() => {
    const raw = body.deal_date !== undefined ? body.deal_date : cur.deal_date;
    if (!raw) return null;
    if (raw instanceof Date) return raw.toISOString().slice(0, 10);
    const s = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const parsed = new Date(s);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
  })();
  const notes = body.notes !== undefined ? (body.notes ? String(body.notes).trim() : null) : cur.notes;
  const title = body.title !== undefined && String(body.title).trim() ? String(body.title).trim() : cur.title;
  const clientUserId =
    body.client_user_id !== undefined
      ? body.client_user_id
        ? Number(body.client_user_id)
        : null
      : cur.client_user_id;
  const isManual = body.is_manual !== undefined ? Boolean(body.is_manual) : true;
  const isLegacyUnverified =
    body.is_legacy_unverified !== undefined ? Boolean(body.is_legacy_unverified) : false;

  const expectedValue = Number(((amount * probability) / 100).toFixed(2));
  const now = new Date().toISOString();

  const updated = await sql.query(
    `UPDATE crm_deals
     SET title = $1,
         stage = $2,
         amount = $3,
         currency = $4,
         probability = $5,
         expected_value = $6,
         payment_status = $7,
         payment_method = $8,
         deal_date = $9::date,
         notes = $10,
         client_user_id = $11,
         is_manual = $12,
         is_legacy_unverified = $13,
         updated_at = $14
     WHERE id = $15 AND workspace_id = $16
     RETURNING *`,
    [
      title,
      stage,
      amount,
      currency,
      probability,
      expectedValue,
      paymentStatus,
      paymentMethod,
      dealDateIso,
      notes,
      clientUserId,
      isManual,
      isLegacyUnverified,
      now,
      dealId,
      workspaceId,
    ]
  );

  return NextResponse.json({ status: "success", deal: updated[0] });
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  const subCheck = await verifyClientActiveSubscription(user, "saved_leads");
  if (!subCheck.allowed) {
    return NextResponse.json({ detail: subCheck.message }, { status: subCheck.statusCode || 403 });
  }

  const dealId = Number(params.id);
  if (!dealId || Number.isNaN(dealId)) {
    return NextResponse.json({ error: "Invalid deal ID" }, { status: 400 });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ error: "Database unavailable" }, { status: 503 });
  }
  const sql = getNeonSql();
  if (!sql) {
    return NextResponse.json({ error: "Database connection failed" }, { status: 503 });
  }

  const workspaceId = Number(subCheck.userRecord?.workspace_id || user.workspace_id || 0);
  const deleted = await sql.query(
    `DELETE FROM crm_deals WHERE id = $1 AND workspace_id = $2 RETURNING id`,
    [dealId, workspaceId]
  );

  if (!deleted || deleted.length === 0) {
    return NextResponse.json({ error: "Deal not found in workspace" }, { status: 404 });
  }

  return NextResponse.json({ status: "deleted", id: dealId });
}
