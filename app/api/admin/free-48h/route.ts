import { NextResponse } from "next/server";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { isMasterOwnerUser } from "@/lib/private-features";
import { encryptProviderSecret, maskApiKey, resolveProviderKey } from "@/lib/provider-credentials";
import { SPECIAL_PLAN_DISPLAY_NAME } from "@/lib/free-48h";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  if (!isMasterOwnerUser(user)) {
    return NextResponse.json({ detail: "Master Owner access required" }, { status: 403 });
  }
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const sql = getNeonSql()!;
  const [entitlements, clients, logs, geminiRows] = await Promise.all([
    sql.query(
      `SELECT e.*, u.email, u.full_name, u.company
       FROM free_48h_entitlements e
       LEFT JOIN users u ON u.id = e.user_id
       ORDER BY e.id DESC LIMIT 100`
    ),
    sql.query(
      "SELECT id, username, email, full_name, company, workspace_id, account_type, plan, status FROM users WHERE UPPER(COALESCE(account_type, '')) != 'MASTER_OWNER' AND UPPER(COALESCE(role, '')) NOT IN ('SUPER_ADMIN', 'ADMIN') ORDER BY id DESC"
    ),
    sql.query(
      `SELECT l.*, u.email
       FROM free_48h_usage_logs l
       LEFT JOIN users u ON u.id = l.user_id
       ORDER BY l.created_at DESC LIMIT 100`
    ),
    sql.query(
      "SELECT provider_key, is_enabled, health_status, last_error_message, last_tested_at FROM owner_provider_credentials WHERE provider_key = 'gemini' LIMIT 1"
    ),
  ]);

  const geminiKey = await resolveProviderKey("gemini", "GEMINI_API_KEY");

  return NextResponse.json({
    plan_name: SPECIAL_PLAN_DISPLAY_NAME,
    entitlements,
    clients,
    logs,
    gemini: {
      configured: Boolean(geminiKey),
      masked_key: geminiKey ? maskApiKey(geminiKey) : "",
      db_status: geminiRows[0] || null,
    },
  });
}

export async function POST(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  if (!isMasterOwnerUser(user)) {
    return NextResponse.json({ detail: "Master Owner access required" }, { status: 403 });
  }
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const sql = getNeonSql()!;
  const ownerId = Number(user.id || user.sub || 1);

  // 1. Configure or Test Gemini API Key
  if (body.action === "save_gemini_key") {
    const apiKey = String(body.api_key || "").trim();
    if (!apiKey) return NextResponse.json({ detail: "API key required" }, { status: 400 });
    const encrypted = encryptProviderSecret(apiKey);
    await sql.query(
      `INSERT INTO owner_provider_credentials (provider_key, api_key_encrypted, is_enabled, updated_at)
       VALUES ('gemini', $1, true, NOW())
       ON CONFLICT (provider_key) DO UPDATE SET
         api_key_encrypted = EXCLUDED.api_key_encrypted,
         is_enabled = true,
         updated_at = NOW()`,
      [encrypted]
    );
    return NextResponse.json({ saved: true, masked_key: maskApiKey(apiKey) });
  }

  if (body.action === "test_gemini_key") {
    const key = await resolveProviderKey("gemini", "GEMINI_API_KEY");
    if (!key) return NextResponse.json({ ok: false, detail: "Gemini API key not configured" }, { status: 400 });
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`);
    if (!res.ok) {
      const txt = await res.text();
      return NextResponse.json({ ok: false, detail: `Gemini HTTP ${res.status}: ${txt.slice(0, 200)}` }, { status: 400 });
    }
    const data = await res.json();
    const models = (data.models || [])
      .map((m: any) => String(m.name || "").replace("models/", ""))
      .filter((m: string) => m.includes("gemini"));
    return NextResponse.json({ ok: true, models });
  }

  // 2. Enable 48-hour plan for a selected client
  if (body.action === "enable_client") {
    const clientUserId = Number(body.client_user_id);
    if (!clientUserId) return NextResponse.json({ detail: "client_user_id required" }, { status: 400 });
    const uRows = await sql.query("SELECT id, workspace_id FROM users WHERE id = $1 LIMIT 1", [clientUserId]);
    if (!uRows || uRows.length === 0) return NextResponse.json({ detail: "Client not found" }, { status: 404 });

    // Deactivate any previous active 48h entitlement for this user
    await sql.query(
      "UPDATE free_48h_entitlements SET is_active = false, updated_at = NOW() WHERE user_id = $1 AND is_active = true",
      [clientUserId]
    );

    const inserted = await sql.query(
      `INSERT INTO free_48h_entitlements
       (user_id, workspace_id, is_active, activated_by_user_id, activated_at, expires_at)
       VALUES ($1, $2, true, $3, NOW(), NOW() + INTERVAL '48 hours')
       RETURNING *`,
      [clientUserId, uRows[0].workspace_id || 1, ownerId]
    );
    return NextResponse.json({ entitlement: inserted[0] }, { status: 201 });
  }

  // 3. Disable / Revoke
  if (body.action === "disable_entitlement") {
    const entId = Number(body.entitlement_id);
    await sql.query(
      "UPDATE free_48h_entitlements SET is_active = false, revoked_at = NOW(), updated_at = NOW() WHERE id = $1",
      [entId]
    );
    return NextResponse.json({ disabled: true });
  }

  // 4. Extend +24h
  if (body.action === "extend_entitlement") {
    const entId = Number(body.entitlement_id);
    await sql.query(
      "UPDATE free_48h_entitlements SET expires_at = expires_at + INTERVAL '24 hours', updated_at = NOW() WHERE id = $1",
      [entId]
    );
    return NextResponse.json({ extended: true });
  }

  return NextResponse.json({ detail: "Unsupported action" }, { status: 400 });
}
