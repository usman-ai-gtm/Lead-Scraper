import { NextResponse } from "next/server";
import { verifyStrictWhatsAppOwner, getWaVerifySql, logWaVerificationEvent } from "@/lib/whatsapp-verify-auth";
import {
  WaExportScope,
  buildWaExportScopeWhereClause,
  generateWaExportBuffer,
} from "@/lib/whatsapp-verify-exports";

export const dynamic = "force-dynamic";

async function handleExport(req: Request, payload: any) {
  const auth = await verifyStrictWhatsAppOwner(req);
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getWaVerifySql()!;
  const batchId = String(payload.batch_id || "").trim();
  const format = String(payload.format || "xlsx").toLowerCase() === "csv" ? "csv" : "xlsx";
  const scope = (String(payload.scope || "all").trim() || "all") as WaExportScope;
  const selectedIds: number[] = Array.isArray(payload.record_ids)
    ? payload.record_ids.map((n: any) => Number(n)).filter((n: number) => Number.isFinite(n) && n > 0)
    : [];

  if (!batchId) {
    return NextResponse.json({ detail: "batch_id is required for export" }, { status: 400 });
  }

  const batchRows = await sql.query(
    "SELECT id, name FROM wa_verification_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [batchId, auth.ownerUser.id]
  );
  if (!batchRows || batchRows.length === 0) {
    return NextResponse.json({ detail: "Verification batch not found" }, { status: 404 });
  }

  const scopeClause = buildWaExportScopeWhereClause(scope, selectedIds, 3);
  const queryParams: any[] = [batchId, auth.ownerUser.id, ...scopeClause.values];

  const records = await sql.query(
    `SELECT *
     FROM wa_verification_records
     WHERE batch_id = $1 AND owner_user_id = $2 AND (${scopeClause.sql})
     ORDER BY id ASC`,
    queryParams
  );

  // Double-safety assertion: never allow unverified statuses into 'available_only' export
  const finalRecords =
    scope === "available_only"
      ? (records || []).filter((r: any) => String(r.whatsapp_status) === "WHATSAPP_AVAILABLE")
      : records || [];

  const { buffer, mimeType, extension } = generateWaExportBuffer(finalRecords, format, batchRows[0].name);

  await logWaVerificationEvent(sql, {
    batchId,
    ownerUserId: auth.ownerUser.id,
    eventType: "EXPORT_GENERATED",
    status: "SUCCESS",
    message: `Exported ${finalRecords.length} record(s) [scope=${scope}, format=${extension.toUpperCase()}].`,
  });

  const safeSlug = String(batchRows[0].name || batchId)
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .slice(0, 48);
  const fileName = `wa_${scope}_${safeSlug}.${extension}`;

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": mimeType,
      "Content-Disposition": `attachment; filename="${fileName}"`,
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
  const idsRaw = url.searchParams.get("record_ids") || "";
  const recordIds = idsRaw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  return handleExport(req, {
    batch_id: url.searchParams.get("batch_id"),
    format: url.searchParams.get("format") || "xlsx",
    scope: url.searchParams.get("scope") || "all",
    record_ids: recordIds,
  });
}
