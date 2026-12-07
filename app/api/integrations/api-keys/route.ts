import { NextResponse } from "next/server";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { generateDeveloperApiKey } from "@/lib/integrations-hub";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const gate = await requireV3Feature(req, "developer_api", { routePath: "/api/integrations/api-keys" });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const body = await req.json().catch(() => ({}));
  const name = String(body.name || "Production API Key").trim().slice(0, 120);
  const scopes = Array.isArray(body.scopes) && body.scopes.length > 0 ? body.scopes : ["leads:read", "leads:write", "workflows:trigger"];

  const { rawKey, prefix, hash } = generateDeveloperApiKey();
  const sql = getNeonSql()!;
  const inserted = await sql.query(
    `INSERT INTO developer_api_keys (workspace_id, user_id, name, key_prefix, key_hash, scopes_json)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     RETURNING id, name, key_prefix, scopes_json, is_active, created_at`,
    [gate.access.workspaceId, gate.access.userId, name, prefix, hash, JSON.stringify(scopes)]
  );

  return NextResponse.json({
    status: "success",
    api_key: inserted[0],
    plaintext_key: rawKey, // Shown ONLY once at creation
  });
}

export async function DELETE(req: Request) {
  const gate = await requireV3Feature(req, "developer_api", { routePath: "/api/integrations/api-keys" });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const url = new URL(req.url);
  const id = parseInt(url.searchParams.get("id") || "", 10);
  if (Number.isNaN(id)) return NextResponse.json({ detail: "Valid id required" }, { status: 400 });

  const sql = getNeonSql()!;
  await sql.query("UPDATE developer_api_keys SET is_active = FALSE WHERE id = $1 AND workspace_id = $2", [id, gate.access.workspaceId]);
  return NextResponse.json({ status: "revoked", id });
}
