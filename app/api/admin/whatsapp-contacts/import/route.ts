import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { verifyStrictOwnerModule, getOwnerModuleSql } from "@/lib/owner-only-auth";
import { parseUploadedPhoneSpreadsheet } from "@/lib/whatsapp-verify-phone";
import { ingestOwnerContactsBatch, IncomingOwnerContactItem } from "@/lib/whatsapp-contacts-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export async function POST(req: Request) {
  const auth = await verifyStrictOwnerModule(req, "whatsapp_contacts_management");
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const fd = await req.formData().catch(() => null);
  if (!fd) return NextResponse.json({ detail: "Expected multipart form data" }, { status: 400 });

  const action = String(fd.get("action") || "preview");
  const file = fd.get("file") as File | null;
  if (!file) return NextResponse.json({ detail: "Please upload a CSV or XLSX file." }, { status: 400 });
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ detail: "File exceeds 25 MB upload limit." }, { status: 413 });
  }

  const buf = Buffer.from(await file.arrayBuffer());
  const defaultCountry = fd.get("default_country") ? String(fd.get("default_country")).trim() : null;
  let colOverride: any = undefined;
  if (fd.get("column_mapping")) {
    try {
      colOverride = JSON.parse(String(fd.get("column_mapping")));
    } catch {}
  }

  const parsed = parseUploadedPhoneSpreadsheet(buf, file.name, colOverride, defaultCountry);
  if (!parsed.ok) {
    return NextResponse.json({ detail: parsed.error || "Unable to parse spreadsheet" }, { status: 400 });
  }

  if (action === "preview") {
    return NextResponse.json({
      preview: {
        filename: file.name,
        file_format: parsed.fileFormat,
        analysis: parsed.analysis,
        total_uploaded_rows: parsed.totalUploadedRows,
        rows_with_phone: parsed.rowsWithPhone,
        valid_phone_count: parsed.validPhoneCount,
        invalid_or_ambiguous_count: parsed.invalidOrAmbiguousCount,
        duplicate_phone_count: parsed.duplicatePhoneCount,
        all_row_numbers: parsed.rows.map((r) => Number(r.sourceRowNumber)),
        sample_rows: parsed.rows.slice(0, 1000),
      },
    });
  }

  if (action === "import") {
    if (!parsed.analysis.mapping.phone) {
      return NextResponse.json({ detail: "Please map a Phone column before confirming import." }, { status: 400 });
    }
    if (parsed.rows.length === 0) {
      return NextResponse.json({ detail: "No rows with phone numbers found in uploaded file." }, { status: 400 });
    }

    let rowsToImport = parsed.rows;
    let skippedUnselected = 0;
    const rawSelected = fd.get("selected_row_numbers");
    const importScope = String(fd.get("import_scope") || "").toLowerCase();
    if (importScope === "selected_only") {
      let selectedArr: any[] = [];
      try {
        selectedArr = rawSelected ? JSON.parse(String(rawSelected)) : [];
      } catch {}
      if (!Array.isArray(selectedArr) || selectedArr.length === 0) {
        return NextResponse.json({ detail: "Select at least one contact row to import." }, { status: 400 });
      }
      const allowedSet = new Set(selectedArr.map((n: any) => Number(n)));
      rowsToImport = parsed.rows.filter((r) => allowedSet.has(Number(r.sourceRowNumber)));
      skippedUnselected = parsed.rows.length - rowsToImport.length;
    } else if (rawSelected) {
      try {
        const selectedArr = JSON.parse(String(rawSelected));
        if (Array.isArray(selectedArr) && selectedArr.length > 0) {
          const allowedSet = new Set(selectedArr.map((n: any) => Number(n)));
          rowsToImport = parsed.rows.filter((r) => allowedSet.has(Number(r.sourceRowNumber)));
          skippedUnselected = parsed.rows.length - rowsToImport.length;
        }
      } catch {}
    }
    if (rowsToImport.length === 0) {
      return NextResponse.json({ detail: "No rows selected for import." }, { status: 400 });
    }

    const sql = getOwnerModuleSql()!;
    const ownerId = auth.ownerUser.id;
    const workspaceId = auth.workspaceId || 5;
    const jobId = `OCJ-${Date.now()}-${randomUUID().slice(0, 6)}`;

    const candidates: IncomingOwnerContactItem[] = rowsToImport.map((r) => ({
      source_table: "file_upload",
      source_record_id: `${jobId}:row:${r.sourceRowNumber}`,
      source_category: "FILE_IMPORT",
      primary_source: "FILE_IMPORT",
      business_name: r.businessName,
      raw_phone: r.originalPhone,
      explicit_country: defaultCountry,
      country: r.country || defaultCountry,
      city: r.location,
      category: r.businessCategory,
      website: r.website,
      email: r.email,
      google_maps_url: r.googleMapsUrl,
      linkedin_url: r.linkedinProfileUrl,
      enrichment_meta: { import_job_id: jobId, filename: file.name, row_number: r.sourceRowNumber },
    }));

    const res = await ingestOwnerContactsBatch(sql, {
      ownerUserId: ownerId,
      workspaceId,
      items: candidates,
    });

    await sql
      .query(
        `INSERT INTO owner_contact_import_jobs (
           id, owner_user_id, workspace_id, job_type, filename, status,
           total_rows, new_contacts, merged_duplicates, invalid_numbers, summary_json
         ) VALUES ($1, $2, $3, 'FILE_IMPORT', $4, 'COMPLETED', $5, $6, $7, $8, $9::jsonb)`,
        [
          jobId,
          ownerId,
          workspaceId,
          file.name.slice(0, 200),
          parsed.rowsWithPhone,
          res.newContactsCreated,
          res.mergedIntoExisting,
          res.invalidNumbersCount,
          JSON.stringify(res),
        ]
      )
      .catch(() => {});

    await sql
      .query(
        `INSERT INTO owner_contact_sync_logs (owner_user_id, source_key, event_type, status, new_contacts, updated_relations, duplicates_merged, invalid_count, message)
         VALUES ($1, 'file_upload', 'FILE_IMPORT', 'SUCCESS', $2, $3, $4, $5, $6)`,
        [
          ownerId,
          res.newContactsCreated,
          res.relationsUpserted,
          res.mergedIntoExisting,
          res.invalidNumbersCount,
          `Imported ${file.name}: ${res.newContactsCreated} new GTM contact(s), ${res.mergedIntoExisting} duplicate business relation(s) merged, ${res.invalidNumbersCount} invalid/ambiguous.`,
        ]
      )
      .catch(() => {});

    return NextResponse.json({
      imported: true,
      job_id: jobId,
      skipped_unselected: skippedUnselected,
      successfully_imported: res.newContactsCreated + res.mergedIntoExisting,
      ...res,
    });
  }

  return NextResponse.json({ detail: `Unsupported import action: ${action}` }, { status: 400 });
}
