import { NextResponse } from "next/server";
import crypto from "crypto";
import * as XLSX from "xlsx";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { checkPrivateFeatureAccess } from "@/lib/private-features";

export const dynamic = "force-dynamic";

function isValidHttpUrl(val: string): boolean {
  if (!val) return true;
  try {
    const u = new URL(val);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  const access = await checkPrivateFeatureAccess(user, "owner_live_research_studio");
  if (!access.allowed) return NextResponse.json({ detail: "Forbidden" }, { status: 403 });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB not configured" }, { status: 500 });

  const formData = await req.formData();
  const file = formData.get("file") as File | null;
  const sessionId = String(formData.get("session_id") || "").trim();
  const mode = String(formData.get("mode") || "preview").toLowerCase(); // preview | commit

  if (!file) return NextResponse.json({ detail: "Workbook file is required" }, { status: 400 });
  if (file.size > 10 * 1024 * 1024) {
    return NextResponse.json({ detail: "File size exceeds 10MB limit" }, { status: 400 });
  }

  const buf = Buffer.from(await file.arrayBuffer());
  const wb = XLSX.read(buf, { type: "buffer" });
  const sheetName = wb.SheetNames.includes("Business Results")
    ? "Business Results"
    : wb.SheetNames[0];
  if (!sheetName) {
    return NextResponse.json({ detail: "No worksheet found in workbook" }, { status: 400 });
  }

  const rows: any[] = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: "" });
  if (rows.length === 0) {
    return NextResponse.json({ detail: "Worksheet contains no data rows" }, { status: 400 });
  }

  const firstKeys = Object.keys(rows[0]).map((k) => k.trim().toLowerCase());
  if (!firstKeys.includes("business_name")) {
    return NextResponse.json(
      { detail: "Missing required column: business_name" },
      { status: 400 }
    );
  }

  const sql = getNeonSql()!;
  const updates: any[] = [];
  const inserts: any[] = [];
  const rowErrors: Array<{ row: number; error: string }> = [];
  const seenInFile = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const rowNum = i + 2;
    const r = rows[i];
    const businessName = String(r.business_name || "").trim();
    const recordUid = String(r.record_uid || "").trim();
    const website = String(r.website || "").trim();
    const mapsUrl = String(r.maps_url || "").trim();
    const sourceUrl = String(r.source_url || "").trim();

    if (!businessName) {
      rowErrors.push({ row: rowNum, error: "business_name is required" });
      continue;
    }
    if (!isValidHttpUrl(website) || !isValidHttpUrl(mapsUrl) || !isValidHttpUrl(sourceUrl)) {
      rowErrors.push({ row: rowNum, error: "Invalid URL format in website, maps_url, or source_url" });
      continue;
    }

    const dedupKey = recordUid || `${businessName.toLowerCase()}|${String(r.domain || website).toLowerCase()}`;
    if (seenInFile.has(dedupKey)) {
      rowErrors.push({ row: rowNum, error: "Duplicate record detected within workbook" });
      continue;
    }
    seenInFile.add(dedupKey);

    if (recordUid) {
      const existing = await sql.query(
        "SELECT id, session_id FROM live_research_results WHERE record_uid = $1 LIMIT 1",
        [recordUid]
      );
      if (existing.length > 0) {
        updates.push({ row: rowNum, record_uid: recordUid, data: r });
        continue;
      }
    }
    inserts.push({ row: rowNum, record_uid: recordUid || `LRS-${crypto.randomBytes(6).toString("hex")}`, data: r });
  }

  if (mode === "preview") {
    return NextResponse.json({
      mode: "preview",
      total_rows: rows.length,
      updates_count: updates.length,
      inserts_count: inserts.length,
      errors_count: rowErrors.length,
      row_errors: rowErrors,
      sample_updates: updates.slice(0, 10),
      sample_inserts: inserts.slice(0, 10),
    });
  }

  // Commit mode
  const targetSessionId = sessionId || `LRS-IMPORT-${Date.now()}`;
  const ownerId = Number(user.id || user.sub || 1);

  if (!sessionId && inserts.length > 0) {
    await sql.query(
      `INSERT INTO live_research_sessions (id, owner_user_id, keyword, status, results_count)
       VALUES ($1, $2, $3, 'IMPORTED', $4) ON CONFLICT (id) DO NOTHING`,
      [targetSessionId, ownerId, `Imported: ${file.name}`, inserts.length]
    );
  }

  for (const u of updates) {
    const d = u.data;
    await sql.query(
      `UPDATE live_research_results
       SET business_name = $1,
           category = COALESCE(NULLIF($2, ''), category),
           phone = COALESCE(NULLIF($3, ''), phone),
           email = COALESCE(NULLIF($4, ''), email),
           website = COALESCE(NULLIF($5, ''), website),
           domain = COALESCE(NULLIF($6, ''), domain),
           address = COALESCE(NULLIF($7, ''), address),
           city = COALESCE(NULLIF($8, ''), city),
           country = COALESCE(NULLIF($9, ''), country),
           edited_fields = $10::jsonb,
           is_user_edited = true,
           updated_at = NOW()
       WHERE record_uid = $11`,
      [
        String(d.business_name).trim(),
        String(d.category || "").trim(),
        String(d.phone || "").trim(),
        String(d.email || "").trim(),
        String(d.website || "").trim(),
        String(d.domain || "").trim(),
        String(d.address || "").trim(),
        String(d.city || "").trim(),
        String(d.country || "").trim(),
        JSON.stringify(d),
        u.record_uid,
      ]
    );
  }

  for (const ins of inserts) {
    const d = ins.data;
    await sql.query(
      `INSERT INTO live_research_results
       (record_uid, session_id, business_name, category, phone, email, website, domain, address, city, country, maps_url, source_url, source_provider, verification_status, is_user_edited)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,true)`,
      [
        ins.record_uid,
        targetSessionId,
        String(d.business_name).trim(),
        String(d.category || "").trim() || null,
        String(d.phone || "").trim() || null,
        String(d.email || "").trim() || null,
        String(d.website || "").trim() || null,
        String(d.domain || "").trim() || null,
        String(d.address || "").trim() || null,
        String(d.city || "").trim() || null,
        String(d.country || "").trim() || null,
        String(d.maps_url || "").trim() || null,
        String(d.source_url || "").trim() || null,
        String(d.source_provider || "Workbook Import").trim(),
        String(d.verification_status || "Unknown").trim(),
      ]
    );
  }

  await sql.query(
    `INSERT INTO live_research_imports
     (session_id, imported_by_user_id, filename, total_rows, updated_rows, inserted_rows, error_rows, errors_json)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
    [
      targetSessionId,
      ownerId,
      file.name,
      rows.length,
      updates.length,
      inserts.length,
      rowErrors.length,
      JSON.stringify(rowErrors),
    ]
  );

  return NextResponse.json({
    mode: "commit",
    session_id: targetSessionId,
    updated_rows: updates.length,
    inserted_rows: inserts.length,
    error_rows: rowErrors.length,
    row_errors: rowErrors,
  });
}
