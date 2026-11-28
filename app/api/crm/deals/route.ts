import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  const subCheck = await verifyClientActiveSubscription(user, "saved_leads");
  if (!subCheck.allowed) {
    return NextResponse.json({ detail: subCheck.message }, { status: subCheck.statusCode || 403 });
  }

  const workspaceId = Number(subCheck.userRecord?.workspace_id || user.workspace_id) || 1;

  if (!isNeonConfigured()) {
    return NextResponse.json({ status: "success", deals: [], count: 0 });
  }

  const sql = getNeonSql();
  if (!sql) {
    return NextResponse.json({ status: "success", deals: [], count: 0 });
  }

  try {
    const deals = await sql.query(
      `SELECT d.*, l.business_name as company_name, l.email as contact_email, l.phone as contact_phone, l.website, l.lead_score, l.final_lead_score, l.qualification_level, l.buying_intent_score, l.buying_intent_level, l.buying_intent_category
       FROM crm_deals d
       LEFT JOIN leads l ON d.lead_id = l.id AND l.workspace_id = d.workspace_id
       WHERE d.workspace_id = $1
       ORDER BY d.id DESC`,
      [workspaceId]
    );

    const formattedDeals = (deals || []).map((d: any) => ({
      id: d.id,
      workspace_id: d.workspace_id,
      title: d.title || "Sales Opportunity",
      company_name: d.company_name || d.title?.split(" - ")[0] || "Target Company",
      amount: Number(d.amount) || 0,
      stage: d.stage || "New Lead",
      win_probability: Number(d.probability) || 50,
      contact_name: d.owner || "Sales Lead",
      contact_email: d.contact_email || null,
      contact_phone: d.contact_phone || null,
      website: d.website || null,
      expected_close_date: d.expected_close_date || null,
      created_at: d.created_at,
      lead_score: d.lead_score ? Number(d.lead_score) : undefined,
      final_lead_score: d.final_lead_score ? Number(d.final_lead_score) : undefined,
      qualification_level: d.qualification_level || undefined,
      buying_intent_score: d.buying_intent_score ? Number(d.buying_intent_score) : undefined,
      buying_intent_level: d.buying_intent_level || undefined,
      buying_intent_category: d.buying_intent_category || undefined,
    }));

    return NextResponse.json({
      status: "success",
      deals: formattedDeals,
      count: formattedDeals.length,
    });
  } catch (err: any) {
    console.error("[CRM Deals GET Error]:", err);
    return NextResponse.json({ status: "success", deals: [], count: 0 });
  }
}

export async function POST(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  const subCheck = await verifyClientActiveSubscription(user, "saved_leads");
  if (!subCheck.allowed) {
    return NextResponse.json({ detail: subCheck.message }, { status: subCheck.statusCode || 403 });
  }

  const workspaceId = Number(subCheck.userRecord?.workspace_id || user.workspace_id) || 1;
  const body = await req.json().catch(() => ({}));

  const title = String(body.title || "").trim();
  const companyName = String(body.company_name || "").trim();
  const amount = Number(body.amount) || 0;
  const stage = String(body.stage || "New Lead").trim();
  const probability = Number(body.probability || body.win_probability) || 50;
  const leadId = body.lead_id ? Number(body.lead_id) : null;
  const expectedCloseDate = body.expected_close_date ? String(body.expected_close_date) : null;
  const owner = body.contact_name || user.full_name || "Sales Lead";

  if (!title && !companyName) {
    return NextResponse.json({ error: "Title or company name is required" }, { status: 400 });
  }

  const effectiveTitle = title || `${companyName} — Commercial Deal`;

  if (!isNeonConfigured()) {
    return NextResponse.json({ error: "Database not configured" }, { status: 503 });
  }

  const sql = getNeonSql();
  if (!sql) {
    return NextResponse.json({ error: "Database connection failed" }, { status: 503 });
  }

  try {
    const now = new Date().toISOString();
    const rows = await sql.query(
      `INSERT INTO crm_deals (
        workspace_id, title, lead_id, stage, amount, currency, probability,
        expected_value, expected_close_date, owner, source, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, 'USD', $6,
        $7, $8, $9, 'Outreach', $10, $10
      ) RETURNING id, title, stage, amount`,
      [
        workspaceId,
        effectiveTitle,
        leadId,
        stage,
        amount,
        probability,
        (amount * probability) / 100,
        expectedCloseDate,
        owner,
        now,
      ]
    );

    return NextResponse.json({
      status: "success",
      deal_id: rows[0]?.id,
      deal: rows[0],
      message: "Deal created successfully in workspace",
    });
  } catch (err: any) {
    console.error("[CRM Deals POST Error]:", err);
    return NextResponse.json({ error: err?.message || "Failed to create deal" }, { status: 500 });
  }
}
