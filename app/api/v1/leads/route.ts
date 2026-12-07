import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { resolveAuthoritativeV3Access } from "@/lib/v3-entitlements";

export const dynamic = "force-dynamic";

async function authenticateDeveloperApiKey(req: Request) {
  const header = req.headers.get("authorization") || req.headers.get("x-api-key") || "";
  const rawKey = header.replace(/^Bearer\s+/i, "").trim();
  if (!rawKey || !rawKey.startsWith("usm_live_")) {
    return { ok: false as const, status: 401, detail: "Valid API key required (Authorization: Bearer usm_live_...)" };
  }
  if (!isNeonConfigured()) {
    return { ok: false as const, status: 503, detail: "Database unavailable" };
  }
  const hash = crypto.createHash("sha256").update(rawKey).digest("hex");
  const sql = getNeonSql()!;
  const rows = await sql.query(
    "SELECT id, workspace_id, user_id, scopes_json, is_active FROM developer_api_keys WHERE key_hash = $1 LIMIT 1",
    [hash]
  );
  if (!rows || rows.length === 0 || !rows[0].is_active) {
    return { ok: false as const, status: 401, detail: "Invalid or revoked API key" };
  }

  const keyRow = rows[0];
  const access = await resolveAuthoritativeV3Access({
    id: keyRow.user_id,
    _skipSessionVersionCheck: true,
  });
  if (!access || access.isLocked || (!access.isMasterOwner && !access.features.developer_api)) {
    return {
      ok: false as const,
      status: 403,
      detail: "Developer API access is disabled or plan subscription expired.",
    };
  }

  await sql.query("UPDATE developer_api_keys SET last_used_at = NOW() WHERE id = $1", [keyRow.id]).catch(() => {});
  return { ok: true as const, workspaceId: Number(keyRow.workspace_id), userId: Number(keyRow.user_id) };
}

export async function GET(req: Request) {
  const auth = await authenticateDeveloperApiKey(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getNeonSql()!;
  const url = new URL(req.url);
  const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get("limit") || "25", 10) || 25));
  const leads = await sql.query(
    `SELECT id, business_name, email, phone, website, industry, country, city, lead_score, created_at
     FROM leads WHERE workspace_id = $1 ORDER BY id DESC LIMIT $2`,
    [auth.workspaceId, limit]
  );
  return NextResponse.json({ version: "v1", workspace_id: auth.workspaceId, count: leads.length, leads });
}

export async function POST(req: Request) {
  const auth = await authenticateDeveloperApiKey(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const body = await req.json().catch(() => ({}));
  const businessName = String(body.business_name || "").trim();
  if (!businessName) return NextResponse.json({ detail: "business_name is required" }, { status: 400 });

  const sql = getNeonSql()!;
  const inserted = await sql.query(
    `INSERT INTO leads (workspace_id, business_name, email, phone, website, country, city, source, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'Developer API v1', NOW()::text)
     RETURNING id, business_name, email, phone, website, country, city, created_at`,
    [
      auth.workspaceId,
      businessName.slice(0, 180),
      body.email ? String(body.email).trim().slice(0, 180) : null,
      body.phone ? String(body.phone).trim().slice(0, 80) : null,
      body.website ? String(body.website).trim().slice(0, 240) : null,
      body.country ? String(body.country).trim().slice(0, 80) : "United States",
      body.city ? String(body.city).trim().slice(0, 80) : "",
    ]
  );
  return NextResponse.json({ version: "v1", lead: inserted[0] }, { status: 201 });
}
