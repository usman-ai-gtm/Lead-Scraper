import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { isConfirmedRevenueDeal, isExcludedFromPipeline } from "@/lib/crm-helpers";

export const dynamic = "force-dynamic";

const STAGES = [
  "New Lead",
  "Qualified",
  "Contacted",
  "Replied",
  "Meeting",
  "Proposal",
  "Won",
  "Lost",
];

function canonicalizeStage(raw: string): string {
  const s = String(raw || "").trim().toUpperCase();
  if (s === "NEW" || s === "NEW LEAD" || s === "NEW_LEAD") return "New Lead";
  if (s === "QUALIFIED") return "Qualified";
  if (s === "CONTACTED") return "Contacted";
  if (s === "REPLIED") return "Replied";
  if (s === "MEETING") return "Meeting";
  if (s === "PROPOSAL" || s === "NEGOTIATION") return "Proposal";
  if (s === "WON" || s === "CLOSED WON" || s === "CLOSED_WON") return "Won";
  if (s === "LOST" || s === "CLOSED LOST" || s === "CLOSED_LOST") return "Lost";
  return "New Lead";
}

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  const subCheck = await verifyClientActiveSubscription(user, "saved_leads");
  if (!subCheck.allowed) {
    return NextResponse.json({ detail: subCheck.message }, { status: subCheck.statusCode || 403 });
  }

  const workspaceId = Number(subCheck.userRecord?.workspace_id || user.workspace_id || 0);
  if (!workspaceId || !isNeonConfigured()) {
    return NextResponse.json({
      stages: STAGES,
      kanban: {},
      total_deals: 0,
      pipeline_value: 0,
      won_revenue: 0,
      confirmed_revenue: 0,
    });
  }

  const sql = getNeonSql();
  if (!sql) {
    return NextResponse.json({
      stages: STAGES,
      kanban: {},
      total_deals: 0,
      pipeline_value: 0,
      won_revenue: 0,
      confirmed_revenue: 0,
    });
  }

  try {
    const deals = await sql.query(
      `SELECT d.*, l.business_name as company_name, l.email as contact_email, l.phone as contact_phone,
              l.website, l.lead_score, l.final_lead_score, l.qualification_level,
              l.buying_intent_score, l.buying_intent_level, l.buying_intent_category
       FROM crm_deals d
       LEFT JOIN leads l ON d.lead_id = l.id AND l.workspace_id = d.workspace_id
       WHERE d.workspace_id = $1 AND COALESCE(d.is_legacy_unverified, FALSE) = FALSE
       ORDER BY d.id DESC`,
      [workspaceId]
    );

    const kanban: Record<string, any[]> = {};
    for (const stg of STAGES) {
      kanban[stg] = [];
    }

    let pipelineValue = 0;
    let confirmedRevenue = 0;

    for (const d of deals || []) {
      const stage = canonicalizeStage(d.stage);
      const item = {
        id: d.id,
        workspace_id: d.workspace_id,
        title: d.title || "Opportunity",
        company_name: d.company_name || d.title?.split(" - ")[0] || "Account",
        amount: Number(d.amount) || 0,
        currency: d.currency || "USD",
        stage,
        payment_status: d.payment_status || "UNPAID",
        payment_method: d.payment_method || null,
        deal_date: d.deal_date || null,
        win_probability: Number(d.probability ?? 0),
        contact_name: d.owner || "",
        contact_email: d.contact_email || null,
        contact_phone: d.contact_phone || null,
        website: d.website || null,
        expected_close_date: d.expected_close_date || null,
        created_at: d.created_at,
        lead_score: d.lead_score != null ? Number(d.lead_score) : undefined,
        final_lead_score: d.final_lead_score != null ? Number(d.final_lead_score) : undefined,
        qualification_level: d.qualification_level || undefined,
        buying_intent_score: d.buying_intent_score != null ? Number(d.buying_intent_score) : undefined,
        buying_intent_level: d.buying_intent_level || undefined,
        buying_intent_category: d.buying_intent_category || undefined,
      };

      kanban[stage].push(item);

      if (!isExcludedFromPipeline(d)) {
        pipelineValue += item.amount;
      }
      if (isConfirmedRevenueDeal(d)) {
        confirmedRevenue += item.amount;
      }
    }

    return NextResponse.json({
      stages: STAGES,
      kanban,
      total_deals: (deals || []).length,
      pipeline_value: pipelineValue,
      won_revenue: confirmedRevenue,
      confirmed_revenue: confirmedRevenue,
    });
  } catch (err: any) {
    console.error("[CRM Pipeline GET Error]:", err);
    return NextResponse.json({
      stages: STAGES,
      kanban: {},
      total_deals: 0,
      pipeline_value: 0,
      won_revenue: 0,
      confirmed_revenue: 0,
    });
  }
}
