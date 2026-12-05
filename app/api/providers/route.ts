import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, isAuthorizedOwner } from "@/lib/serverless-auth";
import { USMAN_DEFAULT_29_PROVIDERS } from "@/lib/default-providers";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { encryptProviderSecret, maskApiKey, resolveProviderKey } from "@/lib/provider-credentials";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  if (!isAuthorizedOwner(user)) {
    return NextResponse.json(
      { detail: "Forbidden: Administrator role required to view API engine configurations." },
      { status: 403 }
    );
  }

  // Load existing credentials from DB if available
  let dbRows: any[] = [];
  if (isNeonConfigured()) {
    try {
      const sql = getNeonSql();
      if (sql) {
        dbRows = await sql.query("SELECT * FROM owner_provider_credentials ORDER BY priority ASC, id ASC");
      }
    } catch {}
  }

  const dbMap = new Map<string, any>();
  for (const row of dbRows) {
    dbMap.set(row.provider_key, row);
  }

  const providers = USMAN_DEFAULT_29_PROVIDERS.map((p, idx) => {
    const dbRow = dbMap.get(p.providerKey);
    const envVal = p.envVar ? (process.env[p.envVar] || "").trim() : "";
    const hasKey = Boolean(dbRow?.api_key_encrypted || (envVal && !envVal.startsWith("your_") && envVal.length > 5));

    let maskedKey = "Not Configured";
    if (dbRow?.masked_key) {
      maskedKey = dbRow.masked_key;
    } else if (hasKey && envVal) {
      maskedKey = maskApiKey(envVal);
    }

    const isEnabled = dbRow ? Boolean(dbRow.is_enabled) : hasKey;
    const healthStatus = dbRow?.health_status || (hasKey ? "CONFIGURED" : "STANDBY");

    return {
      id: p.id,
      provider_key: p.providerKey,
      provider_name: p.name,
      provider_type: p.category,
      category: p.category,
      model_name: p.model,
      env_var: p.envVar,
      description: p.description,
      masked_key: maskedKey,
      has_key: hasKey,
      enabled: isEnabled,
      priority: dbRow?.priority || p.defaultPriority || idx + 1,
      latency: dbRow?.last_test_latency_ms || 0,
      status: isEnabled ? (healthStatus === "CONNECTED" ? "CONNECTED" : healthStatus) : "DISABLED",
      last_tested_at: dbRow?.last_tested_at || null,
      last_error: dbRow?.last_error_message || null,
    };
  });

  return NextResponse.json({ providers });
}

export async function POST(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user || !isAuthorizedOwner(user)) {
    return NextResponse.json(
      { detail: "Forbidden: Administrator role required to modify API engine configurations." },
      { status: 403 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { provider_id, provider_key, api_key, model_name, is_enabled, priority } = body;

    const targetDef = USMAN_DEFAULT_29_PROVIDERS.find(
      (p) => (provider_id && p.id === Number(provider_id)) || (provider_key && p.providerKey === provider_key)
    );

    if (!targetDef) {
      return NextResponse.json({ error: "Provider not recognized in registry" }, { status: 400 });
    }

    if (isNeonConfigured()) {
      const sql = getNeonSql();
      if (sql) {
        if (api_key) {
          const enc = encryptProviderSecret(api_key.trim());
          const masked = maskApiKey(api_key.trim());
          await sql.query(
            `INSERT INTO owner_provider_credentials (
              provider_key, provider_name, category, model_name, env_var_name,
              api_key_encrypted, masked_key, is_enabled, health_status, updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, true, 'UNKNOWN', NOW())
            ON CONFLICT (provider_key) DO UPDATE SET
              api_key_encrypted = EXCLUDED.api_key_encrypted,
              masked_key = EXCLUDED.masked_key,
              model_name = COALESCE(EXCLUDED.model_name, owner_provider_credentials.model_name),
              is_enabled = true,
              updated_at = NOW()`,
            [targetDef.providerKey, targetDef.name, targetDef.category, model_name || targetDef.model, targetDef.envVar, enc, masked]
          );
        } else if (is_enabled !== undefined || priority !== undefined) {
          if (is_enabled !== undefined) {
            await sql.query(
              "UPDATE owner_provider_credentials SET is_enabled = $1, updated_at = NOW() WHERE provider_key = $2",
              [Boolean(is_enabled), targetDef.providerKey]
            );
          }
          if (priority !== undefined) {
            await sql.query(
              "UPDATE owner_provider_credentials SET priority = $1, updated_at = NOW() WHERE provider_key = $2",
              [Math.max(1, Number(priority) || 1), targetDef.providerKey]
            );
          }
        }
      }
    }

    return NextResponse.json({
      status: "success",
      message: `${targetDef.name} configuration updated securely.`,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to update provider configuration" }, { status: 500 });
  }
}
