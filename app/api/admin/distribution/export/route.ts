import { NextResponse } from "next/server";
import { verifyWorkspaceToolOrOwnerAccess, getEnrichmentSql } from "@/lib/enrichment-auth";
import {
  buildDistributionSummaryXlsxUint8Array,
  buildSenderDistributionXlsxUint8Array,
  DISTRIBUTION_EXPORT_HEADERS,
} from "@/lib/lead-distribution";
import { escapeCsvCell } from "@/lib/export-formatter";
import { buildStandardPdfBuffer } from "@/lib/pdf-table-export";

export const dynamic = "force-dynamic";

function chunkUint8Stream(bytes: Uint8Array, chunkSize = 65536): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        controller.enqueue(bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize)));
      }
      controller.close();
    },
  });
}

export async function GET(req: Request) {
  try {
    const auth = await verifyWorkspaceToolOrOwnerAccess(req, "lead_distribution", "lead_distribution_studio");
    if (!auth.ok || !auth.ownerUser) {
      return NextResponse.json({ detail: auth.detail || "Forbidden" }, { status: auth.status });
    }

    const url = new URL(req.url);
    const distributionId = String(url.searchParams.get("distribution_id") || "").trim();
    if (!distributionId) {
      return NextResponse.json({ detail: "distribution_id is required" }, { status: 400 });
    }

    const sql = getEnrichmentSql();
    const ownerId = Number(auth.ownerUser.id);
    const dRows = await sql.query(
      "SELECT * FROM lead_distributions WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
      [distributionId, ownerId]
    );
    if (!dRows || dRows.length === 0) {
      return NextResponse.json({ detail: "Distribution not found" }, { status: 404 });
    }
    const dist = dRows[0];

    const type = String(url.searchParams.get("type") || "slot").toLowerCase();
    const format = String(url.searchParams.get("format") || "xlsx").toLowerCase();

    if (type === "summary") {
      const assignments: any[] = Array.isArray(dist.sender_assignments_json) ? dist.sender_assignments_json : [];
      if (format === "pdf") {
        const pdfBuf = buildStandardPdfBuffer({
          title: `Lead Distribution Summary — ${dist.name}`,
          subtitle: `Distributed: ${dist.total_valid_leads || 0} leads · Duplicates Removed: ${dist.duplicates_removed || 0}`,
          filenamePrefix: "distribution_summary",
          orientation: "landscape",
          columns: [
            { header: "Slot", key: "slot", width: 24 },
            { header: "Sender Account", key: "senderEmail", width: 95 },
            { header: "Assigned Leads", key: "count", width: 45 },
          ],
          rows: assignments.map((a) => ({
            slot: a.label || `Slot #${a.slot}`,
            senderEmail: a.senderEmail || "Unlinked Sender Slot",
            count: String(a.count || 0),
          })),
        });
        return new NextResponse(chunkUint8Stream(new Uint8Array(pdfBuf)), {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="Distribution_Summary_${distributionId}.pdf"`,
          },
        });
      }
      const bytes = buildDistributionSummaryXlsxUint8Array(dist, assignments);
      return new NextResponse(chunkUint8Stream(bytes), {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="Distribution_Summary_${distributionId}.xlsx"`,
        },
      });
    }

    const slot = Math.max(1, Number(url.searchParams.get("slot") || 1));
    const assignments: any[] = Array.isArray(dist.sender_assignments_json) ? dist.sender_assignments_json : [];
    const slotMeta = assignments.find((a) => Number(a.slot) === slot) || {
      slot,
      label: `Gmail_${slot}`,
      senderEmail: null,
    };

    const items = await sql.query(
      `SELECT * FROM lead_distribution_items
       WHERE distribution_id = $1 AND owner_user_id = $2 AND sender_slot = $3
       ORDER BY id ASC`,
      [distributionId, ownerId, slot]
    );

    if (format === "pdf") {
      const pdfBuf = buildStandardPdfBuffer({
        title: `Lead Distribution (${slotMeta.label}) — ${dist.name}`,
        subtitle: `Sender: ${slotMeta.senderEmail || `Slot #${slot}`} · ${items.length} lead(s)`,
        filenamePrefix: slotMeta.label || "distribution_slot",
        orientation: "landscape",
        columns: [
          { header: "Business Name", key: "business_name", width: 48 },
          { header: "Email", key: "email", width: 52 },
          { header: "Phone", key: "phone", width: 32 },
          { header: "Website", key: "website", width: 48 },
          { header: "Keyword", key: "keyword", width: 36 },
          { header: "Subject", key: "subject", width: 48 },
        ],
        rows: items.map((it: any) => ({
          business_name: it.business_name || "-",
          email: it.email || "-",
          phone: it.phone || "-",
          website: it.website || "-",
          keyword: it.original_keyword || "-",
          subject: it.personalized_subject || "-",
        })),
      });
      return new NextResponse(chunkUint8Stream(new Uint8Array(pdfBuf)), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${slotMeta.label || `Gmail_${slot}`}_${distributionId}.pdf"`,
        },
      });
    }

    if (format === "csv") {
      const lines = [
        DISTRIBUTION_EXPORT_HEADERS.map(escapeCsvCell).join(","),
        ...items.map((it: any) => {
          const urls = it.source_urls_json && typeof it.source_urls_json === "object" ? it.source_urls_json : {};
          const mapsUrl = it.google_maps_url || urls.google_maps_url || "";
          const emailSrc = it.email_source_url || urls.email_source_url || "";
          const evidenceUrl = it.evidence_url || emailSrc || it.website || mapsUrl || "";
          const acctId = slotMeta.senderEmail
            ? `${slotMeta.label} (${slotMeta.senderEmail})`
            : slotMeta.label;
          return [
            acctId,
            it.email || "",
            it.business_name || "",
            it.contact_name || "",
            it.personalized_subject || "",
            it.personalized_body || "",
            it.personalization_reason || it.review_summary || it.opportunity_analysis || "",
            evidenceUrl,
            it.lead_id ? String(it.lead_id) : it.id ? String(it.id) : "",
            it.assigned_at ? new Date(it.assigned_at).toISOString() : "",
            it.approval_status || "READY",
            it.phone || "",
            it.website || "",
            it.original_keyword || "",
            it.review_summary || "",
            it.opportunity_analysis || "",
            mapsUrl,
            emailSrc,
          ]
            .map(escapeCsvCell)
            .join(",");
        }),
      ];
      const csvBuf = Buffer.from("\uFEFF" + lines.join("\r\n"), "utf8");
      return new NextResponse(chunkUint8Stream(new Uint8Array(csvBuf)), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${slotMeta.label}_${distributionId}.csv"`,
        },
      });
    }

    const xlsxBytes = buildSenderDistributionXlsxUint8Array(
      {
        distributionId,
        distributionName: dist.name,
        senderSlot: slot,
        senderLabel: slotMeta.label || `Gmail_${slot}`,
        senderEmail: slotMeta.senderEmail || null,
      },
      items
    );

    return new NextResponse(chunkUint8Stream(xlsxBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${slotMeta.label || `Gmail_${slot}`}_${distributionId}.xlsx"`,
      },
    });
  } catch (err: any) {
    console.error("[Lead Distribution Export GET]", err);
    return NextResponse.json({ detail: err?.message || "Export failed" }, { status: 500 });
  }
}
