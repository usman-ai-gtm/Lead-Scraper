import crypto from "crypto";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

const DEFAULT_SECRET = process.env.ENCRYPTION_SECRET || "usman-ai-gtm-master-key-2026-secure-32bytes!";

export function decryptProviderSecret(encryptedPayload: string): string {
  try {
    if (!encryptedPayload || !encryptedPayload.includes(":")) return "";
    const [ivHex, cipherHex] = encryptedPayload.split(":");
    const iv = Buffer.from(ivHex, "hex");
    const key = crypto.createHash("sha256").update(DEFAULT_SECRET).digest();
    const decipher = crypto.createDecipheriv("aes-256-cbc", key, iv);
    let decrypted = decipher.update(cipherHex, "hex", "utf8");
    decrypted += decipher.final("utf8");
    return decrypted;
  } catch (e) {
    return "";
  }
}

export function encryptProviderSecret(plaintext: string): string {
  try {
    const key = crypto.createHash("sha256").update(DEFAULT_SECRET).digest();
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);
    let encrypted = cipher.update(plaintext, "utf8", "hex");
    encrypted += cipher.final("hex");
    return iv.toString("hex") + ":" + encrypted;
  } catch {
    return "";
  }
}

export function maskApiKey(k: string): string {
  if (!k || k.length <= 8) return "••••••••";
  return k.slice(0, 4) + "••••••••" + k.slice(-4);
}

/**
 * Resolves an active provider key, checking DB credentials first, then falling back to process.env.
 */
export async function resolveProviderKey(providerKey: string, envVarName?: string): Promise<string> {
  // 1. Check database credentials
  if (isNeonConfigured()) {
    try {
      const sql = getNeonSql();
      if (sql) {
        const rows = await sql.query(
          "SELECT api_key_encrypted, is_enabled FROM owner_provider_credentials WHERE provider_key = $1 LIMIT 1",
          [providerKey]
        );
        if (rows && rows.length > 0 && rows[0].is_enabled && rows[0].api_key_encrypted) {
          const dec = decryptProviderSecret(rows[0].api_key_encrypted);
          if (dec && dec.length > 5) return dec.trim();
        }
      }
    } catch {}
  }

  // 2. Check process.env fallback
  if (envVarName && process.env[envVarName]) {
    const envVal = String(process.env[envVarName] || "").trim();
    if (envVal && !envVal.startsWith("your_") && envVal.length > 5) {
      return envVal;
    }
  }

  return "";
}

/**
 * Updates provider health status in Neon DB
 */
export async function recordProviderHealth(
  providerKey: string,
  status: string,
  latencyMs: number,
  errorMessage?: string
) {
  if (!isNeonConfigured()) return;
  try {
    const sql = getNeonSql();
    if (!sql) return;
    await sql.query(
      `UPDATE owner_provider_credentials
       SET health_status = $1,
           last_test_latency_ms = $2,
           last_tested_at = NOW(),
           last_error_message = $3,
           updated_at = NOW()
       WHERE provider_key = $4`,
      [status, latencyMs, errorMessage || null, providerKey]
    );
  } catch {}
}
