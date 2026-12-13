import dns from "node:dns";
dns.setDefaultResultOrder("ipv4first");
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(path.join(process.cwd(), "package.json"));
const { neon } = require("@neondatabase/serverless");

const repoDir = path.resolve(process.cwd());
const envPath = path.join(repoDir, ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && m[2].trim()) {
      process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
    }
  }
}

const sql = neon(process.env.DATABASE_URL);

// 1. Pre-migration backup snapshot of critical existing state
const [counts, privFeatures] = await Promise.all([
  sql.query(`
    SELECT
      (SELECT COUNT(*)::int FROM users) AS users,
      (SELECT COUNT(*)::int FROM workspaces) AS workspaces,
      (SELECT COUNT(*)::int FROM leads) AS leads,
      (SELECT COUNT(*)::int FROM crm_deals) AS crm_deals,
      (SELECT COUNT(*)::int FROM maps_keyword_urls) AS maps_keyword_urls,
      (SELECT COUNT(*)::int FROM enrichment_items) AS enrichment_items
  `),
  sql.query("SELECT feature_key, name, access_level, category FROM private_features ORDER BY id ASC"),
]);
fs.mkdirSync(path.join(repoDir, "backups"), { recursive: true });
const snapPath = path.join(repoDir, "backups", `pre_linkedin_migration_${Date.now()}.json`);
fs.writeFileSync(snapPath, JSON.stringify({ capturedAt: new Date().toISOString(), counts: counts[0], privFeatures }, null, 2));
console.log("Pre-migration snapshot saved:", snapPath);

// 2. Execute additive migration statements cleanly
const migrationSql = fs.readFileSync(
  path.join(repoDir, "migrations/20261213_linkedin_research_studio.sql"),
  "utf8"
);
const statements = migrationSql
  .split(/;\s*(?=\r?\n|$)/)
  .map((s) => s.trim())
  .filter((s) => s && !s.split(/\r?\n/).every((l) => !l.trim() || l.trim().startsWith("--")));

console.log(`Applying ${statements.length} additive LinkedIn migration statements...`);
for (const stmt of statements) {
  await sql.query(stmt);
}

// 3. Enforce strict MASTER_OWNER_ONLY on new private features
await sql.query(
  `UPDATE private_features
   SET access_level = 'MASTER_OWNER_ONLY', category = 'Owner Research', updated_at = NOW()
   WHERE feature_key IN ('linkedin_research_studio', 'linkedin_profile_enrichment')`
);

const verify = await sql.query(`
  SELECT
    (SELECT COUNT(*)::int FROM users) AS users,
    (SELECT COUNT(*)::int FROM leads) AS leads,
    (SELECT COUNT(*)::int FROM crm_deals) AS crm_deals,
    (SELECT COUNT(*)::int FROM maps_keyword_urls) AS maps_keyword_urls,
    (SELECT COUNT(*)::int FROM enrichment_items) AS enrichment_items,
    (SELECT COUNT(*)::int FROM information_schema.tables WHERE table_name LIKE 'linkedin_%') AS linkedin_tables_count,
    (SELECT COUNT(*)::int FROM private_features WHERE feature_key IN ('linkedin_research_studio','linkedin_profile_enrichment') AND access_level = 'MASTER_OWNER_ONLY') AS private_owner_only_count
`);
console.log("POST-MIGRATION VERIFICATION:", JSON.stringify(verify[0]));
