import dns from "node:dns";
dns.setDefaultResultOrder("ipv4first");
import fs from "node:fs";
import path from "node:path";
import { neon } from "@neondatabase/serverless";

const repoDir = path.resolve(process.cwd());
const envPath = path.join(repoDir, ".env.local");
const envRaw = fs.readFileSync(envPath, "utf8");
const dbUrl = envRaw.match(/(?:NEON_DATABASE_URL|DATABASE_URL)="?([^"\r\n]+)"?/)[1];
const sql = neon(dbUrl);

const migrationSql = fs.readFileSync(
  path.join(repoDir, "migrations/20261212_ultimate_master_autopilot.sql"),
  "utf8"
);

// Split carefully on top-level semicolons outside $$ blocks
const statements = migrationSql
  .split(/;\s*(?=\r?\n|$)/)
  .map((s) => s.trim())
  .filter((s) => s && !s.split(/\r?\n/).every((l) => !l.trim() || l.trim().startsWith("--")));

console.log(`Applying ${statements.length} additive statements to Neon PostgreSQL...`);
for (let i = 0; i < statements.length; i++) {
  await sql.query(statements[i]);
}

// Safely ensure owner_live_research_studio remains MASTER_OWNER_ONLY when zero active client grants exist
const activeLiveGrants = await sql
  .query("SELECT COUNT(*)::int AS cnt FROM private_feature_access WHERE feature_key = 'owner_live_research_studio' AND is_active = TRUE")
  .catch(() => [{ cnt: 0 }]);
if (Number(activeLiveGrants?.[0]?.cnt || 0) === 0) {
  await sql.query(
    `UPDATE private_features
     SET access_level = 'MASTER_OWNER_ONLY', category = 'Owner Research', updated_at = NOW()
     WHERE feature_key = 'owner_live_research_studio'`
  );
}

const verify = await sql.query(
  `SELECT
     (SELECT COUNT(*)::int FROM enrichment_items) AS enrichment_items_cnt,
     (SELECT COUNT(*)::int FROM maps_keyword_urls) AS maps_urls_cnt,
     (SELECT COUNT(*)::int FROM leads) AS leads_cnt,
     (SELECT COUNT(*)::int FROM feature_catalog WHERE feature_key IN ('ai_gtm_autopilot', 'inbound_growth_studio')) AS new_catalog_cnt,
     (SELECT access_level FROM private_features WHERE feature_key = 'owner_live_research_studio') AS live_research_access`
);
console.log("Migration verification:", verify[0]);
