import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { verifyWorkspaceToolOrOwnerAccess, getEnrichmentSql } from "@/lib/enrichment-auth";
import { executeTransactionalCutToGoogleSheet } from "@/lib/google-sheets-mail-merge";
import { logAccountAudit } from "@/lib/neon-db";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 30;

export async function POST(req: Request) {
  noStore();
  const auth = await verifyWorkspaceToolOrOwnerAccess(req, "google_sheets_mail_merge", "google_sheets_mail_merge");
  if (!auth.ok || !auth.ownerUser) {
    return NextResponse.json({ detail: auth.detail || "Forbidden" }, { status: auth.status });
  }

  const sql = getEnrichmentSql();
  const body = await req.json().catch(() => ({}));
  const workspaceId = Number(auth.ownerUser.workspace_id || 5);
  const ownerId = Number(auth.ownerUser.id);

  try {
    const result = await executeTransactionalCutToGoogleSheet(sql, {
      workspaceId,
      actorUserId: ownerId,
      requestedCount: body.requested_count ? Number(body.requested_count) : undefined,
      idempotencyKey: body.idempotency_key ? String(body.idempotency_key) : undefined,
    });

    await logAccountAudit({
      adminId: ownerId,
      adminEmail: auth.ownerUser.email,
      clientId: ownerId,
      workspaceId,
      action: "MAIL_MERGE_SHEET_CUT_TRANSFER",
      details: {
        transferred: result.transferred_count,
        skipped_duplicates: result.skipped_duplicate_count,
        sheet_range: result.sheet_range,
      },
    }).catch(() => {});

    return NextResponse.json({ status: "transferred", ...result });
  } catch (err: any) {
    return NextResponse.json({ detail: err?.message || "Sheet CUT transfer failed" }, { status: 400 });
  }
}
