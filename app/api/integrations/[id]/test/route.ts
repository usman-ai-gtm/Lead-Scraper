import { NextResponse } from "next/server";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import {
  CONNECTOR_CATALOG,
  readDecryptedSecrets,
  testConnectorLive,
} from "@/lib/integrations-hub";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const connectorKey = decodeURIComponent(params.id || "").trim();
  const keyNormalized = connectorKey === "google" ? "gmail" : connectorKey;
  const def = CONNECTOR_CATALOG.find((c) => c.connector_key === keyNormalized);
  if (!def) {
    return NextResponse.json({ status: "unsupported", error: `Unknown connector '${connectorKey}'` }, { status: 404 });
  }

  const gate = await requireV3Feature(req, def.required_feature, { routePath: `/api/integrations/${keyNormalized}/test` });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  }

  const sql = isNeonConfigured() ? getNeonSql() : null;
  let configJson: Record<string, any> = {};
  let secretsJson: Record<string, any> = {};

  if (sql && keyNormalized !== "gmail") {
    const rows = await sql.query(
      "SELECT config_json, credentials_encrypted FROM integration_connections WHERE workspace_id = $1 AND connector_key = $2 LIMIT 1",
      [gate.access.workspaceId, keyNormalized]
    );
    if (rows[0]) {
      configJson = rows[0].config_json || {};
      secretsJson = readDecryptedSecrets(rows[0].credentials_encrypted);
    }
  }

  const result = await testConnectorLive({
    connectorKey: keyNormalized,
    workspaceId: gate.access.workspaceId,
    configJson,
    secretsJson,
  });

  if (sql && keyNormalized !== "gmail") {
    await sql
      .query(
        `UPDATE integration_connections
         SET status = $3, last_tested_at = NOW(), last_error = $4, updated_at = NOW()
         WHERE workspace_id = $1 AND connector_key = $2`,
        [gate.access.workspaceId, keyNormalized, result.status, result.ok ? null : result.detail]
      )
      .catch(() => {});

    await sql
      .query(
        `INSERT INTO integration_logs (workspace_id, connector_key, action, status, detail)
         VALUES ($1, $2, 'TEST', $3, $4)`,
        [gate.access.workspaceId, keyNormalized, result.status, result.detail]
      )
      .catch(() => {});
  }

  return NextResponse.json({
    connector_key: keyNormalized,
    status: result.status,
    ok: result.ok,
    detail: result.detail,
  });
}
