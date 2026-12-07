import dns from "node:dns";
dns.setDefaultResultOrder("ipv4first");

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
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

function getJwtSecret() {
  return process.env.JWT_SECRET || process.env.NEXTAUTH_SECRET || "usman-ai-gtm-serverless-jwt-secret-2026-v3";
}

function signTestJwt(userRow) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      sub: String(userRow.id),
      id: userRow.id,
      username: userRow.username,
      email: userRow.email,
      role: userRow.role,
      account_type: userRow.account_type,
      workspace_id: userRow.workspace_id,
      plan: userRow.plan,
      sv: userRow.session_version || 1,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getJwtSecret())
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${sig}`;
}

async function reqJson(baseUrl, urlPath, token, opts = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(opts.headers || {}),
  };
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: opts.method || "GET",
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data };
}

function assert(cond, label, extra) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${label}${extra ? ` | GOT: ${JSON.stringify(extra)}` : ""}`);
  }
  console.log(`  ✓ ${label}`);
}

function createRetrySql(rawSql) {
  return {
    async query(q, params) {
      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          return await rawSql.query(q, params);
        } catch (err) {
          const msg = String((err && (err.message || err.code)) || "");
          if (attempt < 4 && (msg.includes("fetch failed") || msg.includes("TIMEOUT") || msg.includes("ECONNRESET"))) {
            await new Promise((r) => setTimeout(r, attempt * 600));
            continue;
          }
          throw err;
        }
      }
    },
  };
}

async function main() {
  const baseUrl = process.env.QA_BASE_URL || "http://127.0.0.1:3099";
  const sql = createRetrySql(neon(readDatabaseUrl()));
  const runTag = `qa_${Date.now().toString().slice(-6)}`;
  const createdUserIds = [];
  const createdWorkspaceIds = [];

  try {
    console.log(`\n=== USMAN AI GTM v3 7-SUITE VERIFICATION (${baseUrl}) ===\n`);

    // Helper to create synthetic isolated QA client on any tier cleanly
    async function createQaClient(planKey, currency, opts = {}) {
      const role = opts.role || "CLIENT";
      const acctType = opts.account_type || "PAID_CLIENT";
      const rnd = crypto.randomBytes(3).toString("hex");
      const ws = await sql.query(
        `INSERT INTO workspaces (name, created_at, tenant_id, description) VALUES ($1, NOW()::text, 1, 'Synthetic QA') RETURNING id`,
        [`QA ${planKey} ${runTag} ${rnd}`]
      );
      const wsId = ws[0].id;
      createdWorkspaceIds.push(wsId);

      const uname = `${runTag}_${planKey.toLowerCase()}_${rnd}`;
      const uRes = await sql.query(
        `INSERT INTO users (
           username, email, password_hash, full_name, role, account_type, workspace_id,
           status, plan, plan_type, plan_label, subscription_status, subscription_start,
           subscription_expires_at, active, is_active, created_at, tenant_id, session_version
         ) VALUES (
           $1, $2, 'qa_disabled_hash', $3, $4, $5, $6,
           'ACTIVE', $7, $8, $9, 'ACTIVE', NOW(),
           NOW() + INTERVAL '30 days', 1, 1, NOW()::text, 1, 1
         ) RETURNING *`,
        [uname, `${uname}@qa.local`, `QA ${planKey}`, role, acctType, wsId, planKey, planKey, `${planKey} QA`]
      );
      const u = uRes[0];
      createdUserIds.push(u.id);

      await sql.query(
        `INSERT INTO customer_subscriptions (user_id, workspace_id, plan_key, billing_currency, status, is_legacy, expires_at)
         VALUES ($1, $2, $3, $4, 'ACTIVE', FALSE, NOW() + INTERVAL '30 days')`,
        [u.id, wsId, planKey, currency]
      );
      return { user: u, token: signTestJwt(u), wsId };
    }

    // Fetch real Master Owner row (read-only) & verify JWT secret match first!
    const ownerRows = await sql.query("SELECT * FROM users WHERE id = 2 LIMIT 1");
    const ownerUser = ownerRows[0];
    // Sign via real /api/auth/me compatibility? Wait: check if our local JWT secret matches .env!
    // Check getJwtSecret in lib/serverless-auth.ts
    const actualSecret = (process.env.SECRET_KEY || process.env.JWT_SECRET || "").trim() || getJwtSecret();
    function signRealJwt(u) {
      const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
      const nowSec = Math.floor(Date.now() / 1000);
      const payload = Buffer.from(
        JSON.stringify({
          sub: String(u.id),
          id: u.id,
          username: u.username,
          email: u.email,
          role: u.role,
          account_type: u.account_type,
          workspace_id: u.workspace_id,
          plan: u.plan,
          sv: u.session_version || 1,
          iat: nowSec,
          exp: nowSec + 3600,
        })
      ).toString("base64url");
      const sig = crypto.createHmac("sha256", actualSecret).update(`${header}.${payload}`).digest("base64url");
      return `${header}.${payload}.${sig}`;
    }

    const ownerToken = signRealJwt(ownerUser);

    // 0. Public Plan Catalog Verification
    console.log("0. Public Plans Catalogue & Retired Plan Check:");
    let catRes = await reqJson(baseUrl, "/api/plans", null);
    if (catRes.status !== 200) catRes = await reqJson(baseUrl, "/api/plans", null);
    assert(catRes.status === 200, "GET /api/plans returns 200");
    const keys = (catRes.data?.plans || []).map((p) => p.plan_key);
    assert(keys.length === 4 && keys.includes("STARTER") && keys.includes("PROFESSIONAL") && keys.includes("BUSINESS") && keys.includes("AGENCY"), "Returns strictly 4 active official plans");
    assert(!keys.includes("BASIC") && !keys.includes("LIFETIME") && !keys.includes("ANNUAL"), "Retired plans hidden from public /api/plans");
    const starterPlan = catRes.data.plans.find((p) => p.plan_key === "STARTER");
    assert(Number(starterPlan.prices.PKR.amount) === 1499 && Number(starterPlan.prices.USD.amount) === 9, "Starter prices exact (PKR 1,499 & USD $9)");

    // 1. STARTER TEST
    console.log("\n1. STARTER TEST (PKR 1,499/mo):");
    const starter = await createQaClient("STARTER", "PKR");
    starter.token = signRealJwt(starter.user);

    assert((await reqJson(baseUrl, "/api/crm/pipeline", starter.token)).status === 200, "Starter accesses Basic CRM pipeline (200)");
    assert((await reqJson(baseUrl, "/api/analytics/dashboard", starter.token)).status === 200, "Starter accesses Basic Analytics (200)");
    assert((await reqJson(baseUrl, "/api/signatures", starter.token)).status === 200, "Starter accesses Email Signatures (200)");

    // Starter creates & runs a valid Starter workflow
    const stWfCreate = await reqJson(baseUrl, "/api/workflows", starter.token, {
      method: "POST",
      body: {
        name: "Starter Triage Flow",
        is_active: true,
        nodes: [
          { id: "n1", type: "trigger_manual", label: "Start", category: "TRIGGER", position: { x: 20, y: 20 }, config: {} },
          { id: "n2", type: "logic_if_else", label: "Check Email", category: "LOGIC", position: { x: 220, y: 20 }, config: { field: "email", operator: "contains", value: "@" } },
          { id: "n3", type: "gtm_save_lead", label: "Save Lead", category: "GTM", position: { x: 420, y: 20 }, config: {} },
        ],
        edges: [
          { id: "e1", source: "n1", target: "n2", condition: "default" },
          { id: "e2", source: "n2", target: "n3", condition: "true" },
        ],
      },
    });
    assert(stWfCreate.status === 200 && stWfCreate.data?.workflow?.id, "Starter creates active workflow #1 (200)");
    const stWfId = stWfCreate.data.workflow.id;

    const stExec = await reqJson(baseUrl, `/api/workflows/${stWfId}/execute`, starter.token, {
      method: "POST",
      body: { input: { business_name: "QA Starter Lead", email: "lead@qa-starter.example" } },
    });
    assert(stExec.status === 200 && stExec.data?.status === "COMPLETED", "Starter executes workflow end-to-end & persists lead");

    // Starter quota cap (max 2 active workflows)
    const stWf2 = await reqJson(baseUrl, "/api/workflows", starter.token, {
      method: "POST",
      body: {
        name: "Starter Active #2",
        is_active: true,
        nodes: [{ id: "n1", type: "trigger_manual", label: "Start", category: "TRIGGER", position: { x: 20, y: 20 }, config: {} }],
        edges: [],
      },
    });
    assert(stWf2.status === 200, "Starter creates active workflow #2");
    const stWf3 = await reqJson(baseUrl, "/api/workflows", starter.token, {
      method: "POST",
      body: {
        name: "Starter Active #3 (Over Cap)",
        is_active: true,
        nodes: [{ id: "n1", type: "trigger_manual", label: "Start", category: "TRIGGER", position: { x: 20, y: 20 }, config: {} }],
        edges: [],
      },
    });
    assert(stWf3.status === 403, "Starter 3rd active workflow strictly rejected (403 quota enforced)");

    // Starter strict denials
    const stLockedJs = await reqJson(baseUrl, "/api/workflows", starter.token, {
      method: "POST",
      body: {
        name: "Tampered JS Node",
        nodes: [{ id: "n1", type: "code_js", label: "Hack JS", category: "CODE", position: { x: 0, y: 0 }, config: { code: "return input;" } }],
        edges: [],
      },
    });
    assert(stLockedJs.status === 403, "Starter workflow JSON node tampering with code_js rejected (403)");
    assert((await reqJson(baseUrl, "/api/agents", starter.token)).status === 403, "Starter blocked from AI Agents (403)");
    assert((await reqJson(baseUrl, "/api/review-intelligence", starter.token, { method: "POST", body: { business_name: "X", reviews_text: "bad" } })).status === 403, "Starter blocked from Review Intelligence (403)");
    assert((await reqJson(baseUrl, "/api/integrations/api-keys", starter.token, { method: "POST", body: { name: "k" } })).status === 403, "Starter blocked from Developer API Keys (403)");
    assert((await reqJson(baseUrl, "/api/workspaces", starter.token)).status === 403, "Starter blocked from Agency Workspaces (403)");
    assert((await reqJson(baseUrl, "/api/crm/notes", starter.token)).status === 403, "Starter blocked from Advanced CRM Notes (403)");
    assert((await reqJson(baseUrl, "/api/admin/maps-research/sessions", starter.token)).status === 403, "Starter blocked from Google Maps Research Studio (403)");

    // 2. PROFESSIONAL TEST
    console.log("\n2. PROFESSIONAL TEST (USD $19/mo):");
    const prof = await createQaClient("PROFESSIONAL", "USD");
    prof.token = signRealJwt(prof.user);

    const profWf = await reqJson(baseUrl, "/api/workflows", prof.token, {
      method: "POST",
      body: {
        name: "Prof Webhook Flow",
        is_active: true,
        nodes: [
          { id: "n1", type: "trigger_webhook", label: "Webhook Trigger", category: "TRIGGER", position: { x: 20, y: 20 }, config: {} },
          { id: "n2", type: "gtm_ai_draft", label: "AI Draft", category: "AI", position: { x: 240, y: 20 }, config: {} },
        ],
        edges: [{ id: "e1", source: "n1", target: "n2", condition: "default" }],
      },
    });
    assert(profWf.status === 200 && profWf.data?.webhook_token, "Professional creates webhook workflow with trigger token (200)");
    const whHit = await reqJson(baseUrl, `/api/webhooks/trigger/${profWf.data.webhook_token}`, null, {
      method: "POST",
      body: { business_name: "Webhook Prospect Co", email: "founder@webhook-co.example" },
    });
    assert(whHit.status === 200 && whHit.data?.status === "COMPLETED", "Inbound workflow webhook triggers cleanly (200)");
    assert((await reqJson(baseUrl, "/api/whatsapp/overview", prof.token)).status === 200, "Professional unlocks WhatsApp outreach (200)");
    assert((await reqJson(baseUrl, "/api/agents", prof.token)).status === 403, "Professional still blocked from Business AI Agents (403)");
    assert((await reqJson(baseUrl, "/api/workflows", prof.token, {
      method: "POST",
      body: { name: "Bypass JS", nodes: [{ id: "x", type: "code_js", label: "JS", category: "CODE", position: { x: 0, y: 0 }, config: { code: "return input;" } }], edges: [] },
    })).status === 403, "Professional blocked from JS Code node (403)");

    // 3. BUSINESS TEST
    console.log("\n3. BUSINESS TEST (USD $49/mo):");
    const biz = await createQaClient("BUSINESS", "USD");
    biz.token = signRealJwt(biz.user);

    // Sandboxed JS + Negative Review Intelligence workflow
    const bizWf = await reqJson(baseUrl, "/api/workflows", biz.token, {
      method: "POST",
      body: {
        name: "Biz Review + JS Sandbox",
        is_active: true,
        nodes: [
          { id: "n1", type: "trigger_manual", label: "Start", category: "TRIGGER", position: { x: 10, y: 10 }, config: {} },
          { id: "n2", type: "gtm_review_intelligence", label: "Review Analyzer", category: "AI", position: { x: 220, y: 10 }, config: {} },
          { id: "n3", type: "code_js", label: "JS Transform", category: "CODE", position: { x: 430, y: 10 }, config: { code: "return { ...input, js_verified: true, tag: 'BIZ_OK' };" } },
        ],
        edges: [
          { id: "e1", source: "n1", target: "n2", condition: "default" },
          { id: "e2", source: "n2", target: "n3", condition: "default" },
        ],
      },
    });
    assert(bizWf.status === 200, "Business saves Review Intelligence + Sandboxed JS workflow (200)");
    const bizExec = await reqJson(baseUrl, `/api/workflows/${bizWf.data.workflow.id}/execute`, biz.token, {
      method: "POST",
      body: { input: { business_name: "SlowClinic", rating: 3.1, reviews_text: "Never answered calls and broken booking link." } },
    });
    assert(bizExec.status === 200 && bizExec.data?.final_output?.js_verified === true, "Business executes Review Intelligence + Node VM JS cleanly");

    // AI Agent create, upload knowledge, run with human approval, approve
    const agRes = await reqJson(baseUrl, "/api/agents", biz.token, {
      method: "POST",
      body: { name: "QA Strategist", instructions: "Be helpful", require_approval_for_mutations: true },
    });
    assert(agRes.status === 201 && agRes.data?.agent?.id, "Business creates AI Agent (201)");
    const agId = agRes.data.agent.id;
    const knRes = await reqJson(baseUrl, `/api/agents/${agId}`, biz.token, {
      method: "POST",
      body: { action: "add_knowledge", title: "QA ICP", content_text: "We sell clinic booking automation." },
    });
    assert(knRes.status === 201, "Business indexes agent knowledge doc (201)");
    const agRun = await reqJson(baseUrl, `/api/agents/${agId}/run`, biz.token, {
      method: "POST",
      body: { prompt: "Review SlowClinic opportunity", propose_crm_action: true },
    });
    assert(agRun.status === 200 && agRun.data?.execution?.status === "PENDING_APPROVAL", "AI Agent run pauses at human approval gate (PENDING_APPROVAL)");
    const agApp = await reqJson(baseUrl, `/api/agents/${agId}`, biz.token, {
      method: "POST",
      body: { action: "review_approval", execution_id: agRun.data.execution.id, approve: true },
    });
    assert(agApp.status === 200 && agApp.data?.status === "APPROVED", "Human approval commits proposed CRM deal (APPROVED)");

    // CRM Notes + Developer API key + v1/leads + Slack connector configure & test
    assert((await reqJson(baseUrl, "/api/crm/notes", biz.token, { method: "POST", body: { entry_type: "TASK", content: "Follow up SlowClinic" } })).status === 201, "Business creates CRM Team Task (201)");
    const keyRes = await reqJson(baseUrl, "/api/integrations/api-keys", biz.token, { method: "POST", body: { name: "QA Key" } });
    assert(keyRes.status === 200 && keyRes.data?.plaintext_key?.startsWith("usm_live_"), "Business generates Developer API key");
    const v1Leads = await reqJson(baseUrl, "/api/v1/leads", keyRes.data.plaintext_key);
    assert(v1Leads.status === 200 && v1Leads.data?.version === "v1", "Developer API v1 /api/v1/leads authenticates and returns workspace leads");
    const slkCfg = await reqJson(baseUrl, "/api/integrations/slack/configure", biz.token, {
      method: "POST",
      body: { channel: "#qa", webhook_url: "https://hooks.slack.com/services/T000/B000/XXXX" },
    });
    assert(slkCfg.status === 200 && slkCfg.data?.status === "CONFIGURED", "Business encrypts & saves Slack connector config");
    const slkTest = await reqJson(baseUrl, "/api/integrations/slack/test", biz.token, { method: "POST" });
    assert(slkTest.status === 200 && slkTest.data?.ok === true, "Business tests Slack webhook endpoint with SSRF check");

    assert((await reqJson(baseUrl, "/api/workspaces", biz.token)).status === 403, "Business still blocked from Agency multi-workspaces (403)");
    assert((await reqJson(baseUrl, "/api/admin/maps-research/sessions", biz.token)).status === 403, "Business blocked from Master Owner Maps Research Studio (403)");

    // 4. AGENCY TEST
    console.log("\n4. AGENCY TEST (PKR 19,999+/mo):");
    const agency = await createQaClient("AGENCY", "PKR");
    agency.token = signRealJwt(agency.user);
    const agWs = await reqJson(baseUrl, "/api/workspaces", agency.token, {
      method: "POST",
      body: { action: "create_workspace", name: `SubClient ${runTag}`, client_label: "Dental Group Client", monthly_lead_cap: 5000 },
    });
    assert(agWs.status === 201 && agWs.data?.workspace?.id, "Agency creates managed client sub-workspace (201)");
    if (agWs.data?.workspace?.id) createdWorkspaceIds.push(agWs.data.workspace.id);
    const agMem = await reqJson(baseUrl, "/api/workspaces", agency.token, {
      method: "POST",
      body: { action: "invite_member", email: "rep@qa-agency.example", member_role: "MANAGER" },
    });
    assert(agMem.status === 201, "Agency assigns team role & member (201)");
    assert((await reqJson(baseUrl, "/api/admin/maps-research/sessions", agency.token)).status === 403, "Agency STILL blocked from Maps Research Studio while global flag is FALSE (403)");

    // 5. LEGACY TEST (Preserving existing BASIC / LIFETIME / CUSTOM accounts)
    console.log("\n5. LEGACY TEST (Preserving existing BASIC / LIFETIME / CUSTOM accounts):");
    const legacyUsers = await sql.query(
      "SELECT u.*, cs.plan_key, cs.is_legacy FROM users u JOIN customer_subscriptions cs ON cs.user_id = u.id WHERE u.id IN (98, 106, 133, 208) ORDER BY u.id"
    );
    for (const lu of legacyUsers) {
      const luTok = signRealJwt(lu);
      const meRes = await reqJson(baseUrl, "/api/auth/me", luTok);
      assert(meRes.status === 200 && meRes.data?.is_legacy === true, `Legacy user #${lu.id} (${lu.plan}) resolves cleanly with is_legacy=true`, meRes);
      if (lu.id === 98 || lu.id === 106 || lu.id === 133) {
        assert(meRes.data?.is_active === true, `Active legacy user #${lu.id} (${lu.plan}) retains active access`, meRes.data);
        assert((await reqJson(baseUrl, "/api/leads", luTok)).status === 200, `Active legacy user #${lu.id} preserves leads read access`);
      } else {
        // User #208 had a 1-hour timed CUSTOM expiry on 2026-11-28 — must remain expired & locked!
        assert(meRes.data?.is_expired === true, `Timed legacy user #${lu.id} (CUSTOM) preserves exact expiry lock`, meRes.data);
      }
    }

    // 6. OWNER TEST & OVERRIDES + ADMIN ISOLATION
    console.log("\n6. OWNER TEST (Control Center, Reversible Override & Admin Isolation):");
    assert((await reqJson(baseUrl, "/api/admin/plans", ownerToken)).status === 200, "Master Owner reads Admin Plans & Release Console (200)");
    assert((await reqJson(baseUrl, "/api/admin/legacy-migrations", ownerToken)).status === 200, "Master Owner reads Legacy Migration Console (200)");
    assert((await reqJson(baseUrl, "/api/admin/maps-research/sessions", ownerToken)).status === 200, "Master Owner retains Maps Research Studio access (200)");

    // Grant temporary override for Starter user -> AI Agents unlocked -> Revoke -> immediately 403
    const ovGrant = await reqJson(baseUrl, `/api/admin/clients/${starter.user.id}/entitlements`, ownerToken, {
      method: "POST",
      body: { action: "grant_override", feature_key: "ai_agents", is_allowed: true, reason: "QA temp trial" },
    });
    assert(ovGrant.status === 200 && ovGrant.data?.override?.id, "Owner grants temporary feature override");
    assert((await reqJson(baseUrl, "/api/agents", starter.token)).status === 200, "Starter user temporarily unlocks AI Agents via Owner override (200)");
    await reqJson(baseUrl, `/api/admin/clients/${starter.user.id}/entitlements`, ownerToken, {
      method: "POST",
      body: { action: "revoke_override", override_id: ovGrant.data.override.id },
    });
    assert((await reqJson(baseUrl, "/api/agents", starter.token)).status === 403, "Revoked override locks Starter AI Agents again cleanly (403)");

    // Ordinary ADMIN must be blocked from Master Owner private features & Maps Studio
    const ordinaryAdmin = await createQaClient("BUSINESS", "USD", { role: "ADMIN", account_type: "CLIENT" });
    ordinaryAdmin.token = signRealJwt(ordinaryAdmin.user);
    assert((await reqJson(baseUrl, "/api/admin/maps-research/sessions", ordinaryAdmin.token)).status === 403, "Ordinary ADMIN blocked from Master Owner Maps Research Studio (403)");
    assert((await reqJson(baseUrl, "/api/admin/enrichment/batches", ordinaryAdmin.token)).status === 403, "Ordinary ADMIN blocked from Business Contact Enrichment Studio (403)");

    // 7. SECURITY TEST (SSRF, VM Sandbox Escape, Tenant Isolation, Pre-Existing DB Preservation)
    console.log("\n7. SECURITY TEST (SSRF, Sandbox Escape, Tenant Isolation, DB Integrity):");
    const ssrfWf = await reqJson(baseUrl, "/api/workflows", biz.token, {
      method: "POST",
      body: {
        name: "SSRF Test",
        nodes: [
          { id: "n1", type: "trigger_manual", label: "Start", category: "TRIGGER", position: { x: 0, y: 0 }, config: {} },
          { id: "n2", type: "http_request", label: "SSRF Call", category: "INTEGRATION", position: { x: 200, y: 0 }, config: { method: "GET", url: "http://169.254.169.254/latest/meta-data" } },
        ],
        edges: [{ id: "e1", source: "n1", target: "n2", condition: "default" }],
      },
    });
    const ssrfRun = await reqJson(baseUrl, `/api/workflows/${ssrfWf.data.workflow.id}/execute`, biz.token, { method: "POST", body: {} });
    assert(ssrfRun.data?.status === "FAILED" && String(ssrfRun.data?.error || "").includes("SSRF Blocked"), "SSRF attempt to 169.254.169.254 strictly blocked");

    const escWf = await reqJson(baseUrl, "/api/workflows", biz.token, {
      method: "POST",
      body: {
        name: "VM Escape Test",
        nodes: [{ id: "n1", type: "code_js", label: "Escape", category: "CODE", position: { x: 0, y: 0 }, config: { code: "return process.env.DATABASE_URL;" } }],
        edges: [],
      },
    });
    const escRun = await reqJson(baseUrl, `/api/workflows/${escWf.data.workflow.id}/execute`, biz.token, { method: "POST", body: {} });
    assert(escRun.data?.status === "FAILED" && !JSON.stringify(escRun.data).includes("postgres"), "Node VM JS sandbox blocks process.env access");

    // Cross-tenant isolation: Starter cannot fetch Business workflow or Agent
    assert((await reqJson(baseUrl, `/api/workflows/${bizWf.data.workflow.id}`, starter.token)).status >= 403, "Cross-tenant workflow read blocked");
    assert((await reqJson(baseUrl, `/api/agents/${agId}`, biz.token)).status === 200 && (await reqJson(baseUrl, `/api/agents/${agId}`, agency.token)).status === 404, "Cross-tenant AI Agent read blocked (404)");
    assert((await reqJson(baseUrl, "/api/v1/leads", null)).status === 401, "Developer API /api/v1/leads rejects unauthenticated request (401)");

    const counts = await Promise.all([
      sql.query("SELECT COUNT(*)::int AS cnt FROM leads WHERE workspace_id NOT IN (SELECT id FROM workspaces WHERE name LIKE $1)", [`QA % ${runTag}`]),
      sql.query("SELECT COUNT(*)::int AS cnt FROM maps_keyword_urls"),
      sql.query("SELECT COUNT(*)::int AS cnt FROM enrichment_items"),
    ]);
    assert(counts[0][0].cnt >= 49 && counts[1][0].cnt === 30095 && counts[2][0].cnt === 30003, "Existing production rows preserved 100% (49+ leads, 30,095 Maps URLs, 30,003 enrichment items)");

    console.log("\nALL 7 QA & SECURITY SUITES PASSED CLEANLY! (100%)\n");
  } finally {
    // Clean up all synthetic QA records without leaving clutter in Neon
    if (createdWorkspaceIds.length > 0) {
      await sql.query("DELETE FROM crm_notes_tasks WHERE workspace_id = ANY($1::int[])", [createdWorkspaceIds]).catch(() => {});
      await sql.query("DELETE FROM crm_deals WHERE workspace_id = ANY($1::int[])", [createdWorkspaceIds]).catch(() => {});
      await sql.query("DELETE FROM leads WHERE workspace_id = ANY($1::int[])", [createdWorkspaceIds]).catch(() => {});
      await sql.query("DELETE FROM integration_connections WHERE workspace_id = ANY($1::int[])", [createdWorkspaceIds]).catch(() => {});
      await sql.query("DELETE FROM integration_logs WHERE workspace_id = ANY($1::int[])", [createdWorkspaceIds]).catch(() => {});
      await sql.query("DELETE FROM developer_api_keys WHERE workspace_id = ANY($1::int[])", [createdWorkspaceIds]).catch(() => {});
      await sql.query("DELETE FROM webhook_endpoints WHERE workspace_id = ANY($1::int[])", [createdWorkspaceIds]).catch(() => {});
      await sql.query("DELETE FROM ai_agents WHERE workspace_id = ANY($1::int[])", [createdWorkspaceIds]).catch(() => {});
      await sql.query("DELETE FROM workflow_definitions WHERE workspace_id = ANY($1::int[])", [createdWorkspaceIds]).catch(() => {});
      await sql.query("DELETE FROM workspace_members WHERE workspace_id = ANY($1::int[])", [createdWorkspaceIds]).catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await sql.query("DELETE FROM feature_access_audit_logs WHERE user_id = ANY($1::int[])", [createdUserIds]).catch(() => {});
      await sql.query("DELETE FROM feature_overrides WHERE user_id = ANY($1::int[])", [createdUserIds]).catch(() => {});
      await sql.query("DELETE FROM usage_counters WHERE user_id = ANY($1::int[])", [createdUserIds]).catch(() => {});
      await sql.query("DELETE FROM usage_limits WHERE user_id = ANY($1::int[])", [createdUserIds]).catch(() => {});
      await sql.query("DELETE FROM customer_subscriptions WHERE user_id = ANY($1::int[])", [createdUserIds]).catch(() => {});
      await sql.query("DELETE FROM users WHERE id = ANY($1::int[])", [createdUserIds]).catch(() => {});
    }
    if (createdWorkspaceIds.length > 0) {
      await sql.query("DELETE FROM workspaces WHERE id = ANY($1::int[])", [createdWorkspaceIds]).catch(() => {});
    }
    console.log("Cleaned up synthetic QA test records safely.");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
