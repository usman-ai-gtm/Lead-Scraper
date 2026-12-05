import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { callUnifiedAiRouter } from "@/lib/ai-router";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: { id: string };
}

function buildEvidenceBreakdown(lead: any) {
  return {
    verified_from_source: [
      lead.source ? `Discovery Source: ${lead.source}` : null,
      lead.source_url ? `Primary Source URL: ${lead.source_url}` : null,
      lead.email_source_url ? `Email Source URL: ${lead.email_source_url}` : null,
    ].filter(Boolean),
    extracted_from_public_website: [
      lead.website ? `Website: ${lead.website}` : null,
      lead.email ? `Public Email (${lead.email_status || "Extracted"}): ${lead.email}` : null,
      lead.phone ? `Public Phone (${lead.phone_status || "Extracted"}): ${lead.phone}` : null,
      lead.linkedin ? `LinkedIn: ${lead.linkedin}` : null,
    ].filter(Boolean),
    estimated_or_inferred: [
      lead.industry ? `Inferred Industry: ${lead.industry}` : null,
      lead.quality_score != null ? `Lead Quality Estimate: ${lead.quality_score}/100` : null,
      "AI executive summary & outreach pitch angles (model-synthesized)",
    ].filter(Boolean),
    not_available: [
      !lead.email ? "Public email address not discovered" : null,
      !lead.phone ? "Public phone number not discovered" : null,
      !lead.employee_count_estimate ? "Verified headcount / revenue unavailable" : null,
    ].filter(Boolean),
  };
}

function generateLocalResearch(lead: any) {
  const company = lead.business_name || lead.company_name || "Target Company";
  const industry = lead.industry || lead.category || "B2B Services";
  const locationStr = [lead.city, lead.country].filter(Boolean).join(", ");

  return {
    status: "success",
    lead_id: lead.id,
    company_name: company,
    website: lead.website || lead.domain || "Not Available",
    industry,
    location: locationStr || "Global",
    evidence_breakdown: buildEvidenceBreakdown(lead),
    executive_summary: `${company} operates in ${industry}${locationStr ? ` (${locationStr})` : ""}. Based strictly on discovered records, public contact channels include ${[lead.website, lead.email, lead.phone].filter(Boolean).join(", ") || "limited web presence"}.`,
    opportunities: [
      {
        title: "Targeted B2B Outbound Pipeline",
        description: `Engage ${company} around verified positioning in ${industry}.`,
        impact: "High",
      },
      {
        title: "Direct Multi-Channel Outreach",
        description: lead.email ? `Direct public email discovered (${lead.email}).` : "Website contact form or phone outreach recommended.",
        impact: "Medium",
      },
    ],
    personalized_proposal: {
      subject: `Quick question regarding ${company}`,
      greeting: `Hi Team at ${company},`,
      body: `I reviewed ${company}'s work in ${industry}${locationStr ? ` in ${locationStr}` : ""} and wanted to share a brief idea on scaling qualified B2B pipeline.\n\nWould you be open to a short 5-minute chat next week?`,
      call_to_action: "Open to a brief 5-minute intro next week?",
      signature: "Best regards,\nOutreach Team",
    },
    explainability: {
      target_angle: "Direct, concise, non-intrusive business relevance.",
      pain_point_addressed: `Pipeline consistency in ${industry}.`,
      why_this_converts: "References actual discovered business context without fabricated claims.",
    },
    generated_by: "Fallback Local Research Engine",
  };
}

export async function POST(req: Request, { params }: RouteParams) {
  try {
    const user = getCurrentUserFromRequest(req);
    const subCheck = await verifyClientActiveSubscription(user, "ai_research");
    if (!subCheck.allowed) {
      return NextResponse.json(
        {
          error: subCheck.statusCode === 401 ? "UNAUTHORIZED" : "UPGRADE_REQUIRED",
          detail: subCheck.message || "AI Lead Research requires an active subscription.",
        },
        { status: subCheck.statusCode || 403 }
      );
    }

    const workspaceId = Number(subCheck.userRecord?.workspace_id || user.workspace_id) || 1;
    const userId = Number(subCheck.userRecord?.id || user.id) || 1;
    const leadId = parseInt(params.id, 10);
    const body = await req.json().catch(() => ({}));

    let lead: any = null;
    if (!isNaN(leadId) && leadId > 0 && isNeonConfigured()) {
      const sql = getNeonSql()!;
      const rows = await sql.query(
        `SELECT id, business_name, category, domain, website, email, email_status, phone, phone_status,
                city, country, industry, address, source, source_url, linkedin, quality_score, employee_count_estimate, snippet
         FROM leads
         WHERE id = $1 AND workspace_id = $2
         LIMIT 1`,
        [leadId, workspaceId]
      );
      if (rows && rows.length > 0) lead = rows[0];
    }

    if (!lead) {
      lead = {
        id: leadId || 0,
        business_name: body.company_name || body.business_name || body.name || "Business",
        domain: body.domain || body.website || "",
        website: body.website || body.domain || "",
        email: body.email || "",
        phone: body.phone || "",
        city: body.city || "",
        country: body.country || "",
        industry: body.industry || body.category || "",
        address: body.address || "",
        source: body.source || "",
        source_url: body.source_url || "",
      };
    }

    const company = lead.business_name || "Target Company";
    const prompt = `Analyze this real B2B prospect strictly using the facts below (NEVER invent facts, revenue, or contacts not provided):
- Business Name: ${company}
- Website: ${lead.website || lead.domain || "Not Available"}
- Industry/Category: ${lead.industry || lead.category || "General B2B"}
- Location: ${[lead.city, lead.country].filter(Boolean).join(", ") || "Global"}
- Public Snippet: ${lead.snippet || "None"}

Respond ONLY with valid JSON:
{
  "executive_summary": "2 concise factual sentences summarizing what the business appears to do",
  "opportunities": [
    { "title": "...", "description": "...", "impact": "High" },
    { "title": "...", "description": "...", "impact": "Medium" }
  ],
  "personalized_proposal": {
    "subject": "...",
    "greeting": "...",
    "body": "Under 95 words, factual, natural B2B email with zero fake compliments",
    "call_to_action": "...",
    "signature": "Best regards"
  },
  "explainability": {
    "target_angle": "...",
    "pain_point_addressed": "...",
    "why_this_converts": "..."
  }
}`;

    const aiRes = await callUnifiedAiRouter(prompt, { jsonMode: true });
    if (aiRes.ok) {
      try {
        const parsed = JSON.parse(aiRes.text);
        if (lead.id > 0 && isNeonConfigured()) {
          const sql = getNeonSql()!;
          await sql.query(
            "UPDATE leads SET is_enriched = true, enriched_at = NOW(), ai_summary = $1, crm_stage = CASE WHEN crm_stage IN ('New', 'New Lead', 'Lead Discovered') THEN 'Researched' ELSE crm_stage END WHERE id = $2 AND workspace_id = $3",
            [parsed.executive_summary || null, lead.id, workspaceId]
          ).catch(() => {});
          await sql.query(
            "INSERT INTO lead_activities (workspace_id, lead_id, user_id, activity_type, title, details) VALUES ($1,$2,$3,'RESEARCH','AI Company Research Completed',$4)",
            [workspaceId, lead.id, userId, `Provider: ${aiRes.providerUsed} (${aiRes.modelUsed})`]
          ).catch(() => {});
        }
        return NextResponse.json({
          status: "success",
          lead_id: lead.id,
          company_name: company,
          website: lead.website || lead.domain,
          industry: lead.industry || lead.category,
          location: [lead.city, lead.country].filter(Boolean).join(", "),
          evidence_breakdown: buildEvidenceBreakdown(lead),
          ...parsed,
          generated_by: `AI Router (${aiRes.providerUsed} / ${aiRes.modelUsed})`,
        });
      } catch {}
    }

    return NextResponse.json(generateLocalResearch(lead));
  } catch (err: any) {
    return NextResponse.json({ detail: err?.message || "Failed to generate research report." }, { status: 500 });
  }
}
