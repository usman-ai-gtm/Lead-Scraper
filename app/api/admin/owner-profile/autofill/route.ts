import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { verifyStrictMasterOwner } from "@/lib/maps-research-auth";
import { getNeonSql, isNeonConfigured, logAccountAudit } from "@/lib/neon-db";
import {
  assertVerifiedMasterOwnerOnly,
  previewOwnerProfileAutoFill,
  confirmAndSaveOwnerProfile,
} from "@/lib/owner-profile-autofill";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  }
  const strictCheck = assertVerifiedMasterOwnerOnly(auth.ownerUser);
  if (!strictCheck.ok) {
    return NextResponse.json({ detail: strictCheck.detail }, { status: strictCheck.status });
  }

  const sql = isNeonConfigured() ? getNeonSql() : null;
  const ownerWs = Number(auth.ownerUser.workspace_id || 5);
  const existing = sql
    ? await sql
        .query("SELECT * FROM workspace_profiles WHERE workspace_id = $1 LIMIT 1", [ownerWs])
        .catch(() => [])
    : [];

  return NextResponse.json({
    authorized_master_owner: true,
    owner_user_id: auth.ownerUser.id,
    owner_workspace_id: ownerWs,
    profile: existing?.[0] || null,
  });
}

export async function POST(req: Request) {
  noStore();
  const auth = await verifyStrictMasterOwner(req);
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status });
  }
  const strictCheck = assertVerifiedMasterOwnerOnly(auth.ownerUser);
  if (!strictCheck.ok) {
    return NextResponse.json({ detail: strictCheck.detail }, { status: strictCheck.status });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable." }, { status: 503 });
  }

  const sql = getNeonSql()!;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "preview").toLowerCase();

  try {
    if (action === "preview") {
      const preview = await previewOwnerProfileAutoFill(sql, auth.ownerUser, {
        websiteUrl: typeof body.website_url === "string" ? body.website_url : undefined,
        skipLiveFetch: Boolean(body.skip_live_fetch),
      });

      await logAccountAudit({
        adminId: auth.ownerUser.id,
        adminEmail: auth.ownerUser.email,
        clientId: auth.ownerUser.id,
        workspaceId: Number(auth.ownerUser.workspace_id || 5),
        action: "OWNER_PROFILE_AUTOFILL_PREVIEWED",
        details: {
          sources_count: preview.sources.length,
          missing_count: preview.missing_or_unverified_fields.length,
        },
      }).catch(() => {});

      return NextResponse.json({ status: "preview_ready", ...preview });
    }

    if (action === "confirm_save") {
      if (body.confirm_save !== true) {
        return NextResponse.json(
          { detail: "confirm_save: true is required after Owner review." },
          { status: 400 }
        );
      }

      const saved = await confirmAndSaveOwnerProfile(
        sql,
        auth.ownerUser,
        { ...(body.profile || body), confirm_save: true },
        Array.isArray(body.sources) ? body.sources : []
      );

      await logAccountAudit({
        adminId: auth.ownerUser.id,
        adminEmail: auth.ownerUser.email,
        clientId: auth.ownerUser.id,
        workspaceId: Number(auth.ownerUser.workspace_id || 5),
        action: "OWNER_PROFILE_AUTOFILL_SAVED",
        details: {
          workspace_id: Number(auth.ownerUser.workspace_id || 5),
          business_name: saved.profile?.business_name,
          is_owner_profile: true,
        },
      }).catch(() => {});

      return NextResponse.json({ status: "saved", ...saved });
    }

    return NextResponse.json({ detail: `Unsupported action "${action}". Use preview or confirm_save.` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ detail: err?.message || "Owner Business Profile auto-fill failed" }, { status: 400 });
  }
}
