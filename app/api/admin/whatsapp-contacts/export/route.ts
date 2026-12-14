import { NextResponse } from "next/server";
import { verifyStrictOwnerModule, getOwnerModuleSql } from "@/lib/owner-only-auth";
import { buildOwnerContactsFilterSql } from "@/lib/whatsapp-contacts-queries";
import {
  ContactsExportFormat,
  ContactsExportScope,
  generateContactsExportFile,
} from "@/lib/whatsapp-contacts-exports";

export const dynamic = "force-dynamic";

async function handleExport(req: Request, payload: any) {
  const auth = await verifyStrictOwnerModule(req, "whatsapp_contacts_management");
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getOwnerModuleSql()!;
  const ownerId = auth.ownerUser.id;
  const format = (String(payload.format || "google_contacts_csv").trim() || "google_contacts_csv") as ContactsExportFormat;
  const scope = (String(payload.scope || "all").trim() || "all") as ContactsExportScope;

  let whereSql = "owner_user_id = $1";
  let values: any[] = [ownerId];

  if (scope === "selected") {
    const ids: number[] = Array.isArray(payload.contact_ids)
      ? payload.contact_ids.map((n: any) => Number(n)).filter((n: number) => Number.isFinite(n) && n > 0)
      : [];
    if (ids.length === 0) {
      return NextResponse.json({ detail: "Select at least one contact before exporting Selected Contacts." }, { status: 400 });
    }
    whereSql = "owner_user_id = $1 AND id = ANY($2::bigint[])";
    values = [ownerId, ids];
  } else if (scope === "filtered") {
    const built = buildOwnerContactsFilterSql(ownerId, payload.filters || {});
    whereSql = built.whereSql;
    values = built.values;
  }

  const rows = await sql.query(
    `SELECT * FROM owner_contacts WHERE ${whereSql} ORDER BY gtm_number ASC`,
    values
  );

  const { buffer, mimeType, extension, filenamePrefix } = generateContactsExportFile(rows || [], format);
  const stamp = new Date().toISOString().slice(0, 10);

  await sql
    .query(
      `INSERT INTO owner_contact_sync_logs (owner_user_id, source_key, event_type, status, message)
       VALUES ($1, 'export', 'CONTACTS_EXPORT', 'SUCCESS', $2)`,
      [ownerId, `Exported ${(rows || []).length} GTM contact(s) [format=${format}, scope=${scope}].`]
    )
    .catch(() => {});

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": mimeType,
      "Content-Disposition": `attachment; filename="${filenamePrefix}_${scope}_${stamp}.${extension}"`,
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
  const ids = (sp.get("contact_ids") || "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  return handleExport(req, {
    format: sp.get("format") || "google_contacts_csv",
    scope: sp.get("scope") || "all",
    contact_ids: ids,
    filters: {
      search: sp.get("search"),
      country: sp.get("country"),
      category: sp.get("category"),
      source: sp.get("source"),
      quick: sp.get("quick"),
    },
  });
}
