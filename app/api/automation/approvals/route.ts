import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getNeonSql, isNeonConfigured, logAccountAudit } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { isMasterOwnerUser } from "@/lib/private-features";
import { validateEmailCopyAgainstBlueprint, countWords } from "@/lib/personalized-email-v2";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "workflow_builder", { routePath: "/api/automation/approvals" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ drafts: [], campaigns: [], settings: null });
  }
  const sql = getNeonSql()!;
  const wsId = gate.access.workspaceId;
  const [drafts, campaigns, settingsRows] = await Promise.all([
    sql.query(
      `SELECT d.*,
              (SELECT json_agg(e) FROM email_personalization_evidences e WHERE e.draft_id = d.id) AS evidence_records
       FROM personalized_email_drafts d
       WHERE d.workspace_id = $1
       ORDER BY d.created_at DESC LIMIT 80`,
      [wsId]
    ),
    sql.query("SELECT * FROM cold_campaigns WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 30", [wsId]),
    sql.query("SELECT * FROM automation_settings WHERE workspace_id = $1 LIMIT 1", [wsId]),
  ]);
  return NextResponse.json({ drafts, campaigns, settings: settingsRows?.[0] || null });
}

export async function POST(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "workflow_builder", { routePath: "/api/automation/approvals" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const sql = getNeonSql()!;
  const wsId = gate.access.workspaceId;
  const userId = gate.access.userId;
  const user = getCurrentUserFromRequest(req);
  const isOwner = user ? isMasterOwnerUser(user) : false;

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").toLowerCase();

  if (action === "approve_draft" || action === "edit_draft" || action === "reject_draft") {
    const draftId = String(body.draft_id || "").trim();
    if (!draftId) return NextResponse.json({ detail: "draft_id required" }, { status: 400 });

    const existingRows = await sql.query(
      "SELECT * FROM personalized_email_drafts WHERE id = $1 AND workspace_id = $2 LIMIT 1",
      [draftId, wsId]
    );
    const existing = existingRows?.[0];
    if (!existing) return NextResponse.json({ detail: "Draft not found in workspace" }, { status: 404 });

    if (action === "reject_draft") {
      await sql.query(
        "UPDATE personalized_email_drafts SET approval_status = 'REJECTED', updated_at = NOW() WHERE id = $1",
        [draftId]
      );
      return NextResponse.json({ status: "rejected", draft_id: draftId });
    }

    const nextSubject = typeof body.subject === "string" ? body.subject.trim() : existing.subject || "";
    const nextBody = typeof body.plain_text_body === "string" ? body.plain_text_body.trim() : existing.plain_text_body || "";

    if (existing.generation_status === "GENERATION_NEEDS_EVIDENCE" && action === "approve_draft") {
      return NextResponse.json(
        { detail: "Draft is flagged GENERATION_NEEDS_EVIDENCE; edit with verified copy before approving." },
        { status: 400 }
      );
    }

    const validationErrs = validateEmailCopyAgainstBlueprint({
      stepNumber: (Number(existing.step_number || 1) as 1 | 2 | 3 | 4),
      subject: nextSubject,
      body: nextBody,
    });
    if (validationErrs.length > 0) {
      return NextResponse.json(
        { detail: `Draft failed Blueprint copywriting check: ${validationErrs.join("; ")}`, validation_errors: validationErrs },
        { status: 400 }
      );
    }

    const approvalStatus = action === "edit_draft" ? "EDITED_AND_APPROVED" : "APPROVED";
    await sql.query(
      `UPDATE personalized_email_drafts
       SET subject = $2,
           plain_text_body = $3,
           word_count = $4,
           generation_status = 'READY',
           approval_status = $5,
           approved_by_user_id = $6,
           approved_at = NOW(),
           validation_flags_json = '[]'::jsonb,
           updated_at = NOW()
       WHERE id = $1`,
      [draftId, nextSubject, nextBody, countWords(nextBody), approvalStatus, userId]
    );

    // Sync approved copy to any pending cold_campaign_recipients linked to this draft
    await sql
      .query(
        `UPDATE cold_campaign_recipients
         SET subject = $1, message = $2, updated_at = NOW()
         WHERE personalized_draft_id = $3 AND workspace_id = $4 AND status IN ('Draft','Ready','Queued')`,
        [nextSubject, nextBody, draftId, wsId]
      )
      .catch(() => {});

    return NextResponse.json({ status: "approved", draft_id: draftId, approval_status: approvalStatus });
  }

  if (action === "approve_campaign") {
    const campaignId = Number(body.campaign_id || 0);
    if (!campaignId) return NextResponse.json({ detail: "campaign_id required" }, { status: 400 });
    const res = await sql.query(
      `UPDATE cold_campaigns
       SET approval_status = 'APPROVED',
           approved_by_user_id = $3,
           approved_at = NOW(),
           updated_at = NOW()
       WHERE id = $1 AND workspace_id = $2
       RETURNING *`,
      [campaignId, wsId, userId]
    );
    if (!res?.[0]) return NextResponse.json({ detail: "Campaign not found" }, { status: 404 });
    return NextResponse.json({ status: "campaign_approved", campaign: res[0] });
  }

  if (action === "update_settings") {
    // Only verified Master Owner may override strict role-based email exclusion or raise concurrency > 2
    if (body.allow_role_based_emails !== undefined && !isOwner) {
      return NextResponse.json(
        { detail: "Only the verified Master Owner may alter strict role-based email policy." },
        { status: 403 }
      );
    }
    const maxConc = isOwner
      ? Math.max(1, Math.min(5, Number(body.max_concurrency || 2)))
      : Math.max(1, Math.min(2, Number(body.max_concurrency || 2)));
    const batchSize = Math.max(1, Math.min(50, Number(body.default_batch_size || 10)));
    const allowRole = isOwner ? Boolean(body.allow_role_based_emails) : false;

    await sql.query(
      `INSERT INTO automation_settings (
        workspace_id, max_concurrency, default_batch_size, allow_role_based_emails,
        role_email_policy_note, role_email_policy_updated_by, role_email_policy_updated_at,
        auto_stop_domain_on_reply, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,NOW(),$7,NOW())
      ON CONFLICT (workspace_id) DO UPDATE SET
        max_concurrency = EXCLUDED.max_concurrency,
        default_batch_size = EXCLUDED.default_batch_size,
        allow_role_based_emails = CASE WHEN $8::boolean = TRUE THEN EXCLUDED.allow_role_based_emails ELSE automation_settings.allow_role_based_emails END,
        role_email_policy_note = COALESCE(EXCLUDED.role_email_policy_note, automation_settings.role_email_policy_note),
        role_email_policy_updated_by = CASE WHEN $8::boolean = TRUE THEN EXCLUDED.role_email_policy_updated_by ELSE automation_settings.role_email_policy_updated_by END,
        role_email_policy_updated_at = CASE WHEN $8::boolean = TRUE THEN NOW() ELSE automation_settings.role_email_policy_updated_at END,
        auto_stop_domain_on_reply = EXCLUDED.auto_stop_domain_on_reply,
        updated_at = NOW()`,
      [
        wsId,
        maxConc,
        batchSize,
        allowRole,
        typeof body.role_email_policy_note === "string" ? body.role_email_policy_note.slice(0, 300) : null,
        userId,
        Boolean(body.auto_stop_domain_on_reply),
        isOwner,
      ]
    );

    if (isOwner && body.allow_role_based_emails !== undefined) {
      await logAccountAudit({
        adminId: userId,
        adminEmail: user?.email || "owner",
        clientId: userId,
        workspaceId: wsId,
        action: "AUTOMATION_ROLE_EMAIL_POLICY_UPDATED",
        details: { allow_role_based_emails: allowRole },
      }).catch(() => {});
    }

    const updated = await sql.query("SELECT * FROM automation_settings WHERE workspace_id = $1 LIMIT 1", [wsId]);
    return NextResponse.json({ status: "settings_saved", settings: updated?.[0] });
  }

  return NextResponse.json({ detail: `Unsupported action "${action}".` }, { status: 400 });
}
