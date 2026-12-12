import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { runRealWebsiteAudit, scoreAutopilotLead } from "@/lib/autopilot-engine";
import { getWorkspaceProfileForPersonalization } from "@/lib/lead-personalizer";
import { callUnifiedAiRouter } from "@/lib/ai-router";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface ResearchRequestBody {
  company_name?: string;
  website?: string;
  industry?: string;
}

export async function POST(req: Request) {
  const currentUser = getCurrentUserFromRequest(req);
  if (!currentUser) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  const subCheck = await verifyClientActiveSubscription(currentUser, "ai_research");
  if (!subCheck.allowed) {
    return NextResponse.json({ detail: subCheck.message }, { status: subCheck.statusCode || 403 });
  }

  let body: ResearchRequestBody = {};
  try {
    body = await req.json();
  } catch {}

  const rawName = (body.company_name || "").trim();
  const rawSite = (body.website || "").trim();
  if (!rawName && !rawSite) {
    return NextResponse.json({ detail: "Provide a company_name or website URL to perform research." }, { status: 400 });
  }

  const workspaceId = Number(subCheck.userRecord?.workspace_id || currentUser.workspace_id) || 1;
  const senderProfile = await getWorkspaceProfileForPersonalization(workspaceId).catch(() => null);
  const senderBrand = senderProfile?.business_name || currentUser.full_name || "Our Team";
  const senderSignoff = currentUser.full_name || senderProfile?.business_name || "Team";

  let audit: any = null;
  if (rawSite) {
    try {
      audit = await runRealWebsiteAudit(rawSite);
    } catch (e: any) {
      return NextResponse.json({ detail: e?.message || "Invalid or blocked website URL" }, { status: 400 });
    }
  }

  const companyName = rawName || audit?.page_title || audit?.normalized_domain || "Target Business";
  const website = audit?.website_url || null;
  const domain = audit?.normalized_domain || null;

  const observedSignals: string[] = [];
  const painPoints: string[] = [];
  if (audit) {
    if (audit.trust_signals?.length) observedSignals.push(...audit.trust_signals);
    for (const iss of audit.observed_issues || []) {
      painPoints.push(`${iss.observed_issue}: ${iss.why_it_matters}`);
    }
  }

  const scoring = scoreAutopilotLead(
    {
      business_name: companyName,
      website,
      category: body.industry || "",
      email: null,
      phone: null,
    },
    {},
    audit || undefined
  );

  let overview = audit
    ? `${companyName} (${website}) returned HTTP ${audit.http_status ?? "unreachable"} in ${audit.measured_latency_ms}ms. ${audit.audit_summary}`
    : `No website URL was provided for ${companyName}; only workspace profile alignment could be prepared without live site telemetry.`;

  const firstObservedGap = audit?.observed_issues?.[0]?.observed_issue || "outbound & website conversion workflow";
  let suggestedSubject = `Quick observation for ${companyName}`;
  let suggestedEmail = `Hi ${companyName} team,\n\nI reviewed ${website || "your company profile"} and noticed ${firstObservedGap.toLowerCase()}.\n\nAt ${senderBrand}, we help teams turn verified prospect research and clear website conversion paths into predictable B2B pipeline.\n\nOpen to a brief 10-minute chat this week?\n\nBest regards,\n${senderSignoff}${senderProfile?.business_name ? `\n${senderProfile.business_name}` : ""}`;
  let suggestedWhatsapp = `Hi ${companyName} team — ${senderSignoff} from ${senderBrand}. I noticed ${firstObservedGap.toLowerCase()} on ${website || "your online profile"} and had a quick idea to help capture more qualified inquiries.`;

  try {
    const prompt = [
      `Synthesize factual, restrained B2B prospect research in JSON only.`,
      `Prospect: ${companyName}`,
      `Website: ${website || "Not provided"}`,
      `Live Website Audit Summary: ${audit ? audit.audit_summary : "Not inspected (no URL given)"}`,
      `Observed Website Issues: ${painPoints.slice(0, 4).join(" | ") || "None observed"}`,
      `Trust Signals Observed: ${observedSignals.join(" | ") || "None observed"}`,
      `Sender Brand: ${senderBrand} (${senderProfile?.offer_summary || "B2B GTM solutions"})`,
      `STRICT RULE: Never invent tech stack, revenue figures, fake decision maker names, or unverified emails. Only reference observed facts.`,
      `Return valid JSON: {"overview":string,"suggested_email_subject":string,"suggested_email":string,"suggested_whatsapp":string}`,
    ].join("\n");
    const aiRes = await callUnifiedAiRouter(prompt, {
      systemPrompt: "B2B sales intelligence analyst. Strict factual JSON only, no invented claims.",
    });
    if (aiRes.ok && aiRes.text) {
      const parsed = JSON.parse(aiRes.text.replace(/```json|```/gi, "").trim());
      if (parsed.overview) overview = String(parsed.overview);
      if (parsed.suggested_email_subject) suggestedSubject = String(parsed.suggested_email_subject);
      if (parsed.suggested_email) suggestedEmail = String(parsed.suggested_email);
      if (parsed.suggested_whatsapp) suggestedWhatsapp = String(parsed.suggested_whatsapp);
    }
  } catch {}

  return NextResponse.json({
    status: "success",
    company_name: companyName,
    website,
    domain,
    sector: body.industry || (audit ? "Inspected Live Website" : "Unverified Sector"),
    intent_score: scoring.score,
    qualification_level: scoring.priority,
    missing_information: scoring.missing_information,
    overview,
    audit,
    pain_points: painPoints,
    buying_signals: observedSignals,
    suggested_email_subject: suggestedSubject,
    suggested_email: suggestedEmail,
    suggested_whatsapp: suggestedWhatsapp,
    verification_note: audit
      ? "Derived from live HTTP fetch of the target website."
      : "No website URL supplied — live HTTP inspection was not performed.",
  });
}
