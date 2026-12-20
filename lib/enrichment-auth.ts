import crypto from "crypto";
import { getCurrentUserFromRequest, createJwtToken } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature, V3FeatureKey } from "@/lib/v3-entitlements";
import { checkPrivateFeatureAccess } from "@/lib/private-features";
import { isQuotaExceededError } from "@/lib/db-usage-governor";

/**
 * Retries transient Neon HTTP transport errors (such as brief UND_ERR_CONNECT_TIMEOUT)
 * without masking real SQL constraint/query errors or retrying HTTP 402 quota blocks.
 */
export async function execEnrichmentSql(sql: any, query: string, params: any[] = [], retries = 2): Promise<any[]> {
  let lastErr: any;
  for (let i = 0; i <= retries; i++) {
    try {
      return await sql.query(query, params);
    } catch (err: any) {
      if (isQuotaExceededError(err)) throw err;
      lastErr = err;
      const msg = String(err?.message || "");
      const causeCode = String(err?.sourceError?.cause?.code || err?.cause?.code || "");
      const isTransientTransport =
        msg.includes("fetch failed") ||
        msg.includes("Error connecting to database") ||
        causeCode === "UND_ERR_CONNECT_TIMEOUT" ||
        causeCode === "ECONNRESET" ||
        causeCode === "ETIMEDOUT";
      if (!isTransientTransport || i === retries) throw err;
      await new Promise((r) => setTimeout(r, 250 * (i + 1)));
    }
  }
  throw lastErr;
}

export function getEnrichmentSql() {
  const rawSql = getNeonSql();
  if (!rawSql) return null;
  return {
    query: (text: string, params: any[] = []) => execEnrichmentSql(rawSql, text, params, 2),
  };
}

export async function verifyStrictEnrichmentOwner(
  req: Request,
  options?: { isAgentRequest?: boolean }
): Promise<{
  ok: boolean;
  status: number;
  detail?: string;
  ownerUser?: any;
  tokenUser?: any;
}> {
  const tokenUser = getCurrentUserFromRequest(req);
  if (!tokenUser) {
    return { ok: false, status: 401, detail: "Authentication required" };
  }

  const userId = Number(tokenUser.id || tokenUser.sub);
  if (!userId || Number.isNaN(userId)) {
    return { ok: false, status: 403, detail: "Master Owner access required" };
  }

  if (!isNeonConfigured()) {
    return { ok: false, status: 500, detail: "Database not configured" };
  }

  const sql = getEnrichmentSql()!;
  const rows = await sql.query(
    `SELECT id, email, full_name, role, account_type, status, plan, workspace_id, subscription_expires_at
     FROM users WHERE id = $1 LIMIT 1`,
    [userId]
  );

  if (!rows || rows.length === 0) {
    return { ok: false, status: 403, detail: "Account not found" };
  }

  const dbUser = rows[0];
  const roleUpper = String(dbUser.role || "").toUpperCase();
  const typeUpper = String(dbUser.account_type || "").toUpperCase();
  const statusUpper = String(dbUser.status || "").toUpperCase();

  const isTrueMasterOwner =
    statusUpper === "ACTIVE" &&
    (typeUpper === "MASTER_OWNER" || roleUpper === "SUPER_ADMIN");

  if (!isTrueMasterOwner) {
    if (options?.isAgentRequest || tokenUser.username === "enrichment_agent") {
      return {
        ok: false,
        status: 403,
        detail: "Forbidden: Worker token restricted to verified Master Owner account.",
      };
    }
    const privRes = await checkPrivateFeatureAccess(dbUser, "business_contact_enrichment_studio").catch(() => ({ allowed: false }));
    const notExpired =
      !dbUser.subscription_expires_at ||
      Number.isNaN(Date.parse(dbUser.subscription_expires_at)) ||
      Date.parse(dbUser.subscription_expires_at) > Date.now();
    if (!(privRes?.allowed && statusUpper === "ACTIVE" && notExpired)) {
      return {
        ok: false,
        status: 403,
        detail: "Forbidden: Strictly restricted to verified Master Owner or explicitly authorized Private Feature client.",
      };
    }
  }

  if (options?.isAgentRequest || tokenUser.username === "enrichment_agent") {
    const statusRows = await sql.query(
      "SELECT token_version FROM enrichment_agent_status WHERE owner_user_id = $1 LIMIT 1",
      [dbUser.id]
    ).catch(() => []);
    const activeVersion = Number(statusRows[0]?.token_version || 1);
    const tokenSv = Number(tokenUser.sv || 1);
    if (tokenSv < activeVersion) {
      return {
        ok: false,
        status: 401,
        detail: "Enrichment worker token has been revoked. Copy the fresh Launch Command from Business Contact Enrichment Studio.",
      };
    }
  }

  return { ok: true, status: 200, ownerUser: dbUser, tokenUser };
}

/**
 * Authorizes workspace-scoped Enrichment or Lead Distribution tools for:
 * 1. Verified active Master Owner (full access to Owner's own workspace/records), OR
 * 2. Eligible authenticated client whose active subscription plan OR Private Feature grant unlocks `featureKey`,
 *    strictly isolated to that client's own userId and workspaceId.
 */
export async function verifyWorkspaceToolOrOwnerAccess(
  req: Request,
  featureKey: V3FeatureKey,
  privateFeatureKey: string
): Promise<{
  ok: boolean;
  status: number;
  detail?: string;
  isMasterOwner: boolean;
  ownerUser?: any;
}> {
  const gate = await requireV3Feature(req, featureKey, { routePath: `/api/workspace-tool/${featureKey}` });
  if (!gate.access || !gate.access.authenticated || !gate.access.userId) {
    return {
      ok: false,
      status: gate.statusCode || 401,
      detail: gate.detail || "Authentication required",
      isMasterOwner: false,
    };
  }
  if (gate.access.isMasterOwner) {
    return {
      ok: true,
      status: 200,
      isMasterOwner: true,
      ownerUser: {
        id: gate.access.userId,
        workspace_id: gate.access.workspaceId,
        email: gate.access.userRecord?.email,
        username: gate.access.userRecord?.username,
        role: "SUPER_ADMIN",
        account_type: "MASTER_OWNER",
      },
    };
  }
  if (gate.allowed) {
    return {
      ok: true,
      status: 200,
      isMasterOwner: false,
      ownerUser: {
        id: gate.access.userId,
        workspace_id: gate.access.workspaceId,
        email: gate.access.userRecord?.email,
        username: gate.access.userRecord?.username,
        role: gate.access.userRecord?.role || "CLIENT",
        account_type: gate.access.userRecord?.account_type || "CLIENT",
      },
    };
  }
  const privRes = await checkPrivateFeatureAccess(
    gate.access.userRecord || { id: gate.access.userId },
    privateFeatureKey
  ).catch(() => ({ allowed: false, reason: "ERROR" }));
  if (privRes?.allowed && !gate.access.isLocked && !gate.access.isExpired) {
    return {
      ok: true,
      status: 200,
      isMasterOwner: false,
      ownerUser: {
        id: gate.access.userId,
        workspace_id: gate.access.workspaceId,
        email: gate.access.userRecord?.email,
        username: gate.access.userRecord?.username,
        role: gate.access.userRecord?.role || "CLIENT",
        account_type: gate.access.userRecord?.account_type || "CLIENT",
      },
    };
  }
  return {
    ok: false,
    status: gate.statusCode || 403,
    detail: gate.detail || "Forbidden: Plan upgrade or Owner grant required.",
    isMasterOwner: false,
  };
}

export async function getOrInitEnrichmentAgentStatus(ownerUserId: number): Promise<{
  owner_user_id: number;
  token_version: number;
  worker_status: string;
  active_batch_id: string | null;
  browser_ready: boolean;
  active_workers: number;
  last_heartbeat_at: string | null;
  last_error: string | null;
}> {
  const sql = getEnrichmentSql()!;
  const res = await sql.query(
    `INSERT INTO enrichment_agent_status (owner_user_id, token_version, worker_status)
     VALUES ($1, 1, 'DISCONNECTED')
     ON CONFLICT (owner_user_id) DO UPDATE SET updated_at = enrichment_agent_status.updated_at
     RETURNING owner_user_id, token_version, worker_status, active_batch_id, browser_ready, active_workers, last_heartbeat_at, last_error`,
    [ownerUserId]
  );
  const row = res[0] || {};
  return {
    owner_user_id: Number(row.owner_user_id || ownerUserId),
    token_version: Number(row.token_version || 1),
    worker_status: String(row.worker_status || "DISCONNECTED"),
    active_batch_id: row.active_batch_id ? String(row.active_batch_id) : null,
    browser_ready: Boolean(row.browser_ready),
    active_workers: Number(row.active_workers || 0),
    last_heartbeat_at: row.last_heartbeat_at ? String(row.last_heartbeat_at) : null,
    last_error: row.last_error ? String(row.last_error) : null,
  };
}

export function issueEnrichmentAgentToken(ownerUser: any, tokenVersion = 1): string {
  return createJwtToken({
    sub: String(ownerUser.id),
    email: ownerUser.email,
    username: "enrichment_agent",
    full_name: ownerUser.full_name,
    role: ownerUser.role,
    account_type: ownerUser.account_type,
    workspace_id: 1,
    tenant_id: 1,
    sv: tokenVersion,
  });
}

export async function getEnrichmentFilterCounts(sql: any, batchId: string) {
  const statsRows = await sql.query(
    `SELECT
       COUNT(*)::int AS total_valid_urls,
       COUNT(*) FILTER (WHERE job_status IN ('COMPLETED', 'FAILED', 'BLOCKED_CAPTCHA', 'SKIPPED'))::int AS total_processed,
       COUNT(*) FILTER (WHERE job_status = 'COMPLETED')::int AS total_succeeded,
       COUNT(*) FILTER (WHERE job_status IN ('FAILED', 'BLOCKED_CAPTCHA'))::int AS total_failed,
       COUNT(*) FILTER (WHERE job_status IN ('PENDING', 'PROCESSING'))::int AS total_pending,
       COUNT(*) FILTER (WHERE has_email = TRUE)::int AS with_email,
       COUNT(*) FILTER (WHERE has_phone = TRUE)::int AS with_phone,
       COUNT(*) FILTER (WHERE has_website = TRUE)::int AS with_website,
       COUNT(*) FILTER (WHERE has_email = TRUE AND has_phone = TRUE)::int AS with_email_and_phone,
       COUNT(*) FILTER (WHERE has_email = TRUE AND has_phone = TRUE AND has_website = TRUE)::int AS with_all_three,
       COUNT(*) FILTER (WHERE has_email = TRUE AND has_website = TRUE)::int AS with_email_and_website,
       COUNT(*) FILTER (WHERE has_phone = TRUE AND has_website = TRUE)::int AS with_phone_and_website,
       COUNT(*) FILTER (WHERE has_email = FALSE AND has_phone = FALSE AND has_website = FALSE)::int AS with_no_contact,
       COUNT(*) FILTER (WHERE has_review_insights = TRUE)::int AS with_reviews,
       COUNT(*) FILTER (WHERE has_personalized_email = TRUE)::int AS with_personalized_emails
     FROM enrichment_items
     WHERE batch_id = $1`,
    [batchId]
  );
  const s = statsRows[0] || {};
  return {
    raw: s,
    filterCounts: {
      all: Number(s.total_valid_urls || 0),
      only_phone: Number(s.with_phone || 0),
      only_email: Number(s.with_email || 0),
      only_website: Number(s.with_website || 0),
      phone_email: Number(s.with_email_and_phone || 0),
      phone_website: Number(s.with_phone_and_website || 0),
      email_website: Number(s.with_email_and_website || 0),
      phone_email_website: Number(s.with_all_three || 0),
      no_contact: Number(s.with_no_contact || 0),
    },
  };
}

/**
 * Recomputes authoritative aggregate counters & completion status for a batch from Neon rows.
 */
export async function recomputeEnrichmentBatchStats(sql: any, batchId: string) {
  const { raw: s, filterCounts } = await getEnrichmentFilterCounts(sql, batchId);

  const errRows = await sql.query(
    `SELECT
       COUNT(*) FILTER (WHERE error_type = 'DUPLICATE_URL')::int AS total_duplicate_urls,
       COUNT(*) FILTER (WHERE error_type IN ('INVALID_URL', 'UNSUPPORTED_URL'))::int AS total_invalid_urls
     FROM enrichment_import_errors
     WHERE batch_id = $1`,
    [batchId]
  );

  const e = errRows[0] || {};

  const updatedRows = await sql.query(
    `UPDATE enrichment_batches
     SET total_valid_urls = $1,
         total_duplicate_urls = GREATEST(total_duplicate_urls, $2),
         total_invalid_urls = GREATEST(total_invalid_urls, $3),
         total_processed = $4,
         total_succeeded = $5,
         total_failed = $6,
         total_pending = $7,
         with_email = $8,
         with_phone = $9,
         with_website = $10,
         with_email_and_phone = $11,
         with_all_three = $12,
         status = CASE
           WHEN status = 'RUNNING' AND $7 = 0 THEN 'COMPLETED'
           ELSE status
         END,
         completed_at = CASE
           WHEN status = 'RUNNING' AND $7 = 0 THEN COALESCE(completed_at, NOW())
           ELSE completed_at
         END,
         updated_at = NOW()
     WHERE id = $13
     RETURNING *`,
    [
      Number(s.total_valid_urls || 0),
      Number(e.total_duplicate_urls || 0),
      Number(e.total_invalid_urls || 0),
      Number(s.total_processed || 0),
      Number(s.total_succeeded || 0),
      Number(s.total_failed || 0),
      Number(s.total_pending || 0),
      Number(s.with_email || 0),
      Number(s.with_phone || 0),
      Number(s.with_website || 0),
      Number(s.with_email_and_phone || 0),
      Number(s.with_all_three || 0),
      batchId,
    ]
  );

  return {
    batch: updatedRows[0] || null,
    filterCounts,
  };
}
