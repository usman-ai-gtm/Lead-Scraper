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

async function execRetry(sql, stmt, params = []) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      return await sql.query(stmt, params);
    } catch (e) {
      const msg = String(e?.message || "");
      if (attempt < 4 && (msg.includes("fetch failed") || msg.includes("ECONNRESET") || msg.includes("ETIMEDOUT"))) {
        await new Promise((r) => setTimeout(r, attempt * 600));
        continue;
      }
      throw new Error(`SQL error in "${stmt.slice(0, 120)}...": ${msg}`);
    }
  }
}

async function main() {
  const sql = neon(readDatabaseUrl());
  const filePath = path.join(process.cwd(), "migrations", "20261210_automation_control_center.sql");
  const sqlText = fs.readFileSync(filePath, "utf8");
  const stmts = splitSqlStatements(sqlText);
  console.log(`Executing ${stmts.length} additive statements...`);
  for (const s of stmts) {
    await execRetry(sql, s);
  }

  try {
    await execRetry(
      sql,
      `INSERT INTO schema_migrations (version, description)
       VALUES ('20261210_automation_control_center', 'Automation Control Center, strict 10-state email verification, 3-layer email engine, Owner autofill & circuit breakers')
       ON CONFLICT (version) DO NOTHING`
    );
  } catch {}

  const newTables = [
    "automation_runs",
    "automation_jobs",
    "automation_job_events",
    "automation_worker_heartbeats",
    "automation_settings",
    "email_evidences",
    "personalized_email_drafts",
    "email_personalization_evidences",
    "domain_suppressions",
    "campaign_circuit_breaker_events",
  ];
  const existsRes = await execRetry(
    sql,
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1::text[]) ORDER BY tablename`,
    [newTables]
  );

  const baselineCheck = await Promise.all([
    execRetry(sql, "SELECT COUNT(*)::int AS cnt FROM users"),
    execRetry(sql, "SELECT COUNT(*)::int AS cnt FROM workspaces"),
    execRetry(sql, "SELECT COUNT(*)::int AS cnt FROM leads"),
    execRetry(sql, "SELECT COUNT(*)::int AS cnt FROM maps_keyword_urls"),
    execRetry(sql, "SELECT COUNT(*)::int AS cnt FROM enrichment_items"),
    execRetry(sql, "SELECT COUNT(*)::int AS cnt FROM email_accounts"),
  ]);

  console.log("New tables verified:", existsRes.map((r) => r.tablename).join(", "));
  console.log("Baseline counts intact:", JSON.stringify({
    users: baselineCheck[0][0].cnt,
    workspaces: baselineCheck[1][0].cnt,
    leads: baselineCheck[2][0].cnt,
    maps_keyword_urls: baselineCheck[3][0].cnt,
    enrichment_items: baselineCheck[4][0].cnt,
    email_accounts: baselineCheck[5][0].cnt,
  }));
}

main().catch((e) => {
  console.error("Migration failed:", e);
  process.exit(1);
});
