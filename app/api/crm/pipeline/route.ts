import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export const dynamic = "force-dynamic";

const STAGES = [
  "New Lead",
  "Qualified",
  "Contacted",
  "Replied",
  "Meeting",
  "Proposal",
  "Won",
  "Lost"
];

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
    return NextResponse.json({
      stages: STAGES,
      kanban: {},
      total_deals: 0,
      pipeline_value: 0,
      won_revenue: 0,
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
    });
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

    const kanban: Record<string, any[]> = {};
    for (const stg of STAGES) {
      kanban[stg] = [];
    }

    let pipelineValue = 0;
    let wonRevenue = 0;

    for (const d of deals || []) {
      const stage = d.stage || "New Lead";
      const item = {
        id: d.id,
        workspace_id: d.workspace_id,
        title: d.title || "Sales Opportunity",
        company_name: d.company_name || d.title?.split(" - ")[0] || "Target Company",
        amount: Number(d.amount) || 0,
        stage: stage,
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
      };

      if (kanban[stage]) {
        kanban[stage].push(item);
      } else {
        kanban["New Lead"].push(item);
      }

      const amt = Number(d.amount) || 0;
      if (stage.toUpperCase() === "WON") {
        wonRevenue += amt;
      } else if (stage.toUpperCase() !== "LOST") {
        pipelineValue += amt;
      }
    }

    return NextResponse.json({
      stages: STAGES,
      kanban,
      total_deals: (deals || []).length,
      pipeline_value: pipelineValue,
      won_revenue: wonRevenue,
    });
  } catch (err: any) {
    console.error("[CRM Pipeline GET Error]:", err);
    return NextResponse.json({
      stages: STAGES,
      kanban: {},
      total_deals: 0,
      pipeline_value: 0,
      won_revenue: 0,
    });
  }
}
