import crypto from "crypto";
import { getCurrentUserFromRequest, createJwtToken } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export async function verifyStrictMasterOwner(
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

  const sql = getNeonSql()!;
  const rows = await sql.query(
    `SELECT id, email, full_name, role, account_type, status, plan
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

  // STRICT check: ONLY true Master Owner (never normal USER or ordinary ADMIN)
  const isTrueMasterOwner =
    statusUpper === "ACTIVE" &&
    (typeUpper === "MASTER_OWNER" || roleUpper === "SUPER_ADMIN");

  if (!isTrueMasterOwner) {
    // Allow non-owner access if granted via subscription tier OR explicit Private Feature Client Access
    if (!options?.isAgentRequest) {
      const { requireV3Feature } = await import("@/lib/v3-entitlements");
      const { checkPrivateFeatureAccess } = await import("@/lib/private-features");
      const gate = await requireV3Feature(req, "google_maps_research_studio", { routePath: "/api/admin/maps-research" });
      if (gate.allowed) {
        return { ok: true, status: 200, ownerUser: dbUser, tokenUser };
      }
      const privRes = await checkPrivateFeatureAccess(dbUser, "google_maps_research_studio").catch(() => ({ allowed: false }));
      if (privRes?.allowed && statusUpper === "ACTIVE") {
        return { ok: true, status: 200, ownerUser: dbUser, tokenUser };
      }
      return {
        ok: false,
        status: gate.statusCode || 403,
        detail: gate.detail || "Forbidden: Google Maps Research Studio is restricted to Master Owner.",
      };
    }
    return {
      ok: false,
      status: 403,
      detail: "Forbidden: Strictly restricted to Master Owner account.",
    };
  }

  // Enforce agent token version check so revoked / old agent tokens are rejected immediately
  if (options?.isAgentRequest || tokenUser.username === "maps_agent") {
    const statusRows = await sql.query(
      "SELECT token_version FROM maps_agent_status WHERE owner_user_id = $1 LIMIT 1",
      [dbUser.id]
    ).catch(() => []);
    const activeVersion = Number(statusRows[0]?.token_version || 2);
    const tokenSv = Number(tokenUser.sv || 1);
    if (tokenSv < activeVersion) {
      return {
        ok: false,
        status: 401,
        detail: "Agent token has been revoked. Copy the fresh Launch Command from Google Maps Research Studio.",
      };
    }
  }

  return { ok: true, status: 200, ownerUser: dbUser, tokenUser };
}

export async function getOrInitAgentStatus(ownerUserId: number): Promise<{
  owner_user_id: number;
  token_version: number;
  browser_status: string;
  last_heartbeat_at: string | null;
  last_error: string | null;
}> {
  const sql = getNeonSql()!;
  const res = await sql.query(
    `INSERT INTO maps_agent_status (owner_user_id, token_version, browser_status)
     VALUES ($1, 2, 'DISCONNECTED')
     ON CONFLICT (owner_user_id) DO UPDATE SET updated_at = maps_agent_status.updated_at
     RETURNING owner_user_id, token_version, browser_status, last_heartbeat_at, last_error`,
    [ownerUserId]
  );
  const row = res[0] || {};
  return {
    owner_user_id: Number(row.owner_user_id || ownerUserId),
    token_version: Number(row.token_version || 2),
    browser_status: String(row.browser_status || "DISCONNECTED"),
    last_heartbeat_at: row.last_heartbeat_at ? String(row.last_heartbeat_at) : null,
    last_error: row.last_error ? String(row.last_error) : null,
  };
}

export function issueMasterAgentToken(ownerUser: any, tokenVersion = 2): string {
  return createJwtToken({
    sub: String(ownerUser.id),
    email: ownerUser.email,
    username: "maps_agent",
    full_name: ownerUser.full_name,
    role: ownerUser.role,
    account_type: ownerUser.account_type,
    workspace_id: 1,
    tenant_id: 1,
    sv: tokenVersion,
  });
}

/**
 * Validates that a URL is an actual individual Google Maps business listing URL
 * (NOT the homepage, NOT a generic search URL, NOT a shortened goo.gl link).
 */
export function isCanonicalMapsListingUrl(rawUrl: string): boolean {
  const val = String(rawUrl || "").trim();
  if (!val) return false;
  try {
    const u = new URL(val);
    const host = u.hostname.toLowerCase();
    if (!host.includes("google.") && !host.includes("maps.google")) return false;
    // Reject shortened share links
    if (host === "maps.app.goo.gl" || host === "goo.gl") return false;
    // Reject generic homepage or search URLs without a listing /place/ or cid
    const path = u.pathname || "";
    const hasPlacePath = path.includes("/maps/place/");
    const hasCid = u.searchParams.has("cid") || u.searchParams.has("ludocid");
    const hasFtId = val.includes("!1s0x");
    return hasPlacePath || hasCid || hasFtId;
  } catch {
    return false;
  }
}

/**
 * Produces a deterministic normalization key for deduplication within a session
 * WITHOUT mutating the full original URL stored in `full_maps_url` and `original_url`.
 */
export function normalizeMapsUrlKey(rawUrl: string): string {
  const val = String(rawUrl || "").trim();
  // Prefer Google's immutable Place feature ID (!1s0x...:0x... or ChIJ...)
  const dataIdMatch = val.match(/!1s([^!]+)/);
  if (dataIdMatch?.[1]) {
    return `fid:${decodeURIComponent(dataIdMatch[1]).toLowerCase()}`;
  }
  const cidMatch = val.match(/[?&](?:cid|ludocid)=([^&]+)/);
  if (cidMatch?.[1]) {
    return `cid:${cidMatch[1].toLowerCase()}`;
  }
  try {
    const u = new URL(val);
    const placeMatch = u.pathname.match(/\/maps\/place\/([^/@]+)/);
    if (placeMatch?.[1]) {
      return `place:${decodeURIComponent(placeMatch[1]).toLowerCase().trim()}`;
    }
    return `url:${crypto.createHash("sha256").update(u.origin + u.pathname).digest("hex").slice(0, 24)}`;
  } catch {
    return `raw:${crypto.createHash("sha256").update(val.toLowerCase()).digest("hex").slice(0, 24)}`;
  }
}
