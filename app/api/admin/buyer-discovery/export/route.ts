import { NextResponse } from "next/server";
import { verifyStrictOwnerModule, getOwnerModuleSql } from "@/lib/owner-only-auth";
import {
  BuyerExportScope,
  buildBuyerProspectFilterSql,
  generateBuyerExportBuffer,
} from "@/lib/buyer-discovery-exports";

export const dynamic = "force-dynamic";

async function handleExport(req: Request, payload: any) {
  const auth = await verifyStrictOwnerModule(req, "software_buyer_discovery");
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getOwnerModuleSql()!;
  const ownerId = auth.ownerUser.id;
  const rawFmt = String(payload.format || "xlsx").toLowerCase();
  const format: "csv" | "xlsx" | "pdf" = rawFmt === "csv" ? "csv" : rawFmt === "pdf" ? "pdf" : "xlsx";
  const scope = (String(payload.scope || "all").trim() || "all") as BuyerExportScope;

  let whereSql = "owner_user_id = $1";
  let values: any[] = [ownerId];

  if (scope === "selected") {
    const ids: number[] = Array.isArray(payload.prospect_ids)
      ? payload.prospect_ids.map((n: any) => Number(n)).filter((n: number) => Number.isFinite(n) && n > 0)
      : [];
    if (ids.length === 0) {
      return NextResponse.json({ detail: "Select at least one prospect before exporting Selected Prospects." }, { status: 400 });
    }
    whereSql = "owner_user_id = $1 AND id = ANY($2::bigint[])";
    values = [ownerId, ids];
  } else if (scope === "filtered") {
    const built = buildBuyerProspectFilterSql(ownerId, payload.filters || {});
    whereSql = built.whereSql;
    values = built.values;
  } else if (scope === "pakistan_only") {
    whereSql = "owner_user_id = $1 AND (geography_scope = 'PAKISTAN' OR is_pakistan_phone = TRUE)";
  } else if (scope === "international_only") {
    whereSql = "owner_user_id = $1 AND geography_scope = 'INTERNATIONAL'";
  } else if (scope === "interested") {
    whereSql = "owner_user_id = $1 AND crm_status IN ('Interested','Meeting Scheduled','Negotiation','Offer Received')";
  } else if (scope === "with_phone") {
    whereSql = "owner_user_id = $1 AND NULLIF(TRIM(COALESCE(primary_phone,'')),'') IS NOT NULL";
  } else if (scope === "with_email") {
    whereSql = "owner_user_id = $1 AND NULLIF(TRIM(COALESCE(primary_email,'')),'') IS NOT NULL";
  }

  const rows = await sql.query(
    `SELECT * FROM owner_buyer_prospects WHERE ${whereSql} ORDER BY qualification_score DESC, id DESC`,
    values
  );

  const { buffer, mimeType, extension } = generateBuyerExportBuffer(rows || [], format);
  const stamp = new Date().toISOString().slice(0, 10);

  await sql
    .query(
      `INSERT INTO owner_buyer_activity_logs (owner_user_id, event_type, status, message)
       VALUES ($1, 'BUYER_EXPORT', 'SUCCESS', $2)`,
      [ownerId, `Exported ${(rows || []).length} buyer prospect(s) [scope=${scope}, format=${extension.toUpperCase()}].`]
    )
    .catch(() => {});

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": mimeType,
      "Content-Disposition": `attachment; filename="buyer_prospects_${scope}_${stamp}.${extension}"`,
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  return handleExport(req, body);
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const sp = url.searchParams;
  const ids = (sp.get("prospect_ids") || "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  return handleExport(req, {
    format: sp.get("format") || "xlsx",
    scope: sp.get("scope") || "all",
    prospect_ids: ids,
    filters: {
      search: sp.get("search"),
      geography_scope: sp.get("geography_scope"),
      country: sp.get("country"),
      qualification_type: sp.get("qualification_type"),
      crm_status: sp.get("crm_status"),
      has_phone: sp.get("has_phone"),
      has_email: sp.get("has_email"),
    },
  });
}
