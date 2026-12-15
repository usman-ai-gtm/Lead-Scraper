import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import * as XLSX from "xlsx";
import { getNeonSql, isNeonConfigured, recordNeonExport } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { escapeCsvCell, sanitizeSpreadsheetCell } from "@/lib/export-formatter";
import { buildStandardPdfBuffer } from "@/lib/pdf-table-export";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request, context: { params: { id: string } }) {
  noStore();
  const gate = await requireV3Feature(req, "automation_center", {
    routePath: `/api/automation/runs/${context.params.id}/export`,
  });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode || 403 });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const url = new URL(req.url);
  const format = String(url.searchParams.get("format") || "csv").toLowerCase();
  if (!["csv", "xlsx", "pdf"].includes(format)) {
    return NextResponse.json({ detail: "Unsupported export format. Use csv, xlsx, or pdf." }, { status: 400 });
  }

  if (format === "pdf" && !gate.access.isMasterOwner && !gate.access.features?.pdf_exports) {
    return NextResponse.json(
      { detail: "PDF export requires Professional plan or higher.", code: "ENTITLEMENT_REQUIRED" },
      { status: 403 }
    );
  }

  const sql = getNeonSql()!;
  const wsId = gate.access.workspaceId;
  const runId = context.params.id;

  const runs = await sql.query(
    "SELECT * FROM automation_runs WHERE id = $1 AND workspace_id = $2 LIMIT 1",
    [runId, wsId]
  );
  if (!runs?.[0]) {
    return NextResponse.json({ detail: "Automation run not found in workspace." }, { status: 404 });
  }
  const run = runs[0];

  const [leads, jobs] = await Promise.all([
    sql.query(
      `SELECT id, business_name, email, phone, website, country, city, industry,
              search_keyword AS keyword, email_status, source_url, created_at
       FROM leads
       WHERE workspace_id = $1 AND automation_run_id = $2
       ORDER BY id ASC LIMIT 2500`,
      [wsId, runId]
    ),
    sql.query(
      `SELECT id, job_type, keyword, status, retry_count, error_message, result_json, updated_at
       FROM automation_jobs
       WHERE workspace_id = $1 AND run_id = $2
       ORDER BY created_at ASC LIMIT 1000`,
      [wsId, runId]
    ),
  ]);

  const safePrefix = `automation_run_${runId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  const rows: Array<Record<string, unknown>> =
    leads.length > 0
      ? leads.map((l: any, idx: number) => ({
          row_type: "LEAD",
          idx: idx + 1,
          name_or_keyword: l.business_name || "-",
          keyword: l.keyword || "-",
          email: l.email || "Missing",
          phone: l.phone || "Missing",
          website: l.website || "-",
          location: [l.city, l.country].filter(Boolean).join(", ") || "-",
          status: l.email_status || "DISCOVERED",
          source_url: l.source_url || "-",
          updated_at: l.created_at || "",
        }))
      : jobs.map((j: any, idx: number) => ({
          row_type: "JOB",
          idx: idx + 1,
          name_or_keyword: j.keyword || j.job_type,
          keyword: j.keyword || "-",
          email: "-",
          phone: "-",
          website: "-",
          location: j.job_type || "-",
          status: j.status || "QUEUED",
          source_url: j.error_message || (j.result_json ? JSON.stringify(j.result_json) : "-"),
          updated_at: j.updated_at || "",
        }));

  await recordNeonExport(
    wsId,
    gate.access.userId,
    `Automation Run: ${run.name || runId}`,
    format.toUpperCase(),
    rows.length
  ).catch(() => {});

  if (format === "pdf") {
    const pdfBuf = buildStandardPdfBuffer({
      title: `USMAN AI GTM — Automation Run Export (${run.name || runId})`,
      subtitle: `Run Status: ${run.status} | Jobs: ${jobs.length} | Leads Discovered: ${leads.length}`,
      filenamePrefix: safePrefix,
      orientation: "landscape",
      columns: [
        { header: "#", key: "idx", width: 10 },
        { header: "Type", key: "row_type", width: 15 },
        { header: "Business / Job", key: "name_or_keyword", width: 42 },
        { header: "Keyword", key: "keyword", width: 32 },
        { header: "Email", key: "email", width: 42 },
        { header: "Phone", key: "phone", width: 28 },
        { header: "Website / Source", key: "website", width: 40 },
        { header: "Location / Stage", key: "location", width: 30 },
        { header: "Status", key: "status", width: 24 },
      ],
      rows,
      footerNote: "Genuine Automation Control Center output from USMAN AI GTM",
    });

    return new NextResponse(new Uint8Array(pdfBuf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${safePrefix}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  if (format === "csv") {
    const headers = ["#", "Type", "Business / Job", "Keyword", "Email", "Phone", "Website", "Location / Stage", "Status", "Source / Notes", "Timestamp"];
    const lines = [
      headers.map(escapeCsvCell).join(","),
      ...rows.map((r) =>
        [
          r.idx,
          r.row_type,
          r.name_or_keyword,
          r.keyword,
          r.email,
          r.phone,
          r.website,
          r.location,
          r.status,
          r.source_url,
          r.updated_at,
        ]
          .map(escapeCsvCell)
          .join(",")
      ),
    ];
    return new NextResponse(Buffer.from("\uFEFF" + lines.join("\r\n"), "utf8"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safePrefix}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const wb = XLSX.utils.book_new();
  const leadSheet = XLSX.utils.json_to_sheet(
    rows.map((r) => ({
      "#": r.idx,
      Type: sanitizeSpreadsheetCell(r.row_type),
      "Business / Job": sanitizeSpreadsheetCell(r.name_or_keyword),
      Keyword: sanitizeSpreadsheetCell(r.keyword),
      Email: sanitizeSpreadsheetCell(r.email),
      Phone: sanitizeSpreadsheetCell(r.phone),
      Website: sanitizeSpreadsheetCell(r.website),
      "Location / Stage": sanitizeSpreadsheetCell(r.location),
      Status: sanitizeSpreadsheetCell(r.status),
      "Source / Notes": sanitizeSpreadsheetCell(r.source_url),
      Timestamp: sanitizeSpreadsheetCell(r.updated_at),
    }))
  );
  XLSX.utils.book_append_sheet(wb, leadSheet, "Automation Results");
  const jobSheet = XLSX.utils.json_to_sheet(
    jobs.map((j: any) => ({
      JobId: sanitizeSpreadsheetCell(j.id),
      Stage: sanitizeSpreadsheetCell(j.job_type),
      Keyword: sanitizeSpreadsheetCell(j.keyword || "-"),
      Status: sanitizeSpreadsheetCell(j.status),
      Retries: j.retry_count ?? 0,
      Error: sanitizeSpreadsheetCell(j.error_message || "-"),
      Updated: sanitizeSpreadsheetCell(j.updated_at || ""),
    }))
  );
  XLSX.utils.book_append_sheet(wb, jobSheet, "Job Queue Logs");
  const xlsxBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

  return new NextResponse(new Uint8Array(xlsxBuf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${safePrefix}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
