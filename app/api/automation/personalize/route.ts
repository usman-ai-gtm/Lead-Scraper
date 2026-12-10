import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import crypto from "node:crypto";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import {
  generateVerifiedSequenceSteps,
  ProspectEvidenceInput,
  SenderBusinessContext,
} from "@/lib/personalized-email-v2";
import { getIsolatedSenderProfileForWorkspace } from "@/lib/owner-profile-autofill";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function POST(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "ai_personalization", { routePath: "/api/automation/personalize" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }

  const wsId = gate.access.workspaceId;
  const userId = gate.access.userId;
  const user = getCurrentUserFromRequest(req);
  const body = await req.json().catch(() => ({}));
  const sql = isNeonConfigured() ? getNeonSql() : null;

  // Strictly isolated sender profile (never leaks Master Owner profile to customers!)
  const prof = body.sender_override || (sql ? await getIsolatedSenderProfileForWorkspace(sql, wsId, user) : null);
  const senderCtx: SenderBusinessContext = {
    businessName: String(prof?.business_name || "Our B2B Team"),
    senderName: String(prof?.sender_name || user?.full_name || "Team"),
    senderRole: String(prof?.sender_role || "Growth Team"),
    offerSummary: String(
      prof?.offer_summary || prof?.products_services || "structured lead workflows and client follow-up"
    ),
    painPointsSolved: String(prof?.pain_points_solved || ""),
    caseStudiesProof: prof?.case_studies_proof ? String(prof.case_studies_proof) : undefined,
  };

  let prospect: ProspectEvidenceInput = {
    leadId: body.lead_id ? Number(body.lead_id) : undefined,
    businessName: String(body.business_name || "").trim(),
    website: body.website || null,
    domain: body.domain || null,
    city: body.city || null,
    country: body.country || null,
    recipientEmail: body.recipient_email || null,
    metaTitle: body.meta_title || null,
    metaDescription: body.meta_description || null,
    homepageSnippet: body.homepage_snippet || null,
    contactPageUrl: body.contact_page_url || null,
    reviewSummary: body.review_summary || null,
    reviewSourceUrl: body.review_source_url || null,
    reviewNegativeCount: Number(body.review_negative_count || 0),
    reviewThemes: Array.isArray(body.review_themes) ? body.review_themes : [],
    reviewEvidence: Array.isArray(body.review_evidence) ? body.review_evidence : [],
    explicitEvidence: Array.isArray(body.explicit_evidence) ? body.explicit_evidence : undefined,
  };

  if (prospect.leadId && sql) {
    const rows = await sql.query(
      "SELECT * FROM leads WHERE id = $1 AND workspace_id = $2 LIMIT 1",
      [prospect.leadId, wsId]
    );
    const l = rows?.[0];
    if (!l) return NextResponse.json({ detail: "Lead not found in workspace" }, { status: 404 });
    const ed = typeof l.enrichment_data === "object" && l.enrichment_data ? l.enrichment_data : {};
    prospect = {
      leadId: Number(l.id),
      businessName: l.business_name,
      website: l.website,
      domain: l.domain,
      city: l.city,
      country: l.country,
      recipientEmail: l.email,
      metaTitle: prospect.metaTitle || ed.meta_title || null,
      metaDescription: prospect.metaDescription || ed.meta_description || null,
      homepageSnippet: prospect.homepageSnippet || ed.homepage_snippet || l.snippet || null,
      contactPageUrl: prospect.contactPageUrl || ed.contact_page_url || null,
      reviewNegativeCount: prospect.reviewNegativeCount || Number(ed.review_negative_count || 0),
      reviewThemes: prospect.reviewThemes?.length ? prospect.reviewThemes : ed.review_themes || [],
      reviewEvidence: prospect.reviewEvidence?.length ? prospect.reviewEvidence : ed.review_evidence || [],
      explicitEvidence: prospect.explicitEvidence,
    };
  }

  if (!prospect.businessName) {
    return NextResponse.json({ detail: "business_name or valid lead_id required" }, { status: 400 });
  }

  const gen = generateVerifiedSequenceSteps({
    prospect,
    sender: senderCtx,
    variantSeed: Number(body.variant_seed || prospect.leadId || 1),
    steps: Array.isArray(body.steps) ? body.steps : [1, 2, 3, 4],
  });

  // Optionally persist generated drafts & internal evidence records cleanly
  if (sql && body.persist !== false) {
    if (gen.status === "GENERATION_NEEDS_EVIDENCE") {
      const draftId = `draft_${crypto.randomBytes(6).toString("hex")}`;
      await sql
        .query(
          `INSERT INTO personalized_email_drafts (
            id, workspace_id, user_id, run_id, lead_id, business_name, recipient_email,
            step_number, step_day, thread_mode, generation_status, approval_status, validation_flags_json
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,1,1,'NEW_THREAD','GENERATION_NEEDS_EVIDENCE','PENDING_APPROVAL',$8::jsonb)`,
          [
            draftId,
            wsId,
            userId,
            typeof body.run_id === "string" ? body.run_id : null,
            prospect.leadId ?? null,
            prospect.businessName,
            prospect.recipientEmail ?? null,
            JSON.stringify([gen.reason || "Insufficient business evidence"]),
          ]
        )
        .catch(() => {});
    } else {
      for (const step of gen.steps) {
        const draftId = `draft_${crypto.randomBytes(6).toString("hex")}`;
        await sql
          .query(
            `INSERT INTO personalized_email_drafts (
              id, workspace_id, user_id, run_id, lead_id, business_name, recipient_email,
              step_number, step_day, thread_mode, subject, plain_text_body, word_count,
              flesch_kincaid_grade, generation_status, approval_status,
              layer1_observation, layer2_problem_interpretation, layer3_proposed_value, layer3_soft_cta,
              confidence_level, fingerprint_hash, validation_flags_json, evidence_summary_json
            ) VALUES (
              $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'PENDING_APPROVAL',
              $16,$17,$18,$19,$20,$21,$22::jsonb,$23::jsonb
            )`,
            [
              draftId,
              wsId,
              userId,
              typeof body.run_id === "string" ? body.run_id : null,
              prospect.leadId ?? null,
              prospect.businessName,
              prospect.recipientEmail ?? null,
              step.stepNumber,
              step.stepDay,
              step.threadMode,
              step.subject,
              step.plainTextBody,
              step.wordCount,
              step.fleschKincaidGrade,
              step.generationStatus,
              step.layer1Observation,
              step.layer2ProblemInterpretation,
              step.layer3ProposedValue,
              step.layer3SoftCta,
              step.confidenceLevel,
              step.fingerprintHash,
              JSON.stringify(step.validationErrors),
              JSON.stringify(step.evidences),
            ]
          )
          .catch(() => {});

        if (step.stepNumber === 1) {
          for (const ev of step.evidences) {
            await sql
              .query(
                `INSERT INTO email_personalization_evidences (
                  workspace_id, draft_id, lead_id, business_name, source_url, source_type,
                  observation, evidence_text, problem_interpretation, proposed_value
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
                [
                  wsId,
                  draftId,
                  prospect.leadId ?? null,
                  prospect.businessName,
                  ev.sourceUrl,
                  ev.sourceType,
                  ev.observation,
                  ev.evidenceText,
                  ev.problemInterpretation,
                  ev.proposedValue,
                ]
              )
              .catch(() => {});
          }
        }
      }
    }
  }

  return NextResponse.json(gen);
}
