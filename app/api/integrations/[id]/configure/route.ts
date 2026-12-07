import { NextResponse } from "next/server";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import {
  CONNECTOR_CATALOG,
  saveEncryptedSecrets,
  readDecryptedSecrets,
} from "@/lib/integrations-hub";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const connectorKey = decodeURIComponent(params.id || "").trim();
  const def = CONNECTOR_CATALOG.find((c) => c.connector_key === connectorKey);
  if (!def) {
    return NextResponse.json({ detail: `Unknown connector '${connectorKey}'` }, { status: 404 });
  }

  const gate = await requireV3Feature(req, def.required_feature, { routePath: `/api/integrations/${connectorKey}/configure` });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const body = await req.json().catch(() => ({}));
  const sql = getNeonSql()!;

  const existingRows = await sql.query(
    "SELECT * FROM integration_connections WHERE workspace_id = $1 AND connector_key = $2 LIMIT 1",
    [gate.access.workspaceId, connectorKey]
  );
  const existingConfig = existingRows[0]?.config_json || {};
  const existingSecrets = readDecryptedSecrets(existingRows[0]?.credentials_encrypted);

  const nextConfig: Record<string, any> = { ...existingConfig };
  const nextSecrets: Record<string, any> = { ...existingSecrets };

  for (const field of def.config_fields) {
    if (body[field.key] !== undefined && String(body[field.key]).trim() !== "") {
      const val = String(body[field.key]).trim();
      if (field.secret) {
        nextSecrets[field.key] = val;
      } else {
        nextConfig[field.key] = val;
      }
    }
  }

  const { encrypted, preview } = saveEncryptedSecrets(nextSecrets);

  await sql.query(
    `INSERT INTO integration_connections (
       workspace_id, user_id, connector_key, display_name, category, auth_type,
       config_json, credentials_encrypted, masked_preview, status, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, 'CONFIGURED', NOW())
     ON CONFLICT (workspace_id, connector_key) DO UPDATE SET
       config_json = EXCLUDED.config_json,
       credentials_encrypted = COALESCE(NULLIF(EXCLUDED.credentials_encrypted, ''), integration_connections.credentials_encrypted),
       masked_preview = EXCLUDED.masked_preview,
       status = 'CONFIGURED',
       updated_at = NOW()`,
    [
      gate.access.workspaceId,
      gate.access.userId,
      connectorKey,
      def.name,
      def.category,
      def.auth_type,
      JSON.stringify(nextConfig),
      encrypted,
      preview,
    ]
  );

  await sql.query(
    `INSERT INTO integration_logs (workspace_id, connector_key, action, status, detail)
     VALUES ($1, $2, 'CONFIGURE', 'SUCCESS', 'Credentials encrypted and saved cleanly')`,
    [gate.access.workspaceId, connectorKey]
  ).catch(() => {});

  return NextResponse.json({
    status: "CONFIGURED",
    connector_key: connectorKey,
    masked_preview: preview,
    message: `${def.name} saved securely (encrypted in Neon DB). Run Test Connection to verify live connectivity.`,
  });
}
