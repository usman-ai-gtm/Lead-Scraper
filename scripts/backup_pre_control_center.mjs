import dns from "node:dns";
dns.setDefaultResultOrder("ipv4first");

import fs from "node:fs";
import path from "node:path";
import { neon } from "@neondatabase/serverless";

function readDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) throw new Error(".env.local not found");
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const l of lines) {
    if (l.startsWith("DATABASE_URL=")) {
      return l.slice("DATABASE_URL=".length).trim().replace(/^['"]|['"]$/g, "");
    }
  }
  throw new Error("DATABASE_URL not found in .env.local");
}

async function queryRetry(sql, stmt, params = []) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      return await sql.query(stmt, params);
    } catch (e) {
      const msg = String(e?.message || "");
      if (attempt < 4 && (msg.includes("fetch failed") || msg.includes("ECONNRESET") || msg.includes("ETIMEDOUT"))) {
        await new Promise((r) => setTimeout(r, attempt * 600));
        continue;
      }
      throw e;
    }
  }
}

async function main() {
  const sql = neon(readDatabaseUrl());
  const counts = {};
  const statRows = await queryRetry(
    sql,
    "SELECT relname AS tablename, n_live_tup::int AS approx_rows FROM pg_stat_user_tables WHERE schemaname = 'public' ORDER BY relname"
  );
  const coreTables = [
    "users", "workspaces", "leads", "search_records", "maps_keyword_sessions",
    "maps_keyword_items", "maps_keyword_urls", "enrichment_batches", "enrichment_items",
    "cold_campaigns", "cold_campaign_recipients", "email_accounts", "outreach_records",
    "workspace_profiles", "customer_subscriptions", "plans", "crm_deals"
  ];
  const exactCounts = await Promise.all(
    coreTables.map(async (t) => {
      try {
        const c = await queryRetry(sql, `SELECT COUNT(*)::int AS cnt FROM "${t}"`);
        return [t, c[0]?.cnt ?? 0];
      } catch {
        return [t, -1];
      }
    })
  );
  for (const r of statRows) counts[r.tablename] = r.approx_rows;
  for (const [t, c] of exactCounts) counts[t] = c;

  const users = await queryRetry(
    sql,
    `SELECT id, email, role::text AS role, account_type::text AS account_type, plan::text AS plan,
            status::text AS status, subscription_status::text AS subscription_status, workspace_id
     FROM users ORDER BY id ASC`
  );
  const subs = await queryRetry(sql, "SELECT * FROM customer_subscriptions ORDER BY user_id ASC");
  const plans = await queryRetry(sql, "SELECT plan_key, name, is_active_offering, is_legacy FROM plans ORDER BY sort_order ASC");
  const profiles = await queryRetry(sql, "SELECT workspace_id, business_name, website, country, updated_at FROM workspace_profiles ORDER BY workspace_id ASC");
  const colsCold = await queryRetry(
    sql,
    `SELECT table_name, column_name, data_type FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name IN ('cold_campaigns', 'cold_campaign_recipients', 'email_accounts', 'outreach_records', 'leads', 'email_suppressions', 'workspace_profiles')
     ORDER BY table_name, ordinal_position`
  );

  const snapshot = {
    created_at: new Date().toISOString(),
    table_counts: counts,
    users_summary: users,
    customer_subscriptions: subs,
    plans,
    workspace_profiles_summary: profiles,
    existing_table_columns: colsCold,
  };

  const ts = Date.now();
  const outPath = path.join(process.cwd(), "backups", `pre_control_center_snapshot_${ts}.json`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(snapshot, null, 2));
  console.log("Backup written:", outPath);
  console.log("Total tables:", Object.keys(counts).length);
  console.log("Core counts:", JSON.stringify({
    users: counts.users,
    workspaces: counts.workspaces,
    leads: counts.leads,
    maps_keyword_urls: counts.maps_keyword_urls,
    enrichment_items: counts.enrichment_items,
    cold_campaigns: counts.cold_campaigns,
    email_accounts: counts.email_accounts,
    outreach_records: counts.outreach_records,
    workspace_profiles: counts.workspace_profiles,
  }));
}

main().catch((e) => {
  console.error("Backup failed:", e);
  process.exit(1);
});
