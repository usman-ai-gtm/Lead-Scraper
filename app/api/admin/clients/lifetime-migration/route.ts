import { NextResponse } from "next/server";
import { verifyStrictEnrichmentOwner, getEnrichmentSql } from "@/lib/enrichment-auth";
import { logAccountAudit } from "@/lib/neon-db";
import { ALL_FEATURES_ENABLED, ANNUAL_GMAIL_DAILY_SAFE_CAP } from "@/lib/entitlements";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const auth = await verifyStrictEnrichmentOwner(req);
    if (!auth.ok) {
      return NextResponse.json({ detail: auth.detail || "Forbidden" }, { status: auth.status });
    }

    const sql = getEnrichmentSql();

    const legacyUsers = await sql.query(
      `SELECT id, username, email, full_name, role, account_type, workspace_id,
              status, plan, plan_type, plan_label, custom_duration_value, custom_duration_unit,
              custom_price_usd, max_leads_quota, daily_email_limit, google_maps_enabled,
              features_json, subscription_start, subscription_expires_at, subscription_status,
              subscription_notes, created_at
       FROM users
       WHERE role NOT IN ('ADMIN', 'SUPER_ADMIN')
         AND COALESCE(account_type, '') != 'MASTER_OWNER'
         AND COALESCE(UPPER(plan_type), '') != 'OWNER_LIFETIME'
         AND COALESCE(UPPER(plan), '') != 'OWNER_LIFETIME'
         AND (
           UPPER(COALESCE(plan_type, plan, '')) = 'LIFETIME'
           OR LOWER(COALESCE(custom_duration_unit, '')) = 'lifetime'
         )
       ORDER BY id ASC`
    );

    const nowMs = Date.now();
    const previewAccounts = legacyUsers.map((u: any) => {
      const startIso = u.subscription_start || u.created_at || new Date().toISOString();
      const startMs = Date.parse(startIso) || nowMs;
      const fromActivationExp = new Date(startMs + 365 * 86_400_000).toISOString();
      const fromNowExp = new Date(nowMs + 365 * 86_400_000).toISOString();
      return {
        id: Number(u.id),
        username: u.username,
        email: u.email,
        full_name: u.full_name,
        workspace_id: u.workspace_id,
        status: u.status,
        plan: u.plan,
        plan_type: u.plan_type,
        plan_label: u.plan_label,
        subscription_start: u.subscription_start,
        subscription_expires_at: u.subscription_expires_at,
        proposed_expiry_from_activation: fromActivationExp,
        proposed_expiry_from_now: fromNowExp,
        would_be_expired_if_from_activation: Date.parse(fromActivationExp) <= nowMs,
      };
    });

    const snapshots = await sql
      .query(
        `SELECT id, target_user_id, new_plan, migrated_by_user_id, created_at
         FROM plan_migration_snapshots
         ORDER BY created_at DESC
         LIMIT 50`
      )
      .catch(() => []);

    return NextResponse.json({
      legacy_lifetime_accounts: previewAccounts,
      total_count: previewAccounts.length,
      snapshots,
    });
  } catch (err: any) {
    console.error("[Lifetime Migration GET]", err);
    return NextResponse.json({ detail: err?.message || "Failed to inspect legacy accounts" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const auth = await verifyStrictEnrichmentOwner(req);
    if (!auth.ok || !auth.ownerUser) {
      return NextResponse.json({ detail: auth.detail || "Forbidden" }, { status: auth.status });
    }

    const body = await req.json().catch(() => ({}));
    if (String(body.confirm_phrase || "").trim() !== "MIGRATE_TO_ANNUAL") {
      return NextResponse.json(
        { detail: 'Confirmation phrase "MIGRATE_TO_ANNUAL" is required before modifying legacy customer contracts.' },
        { status: 400 }
      );
    }

    const userIds = Array.isArray(body.user_ids)
      ? body.user_ids.map((n: any) => Math.floor(Number(n))).filter((n: number) => Number.isFinite(n) && n > 0)
      : [];
    if (userIds.length === 0) {
      return NextResponse.json({ detail: "Select at least one legacy Lifetime customer ID to migrate." }, { status: 400 });
    }

    const expiryMode: "FROM_NOW" | "FROM_ACTIVATION" =
      String(body.expiry_mode || "FROM_NOW").toUpperCase() === "FROM_ACTIVATION" ? "FROM_ACTIVATION" : "FROM_NOW";
    const notes = body.notes ? String(body.notes).trim() : null;

    const sql = getEnrichmentSql();

    const targets = await sql.query(
      `SELECT id, username, email, full_name, role, account_type, workspace_id,
              status, plan, plan_type, plan_label, custom_duration_value, custom_duration_unit,
              custom_price_usd, max_leads_quota, daily_email_limit, google_maps_enabled,
              features_json, subscription_start, subscription_expires_at, subscription_status
       FROM users
       WHERE id = ANY($1::int4[])
         AND role NOT IN ('ADMIN', 'SUPER_ADMIN')
         AND COALESCE(account_type, '') != 'MASTER_OWNER'
         AND COALESCE(UPPER(plan_type), '') != 'OWNER_LIFETIME'
         AND COALESCE(UPPER(plan), '') != 'OWNER_LIFETIME'
         AND (
           UPPER(COALESCE(plan_type, plan, '')) = 'LIFETIME'
           OR LOWER(COALESCE(custom_duration_unit, '')) = 'lifetime'
         )`,
      [userIds]
    );

    if (!targets || targets.length === 0) {
      return NextResponse.json(
        { detail: "No eligible legacy Lifetime customer accounts matched the supplied IDs." },
        { status: 404 }
      );
    }

    const snapshotKey = `MIG-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const snapshotIds: number[] = [];
    const migrated: any[] = [];
    const featuresStr = JSON.stringify(ALL_FEATURES_ENABLED);

    for (const target of targets) {
      const tid = Number(target.id);
      // Persist per-user snapshot BEFORE altering any user record
      const snapRes = await sql.query(
        `INSERT INTO plan_migration_snapshots (
           target_user_id, previous_record, new_plan, migrated_by_user_id
         ) VALUES ($1::int4, $2::jsonb, $3, $4::int4)
         RETURNING id`,
        [
          tid,
          JSON.stringify({ ...target, snapshot_key: snapshotKey, expiry_mode: expiryMode }),
          "ANNUAL",
          Number(auth.ownerUser.id || 2),
        ]
      );
      if (snapRes?.[0]?.id) {
        snapshotIds.push(Number(snapRes[0].id));
      }

      const startBase = target.subscription_start ? new Date(target.subscription_start) : new Date();
      const targetExpiry =
        expiryMode === "FROM_ACTIVATION"
          ? new Date(startBase.getTime() + 365 * 86_400_000)
          : new Date(Date.now() + 365 * 86_400_000);
      const isAlreadyExpired = targetExpiry.getTime() <= Date.now();
      const nextStatus = isAlreadyExpired ? "EXPIRED" : "ACTIVE";
      const nextActiveFlag = isAlreadyExpired ? 0 : 1;

      const updatedRows = await sql.query(
        `UPDATE users
         SET plan = 'ANNUAL',
             plan_type = 'ANNUAL',
             plan_label = 'Annual Pro ($100 / Year)',
             custom_duration_value = 1,
             custom_duration_unit = 'years',
             custom_price_usd = COALESCE(custom_price_usd, 100),
             suggested_price_usd = 100,
             daily_email_limit = COALESCE(daily_email_limit, $1),
             google_maps_enabled = TRUE,
             features_json = COALESCE(features_json, $2::jsonb),
             subscription_expires_at = $3::timestamptz,
             status = $4::text,
             active = $5::int4,
             is_active = $5::int4,
             subscription_status = $4::varchar,
             subscription_notes = COALESCE($6::text, subscription_notes),
             updated_at = NOW()::text
         WHERE id = $7::int4
         RETURNING id, username, email, plan, plan_type, plan_label, status, subscription_start, subscription_expires_at`,
        [
          ANNUAL_GMAIL_DAILY_SAFE_CAP,
          featuresStr,
          targetExpiry.toISOString(),
          nextStatus,
          nextActiveFlag,
          notes || `Migrated from legacy Lifetime to $100/Year Annual Pro (Snapshot ${snapshotKey})`,
          tid,
        ]
      );

      if (updatedRows?.[0]) {
        migrated.push(updatedRows[0]);
        await logAccountAudit({
          adminId: Number(auth.ownerUser.id || 2),
          adminEmail: String(auth.ownerUser.email || auth.ownerUser.username || "master_owner"),
          clientId: tid,
          clientEmail: target.email || target.username,
          workspaceId: Number(target.workspace_id || 1),
          action: "LEGACY_LIFETIME_MIGRATED_TO_ANNUAL",
          details: {
            snapshot_key: snapshotKey,
            snapshot_id: snapRes?.[0]?.id || null,
            expiry_mode: expiryMode,
            previous_plan: target.plan_type || target.plan,
            new_plan: "ANNUAL",
            new_expires_at: targetExpiry.toISOString(),
            resulting_status: nextStatus,
          },
        }).catch(() => {});
      }
    }

    return NextResponse.json({
      status: "success",
      snapshot_key: snapshotKey,
      snapshot_ids: snapshotIds,
      expiry_mode: expiryMode,
      migrated_count: migrated.length,
      migrated_accounts: migrated,
    });
  } catch (err: any) {
    console.error("[Lifetime Migration POST]", err);
    return NextResponse.json({ detail: err?.message || "Failed to migrate legacy accounts" }, { status: 500 });
  }
}
