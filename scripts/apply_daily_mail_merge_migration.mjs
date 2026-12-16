import dns from "node:dns";
dns.setDefaultResultOrder("ipv4first");

import fs from "node:fs";
import path from "node:path";
import { neon } from "@neondatabase/serverless";

function readDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  for (const fn of [".env.local", ".env"]) {
    const envPath = path.join(process.cwd(), fn);
    if (!fs.existsSync(envPath)) continue;
    for (const l of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      if (l.startsWith("DATABASE_URL=")) {
        return l.slice("DATABASE_URL=".length).trim().replace(/^['"]|['"]$/g, "");
      }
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
    path.join(process.cwd(), "migrations", "20261216_daily_mail_merge_and_uniqueness.sql"),
    "utf8"
  );
  const statements = splitSqlStatements(migrationSql);
  console.log(`Applying ${statements.length} additive statements...`);
  for (const s of statements) {
    await sql.query(s);
  }

  const verifyTables = await sql.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name IN ('daily_mail_merge_schedules', 'daily_mail_merge_items', 'daily_mail_merge_audit_logs')
     ORDER BY table_name`
  );
  const priv = await sql.query(
    "SELECT feature_key, access_level, route_path FROM private_features WHERE feature_key = 'daily_mail_merge_manager'"
  );
  console.log("VERIFIED_TABLES:", JSON.stringify(verifyTables));
  console.log("VERIFIED_PRIVATE_FEATURE:", JSON.stringify(priv));
}

main().catch((err) => {
  console.error("Migration error:", err);
  process.exit(1);
});
