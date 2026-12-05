import crypto from "crypto";
import { getCurrentUserFromRequest, createJwtToken } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export async function verifyStrictMasterOwner(req: Request): Promise<{
  ok: boolean;
  status: number;
  detail?: string;
  ownerUser?: any;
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
    return {
      ok: false,
      status: 403,
      detail: "Forbidden: Strictly restricted to Master Owner account.",
    };
  }

  return { ok: true, status: 200, ownerUser: dbUser };
}

export function issueMasterAgentToken(ownerUser: any): string {
  return createJwtToken({
    sub: String(ownerUser.id),
    email: ownerUser.email,
    full_name: ownerUser.full_name,
    role: ownerUser.role,
    account_type: ownerUser.account_type,
    workspace_id: 1,
    tenant_id: 1,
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
