import { getCurrentUserFromRequest, createJwtToken } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { execEnrichmentSql } from "@/lib/enrichment-auth";

export const WA_VERIFY_FEATURE_KEY = "whatsapp_verification_studio";

export function getWaVerifySql() {
  const rawSql = getNeonSql();
  if (!rawSql) return null;
  return {
    query: (text: string, params: any[] = []) => execEnrichmentSql(rawSql, text, params, 2),
  };
}

/**
 * STRICT Master Owner-Only Verification for WhatsApp Number Verification Studio.
 * Enforced on backend APIs, worker endpoints, exports, and database mutations.
 * Never trusts client-supplied roles or allows normal clients / ordinary ADMINs.
 */
export async function verifyStrictWhatsAppOwner(
  req: Request,
  options?: { isWorkerRequest?: boolean }
): Promise<{
  ok: boolean;
  status: number;
  detail?: string;
  ownerUser?: any;
  workspaceId?: number;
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
    return { ok: false, status: 503, detail: "Database not configured" };
  }

  const sql = getWaVerifySql()!;
  const rows = await sql.query(
    `SELECT id, email, full_name, role, account_type, status, plan, workspace_id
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
    return {
      ok: false,
      status: 403,
      detail: "Forbidden: Strictly restricted to verified Master Owner account.",
    };
  }

  // Respect explicit DISABLED governance override in private_features
  const pfRows = await sql
    .query("SELECT access_level FROM private_features WHERE feature_key = $1 LIMIT 1", [WA_VERIFY_FEATURE_KEY])
    .catch(() => []);
  if (String(pfRows?.[0]?.access_level || "").toUpperCase() === "DISABLED") {
    return {
      ok: false,
      status: 403,
      detail: "WhatsApp Number Verification Studio is currently DISABLED in Private Features.",
    };
  }

  if (options?.isWorkerRequest || tokenUser.username === "wa_verify_worker") {
    const statusRows = await sql
      .query("SELECT token_version FROM wa_verify_worker_status WHERE owner_user_id = $1 LIMIT 1", [dbUser.id])
      .catch(() => []);
    const activeVersion = Number(statusRows?.[0]?.token_version || 1);
    const tokenSv = Number(tokenUser.sv || 1);
    if (tokenSv < activeVersion) {
      return {
        ok: false,
        status: 401,
        detail: "Worker token revoked or rotated. Copy the updated Launch Command from WhatsApp Number Verification Studio.",
      };
    }
  }

  return {
    ok: true,
    status: 200,
    ownerUser: dbUser,
    workspaceId: Number(dbUser.workspace_id || 5),
  };
}

export async function getOrInitWaWorkerStatus(sql: any, ownerUserId: number) {
  const res = await sql.query(
    `INSERT INTO wa_verify_worker_status (owner_user_id, token_version, worker_status)
     VALUES ($1, 1, 'DISCONNECTED')
     ON CONFLICT (owner_user_id) DO UPDATE SET updated_at = wa_verify_worker_status.updated_at
     RETURNING *`,
    [ownerUserId]
  );
  const row = res[0];
  let liveConnected = false;
  if (row?.last_heartbeat_at && String(row.worker_status || "").toUpperCase() !== "DISCONNECTED") {
    const ageMs = Date.now() - new Date(row.last_heartbeat_at).getTime();
    liveConnected = ageMs <= 45000;
  }
  return {
    ...row,
    is_live_connected: liveConnected,
    effective_status: liveConnected ? row.worker_status : "DISCONNECTED",
  };
}

export function issueWaWorkerToken(ownerUser: any, tokenVersion: number): string {
  return createJwtToken({
    sub: String(ownerUser.id),
    email: ownerUser.email,
    username: "wa_verify_worker",
    account_type: ownerUser.account_type || "MASTER_OWNER",
    full_name: ownerUser.full_name || "Master Owner",
    role: ownerUser.role || "SUPER_ADMIN",
    workspace_id: Number(ownerUser.workspace_id || 5),
    tenant_id: Number(ownerUser.workspace_id || 5),
    status: ownerUser.status || "ACTIVE",
    plan: ownerUser.plan || "OWNER_LIFETIME",
    sv: tokenVersion,
  });
}

export async function recomputeWaBatchStats(sql: any, batchId: string) {
  const [aggRows, batchRows] = await Promise.all([
    sql.query(
      `SELECT
         COUNT(*)::int AS total_records,
         COUNT(*) FILTER (WHERE is_duplicate = TRUE)::int AS duplicate_records,
         COUNT(*) FILTER (WHERE whatsapp_status = 'WHATSAPP_AVAILABLE')::int AS whatsapp_available_count,
         COUNT(*) FILTER (WHERE whatsapp_status = 'WHATSAPP_NOT_AVAILABLE')::int AS whatsapp_not_available_count,
         COUNT(*) FILTER (WHERE whatsapp_status = 'INVALID_NUMBER')::int AS invalid_number_count,
         COUNT(*) FILTER (WHERE whatsapp_status = 'UNKNOWN')::int AS unknown_count,
         COUNT(*) FILTER (WHERE whatsapp_status = 'VERIFICATION_FAILED')::int AS verification_failed_count,
         COUNT(*) FILTER (WHERE whatsapp_status = 'PENDING' OR job_status IN ('PENDING','QUEUED','PROCESSING'))::int AS pending_count,
         COUNT(*) FILTER (WHERE job_status = 'COMPLETED' AND whatsapp_status != 'PENDING')::int AS processed_count,
         COUNT(*) FILTER (WHERE job_status = 'PROCESSING')::int AS processing_count,
         COUNT(*) FILTER (WHERE job_status = 'QUEUED')::int AS queued_only_count,
         COUNT(*) FILTER (WHERE job_status IN ('PENDING','QUEUED'))::int AS queued_or_pending_count,
         MAX(verified_at) AS last_successful_at
       FROM wa_verification_records
       WHERE batch_id = $1`,
      [batchId]
    ),
    sql.query("SELECT * FROM wa_verification_batches WHERE id = $1 LIMIT 1", [batchId]),
  ]);

  const a = aggRows?.[0] || {};
  const b = batchRows?.[0];
  if (!b) return null;

  const curStatus = String(b.status || "READY").toUpperCase();
  const selectedOnly = String(b.checkpoint_json?.selected_only || "false") === "true";
  let nextStatus = curStatus;
  let nextCheckpoint = b.checkpoint_json || {};

  const total = Number(a.total_records || 0);
  const queuedOnly = Number(a.queued_only_count || 0);
  const queuedOrPending = Number(a.queued_or_pending_count || 0);
  const processing = Number(a.processing_count || 0);
  const failedCount = Number(a.verification_failed_count || 0);
  const processed = Number(a.processed_count || 0);

  if (!["PAUSED", "STOPPED"].includes(curStatus)) {
    if (processing > 0) {
      nextStatus = "RUNNING";
    } else if (selectedOnly && curStatus === "RUNNING" && queuedOnly === 0) {
      // Targeted Verify Selected / Retry Unknown / Retry Failed finished all QUEUED records cleanly
      nextCheckpoint = { ...nextCheckpoint, selected_only: false };
      nextStatus = queuedOrPending > 0 ? "READY" : failedCount > 0 ? "COMPLETED_WITH_ERRORS" : "COMPLETED";
    } else if (queuedOrPending > 0) {
      nextStatus = curStatus === "RUNNING" ? "RUNNING" : "READY";
    } else if (total > 0 && queuedOrPending === 0 && processing === 0) {
      if (failedCount > 0 && processed === 0) nextStatus = "FAILED";
      else if (failedCount > 0) nextStatus = "COMPLETED_WITH_ERRORS";
      else nextStatus = "COMPLETED";
    }
  }

  const upd = await sql.query(
    `UPDATE wa_verification_batches
     SET status = $2,
         checkpoint_json = $13::jsonb,
         total_records = $3,
         duplicate_records = $4,
         whatsapp_available_count = $5,
         whatsapp_not_available_count = $6,
         invalid_number_count = $7,
         unknown_count = $8,
         verification_failed_count = $9,
         pending_count = $10,
         processed_count = $11,
         last_successful_at = COALESCE($12, last_successful_at),
         completed_at = CASE WHEN $2 IN ('COMPLETED','COMPLETED_WITH_ERRORS','FAILED','STOPPED') THEN COALESCE(completed_at, NOW()) ELSE NULL END,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      batchId,
      nextStatus,
      total,
      Number(a.duplicate_records || 0),
      Number(a.whatsapp_available_count || 0),
      Number(a.whatsapp_not_available_count || 0),
      Number(a.invalid_number_count || 0),
      Number(a.unknown_count || 0),
      failedCount,
      Number(a.pending_count || 0),
      processed,
      a.last_successful_at || null,
      JSON.stringify(nextCheckpoint),
    ]
  );
  return upd?.[0] || null;
}

export async function logWaVerificationEvent(
  sql: any,
  params: {
    batchId?: string | null;
    recordId?: number | null;
    ownerUserId: number;
    eventType: string;
    status?: "INFO" | "SUCCESS" | "WARN" | "ERROR";
    provider?: string | null;
    message: string;
    meta?: Record<string, any>;
  }
) {
  await sql
    .query(
      `INSERT INTO wa_verification_logs (batch_id, record_id, owner_user_id, event_type, status, provider, message, meta_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [
        params.batchId || null,
        params.recordId || null,
        params.ownerUserId,
        params.eventType,
        params.status || "INFO",
        params.provider || null,
        String(params.message || "").slice(0, 1200),
        JSON.stringify(params.meta || {}),
      ]
    )
    .catch(() => {});
}
