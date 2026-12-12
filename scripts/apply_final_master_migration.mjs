import dns from "node:dns";
dns.setDefaultResultOrder("ipv4first");

import fs from "node:fs";
import path from "node:path";
import { neon } from "@neondatabase/serverless";

function readDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.join(process.cwd(), ".env.local");
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const l of lines) {
    if (l.startsWith("DATABASE_URL=")) {
      return l.slice("DATABASE_URL=".length).trim().replace(/^['"]|['"]$/g, "");
    }
  }
  throw new Error("DATABASE_URL missing");
}

function splitSqlStatements(sqlText) {
  const stmts = [];
  let cur = "";
  let inSingle = false;
  for (let i = 0; i < sqlText.length; i++) {
    const ch = sqlText[i];
    const next = sqlText[i + 1];
    if (ch === "'" && sqlText[i - 1] !== "\\") {
      inSingle = !inSingle;
      cur += ch;
      continue;
    }
    if (!inSingle && ch === "-" && next === "-") {
      while (i < sqlText.length && sqlText[i] !== "\n") i++;
      continue;
    }
    if (!inSingle && ch === ";") {
      if (cur.trim()) stmts.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) stmts.push(cur.trim());
  return stmts;
}

async function main() {
  const sql = neon(readDatabaseUrl());
  const migrationSql = fs.readFileSync(
    path.join(process.cwd(), "migrations", "20261212_final_master_hardening.sql"),
    "utf8"
  );
  const statements = splitSqlStatements(migrationSql);
  console.log(`Executing ${statements.length} DDL/seed statements...`);
  for (const s of statements) {
    await sql.query(s);
  }
  console.log("Additive DDL applied cleanly.");

  // Controlled Non-Destructive Migration of existing Paid / Legacy Clients -> Starter Monthly ($9/mo)
  const legacyClients = await sql.query(
    `SELECT u.id, u.email, u.username, u.workspace_id, u.role::text AS role, u.account_type::text AS account_type,
            u.plan::text AS plan, u.plan_type::text AS plan_type, u.status::text AS status,
            u.subscription_status::text AS subscription_status, u.subscription_expires_at,
            u.custom_duration_unit, cs.plan_key AS sub_plan_key, cs.billing_currency, cs.billing_amount,
            cs.billing_interval, cs.status AS sub_status, cs.is_legacy, cs.legacy_plan_code, cs.expires_at AS sub_expires_at
     FROM users u
     LEFT JOIN customer_subscriptions cs ON cs.user_id = u.id
     WHERE UPPER(COALESCE(u.role::text, '')) != 'SUPER_ADMIN'
       AND UPPER(COALESCE(u.account_type::text, '')) != 'MASTER_OWNER'
       AND UPPER(COALESCE(u.plan::text, '')) != 'OWNER_LIFETIME'
       AND UPPER(COALESCE(u.account_type::text, '')) != 'FREE_PREVIEW'
       AND UPPER(COALESCE(u.plan::text, '')) != 'FREE_PREVIEW'
       AND (
         COALESCE(cs.is_legacy, FALSE) = TRUE
         OR UPPER(COALESCE(cs.plan_key, u.plan::text, '')) IN ('BASIC', 'LIFETIME', 'CUSTOM', 'ANNUAL', 'LEGACY_BASIC', 'LEGACY_LIFETIME', 'LEGACY_CUSTOM')
       )
     ORDER BY u.id ASC`
  );

  console.log(`Found ${legacyClients.length} legacy/paid non-owner client accounts to migrate to Starter ($9/mo):`);
  for (const c of legacyClients) {
    const prevPlanKey = String(c.sub_plan_key || c.plan || "LEGACY_BASIC");
    const userStatus = String(c.status || "ACTIVE").toUpperCase();
    const isActiveStatus = userStatus === "ACTIVE";
    const existingExpires = c.sub_expires_at || c.subscription_expires_at || null;
    // Preserve exact expiry if present; only give null-expiry active legacy clients a clean 30-day starter cycle
    const targetExpiresAt = existingExpires
      ? new Date(existingExpires).toISOString()
      : isActiveStatus
      ? new Date(Date.now() + 30 * 86400 * 1000).toISOString()
      : null;

    const alreadyMigrated = await sql.query(
      `SELECT id FROM legacy_migration_logs WHERE user_id = $1 AND target_plan_key = 'STARTER' AND notes LIKE 'Controlled SaaS Final Migration%' LIMIT 1`,
      [c.id]
    );
    if (alreadyMigrated.length > 0) {
      console.log(`  Skip #${c.id} (${c.email}) - already recorded in legacy_migration_logs`);
      continue;
    }

    await sql.query(
      `INSERT INTO legacy_migration_logs (user_id, previous_legacy_plan, target_plan_key, billing_currency, actor_user_id, notes, snapshot_json)
       VALUES ($1, $2, 'STARTER', 'USD', 2, $3, $4::jsonb)`,
      [
        c.id,
        prevPlanKey,
        `Controlled SaaS Final Migration from ${prevPlanKey} to STARTER ($9/mo USD) without silent billing`,
        JSON.stringify(c),
      ]
    );

    await sql.query(
      `INSERT INTO customer_subscriptions (user_id, workspace_id, plan_key, billing_currency, billing_amount, billing_interval, status, is_legacy, legacy_plan_code, expires_at, activated_at, activated_by_user_id, notes)
       VALUES ($1, $2, 'STARTER', 'USD', 9.00, 'monthly', $3, FALSE, $4, $5, NOW(), 2, $6)
       ON CONFLICT (user_id) DO UPDATE SET
         plan_key = 'STARTER',
         billing_currency = 'USD',
         billing_amount = 9.00,
         billing_interval = 'monthly',
         status = EXCLUDED.status,
         is_legacy = FALSE,
         legacy_plan_code = EXCLUDED.legacy_plan_code,
         expires_at = EXCLUDED.expires_at,
         notes = EXCLUDED.notes,
         updated_at = NOW()`,
      [
        c.id,
        Number(c.workspace_id) || 1,
        userStatus,
        prevPlanKey,
        targetExpiresAt,
        `Migrated from ${prevPlanKey} -> Starter ($9/mo)`,
      ]
    );

    await sql.query(
      `UPDATE users
       SET plan = 'STARTER',
           plan_type = 'STARTER',
           plan_label = 'Starter ($9/mo)',
           custom_duration_unit = CASE WHEN LOWER(COALESCE(custom_duration_unit, '')) = 'lifetime' THEN 'months' ELSE custom_duration_unit END,
           subscription_expires_at = COALESCE(subscription_expires_at, $2::timestamptz),
           updated_at = NOW()
       WHERE id = $1`,
      [c.id, targetExpiresAt]
    );

    await sql.query(
      `INSERT INTO subscription_history (user_id, workspace_id, previous_plan_key, new_plan_key, billing_currency, billing_amount, action, reason, actor_user_id, metadata_json)
       VALUES ($1, $2, $3, 'STARTER', 'USD', 9.00, 'CONTROLLED_STARTER_MIGRATION', $4, 2, $5::jsonb)`,
      [
        c.id,
        Number(c.workspace_id) || 1,
        prevPlanKey,
        `Controlled migration from ${prevPlanKey} to Starter monthly ($9/mo); no charge applied`,
        JSON.stringify({ preserved_expires_at: targetExpiresAt, previous_status: userStatus }),
      ]
    );

    console.log(`  Migrated #${c.id} (${c.email}) [${prevPlanKey} / ${userStatus}] -> STARTER ($9/mo) expires=${targetExpiresAt || "none"}`);
  }

  // Also log Master Owner workspace_profile state (owner workspace_id = 5)
  const ownerWs = await sql.query("SELECT workspace_id, business_name, website FROM workspace_profiles WHERE workspace_id = 5 LIMIT 1");
  console.log("Current Master Owner workspace_profile (ws=5):", JSON.stringify(ownerWs));
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
