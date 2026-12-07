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

function splitSqlStatements(sqlText) {
  const statements = [];
  let cur = "";
  let inSingle = false;
  let inDollar = false;
  for (let i = 0; i < sqlText.length; i++) {
    const ch = sqlText[i];
    const next = sqlText[i + 1];
    if (!inSingle && ch === "-" && next === "-") {
      while (i < sqlText.length && sqlText[i] !== "\n") i++;
      continue;
    }
    if (!inSingle && ch === "$" && next === "$") {
      inDollar = !inDollar;
      cur += "$$";
      i++;
      continue;
    }
    if (!inDollar && ch === "'") {
      if (inSingle && next === "'") {
        cur += "''";
        i++;
        continue;
      }
      inSingle = !inSingle;
    }
    if (!inSingle && !inDollar && ch === ";") {
      const trimmed = cur.trim();
      if (trimmed) statements.push(trimmed);
      cur = "";
      continue;
    }
    cur += ch;
  }
  const tail = cur.trim();
  if (tail) statements.push(tail);
  return statements;
}

async function execRetry(sql, stmt) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      return await sql.query(stmt);
    } catch (e) {
      const msg = String((e && e.message) || "");
      if (attempt < 4 && (msg.includes("fetch failed") || msg.includes("ECONNRESET") || msg.includes("ETIMEDOUT"))) {
        await new Promise((r) => setTimeout(r, attempt * 600));
        continue;
      }
      throw new Error(`SQL error in "${stmt.slice(0, 100)}...": ${msg}`);
    }
  }
}

async function main() {
  const dbUrl = readDatabaseUrl();
  const sql = neon(dbUrl);
  const filePath = path.join(process.cwd(), "migrations", "20261208_v3_enterprise_platform.sql");
  const sqlText = fs.readFileSync(filePath, "utf8");
  const stmts = splitSqlStatements(sqlText);
  console.log(`Executing ${stmts.length} statements from 20261208_v3_enterprise_platform.sql...`);
  for (let i = 0; i < stmts.length; i++) {
    await execRetry(sql, stmts[i]);
  }

  // Record in schema_migrations if present
  try {
    await execRetry(
      sql,
      `INSERT INTO schema_migrations (version, description)
       VALUES ('20261208_v3_enterprise_platform', 'v3 normalized plans, dual currency PKR/USD, centralized entitlements, workflows, AI agents, integrations, CRM team')
       ON CONFLICT DO NOTHING`
    );
  } catch {}

  const [plans, prices, subs, leads, urls, enrich] = await Promise.all([
    sql.query("SELECT plan_key, name, is_active_offering, is_legacy FROM plans ORDER BY sort_order"),
    sql.query("SELECT plan_key, currency, amount, display_price FROM plan_prices ORDER BY plan_key, currency"),
    sql.query("SELECT plan_key, status, is_legacy, COUNT(*)::int AS cnt FROM customer_subscriptions GROUP BY 1,2,3 ORDER BY 1"),
    sql.query("SELECT COUNT(*)::int AS cnt FROM leads"),
    sql.query("SELECT COUNT(*)::int AS cnt FROM maps_keyword_urls"),
    sql.query("SELECT COUNT(*)::int AS cnt FROM enrichment_items"),
  ]);

  console.log("PLANS:", JSON.stringify(plans));
  console.log("PRICES:", JSON.stringify(prices));
  console.log("BACKFILLED_SUBS:", JSON.stringify(subs));
  console.log("PRESERVED_COUNTS:", { leads: leads[0].cnt, maps_urls: urls[0].cnt, enrichment_items: enrich[0].cnt });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
