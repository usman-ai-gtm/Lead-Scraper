import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { EnrichmentFilterKey, ENRICHMENT_FILTERS } from "@/lib/enrichment-filters";

export interface EnrichmentPdfMeta {
  batchId: string;
  batchName: string;
  originalFilename?: string;
  filterKey: EnrichmentFilterKey;
  partNumber?: number;
  totalParts?: number;
  totalMatching?: number;
}

function pdfSafeText(v: unknown, maxLen = 220): string {
  const s = String(v ?? "")
    .replace(/[^\x20-\x7E\r\n]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "-";
  return s.length > maxLen ? s.slice(0, maxLen - 3) + "..." : s;
}

export function buildEnrichmentPdfUint8Array(items: any[], meta: EnrichmentPdfMeta): Uint8Array {
  const filterMeta = ENRICHMENT_FILTERS.find((f) => f.key === meta.filterKey) || ENRICHMENT_FILTERS[0];
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Header Banner
  doc.setFillColor(12, 16, 23);
  doc.rect(0, 0, pageWidth, 24, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.setFont("helvetica", "bold");
  doc.text("USMAN AI GTM — Business Contact & Review Intelligence Report", 12, 10);

  doc.setFontSize(8.5);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(180, 195, 220);
  const partSuffix =
    meta.totalParts && meta.totalParts > 1
      ? `  |  Part ${meta.partNumber || 1} of ${meta.totalParts} (${meta.totalMatching || items.length} total matching)`
      : "";
  doc.text(
    `Batch: ${pdfSafeText(meta.batchName, 55)} (${meta.batchId})  |  Filter: ${filterMeta.label}  |  Records in File: ${items.length}${partSuffix}`,
    12,
    17.5
  );

  doc.setTextColor(140, 160, 185);
  doc.text(`Generated: ${new Date().toUTCString()}`, pageWidth - 78, 17.5);

  const rowLinks: Array<{ mapsUrl: string; websiteUrl: string }> = items.map((r) => ({
    mapsUrl: /^https?:\/\//i.test(String(r.google_maps_url || "")) ? String(r.google_maps_url) : "",
    websiteUrl: /^https?:\/\//i.test(String(r.website || "")) ? String(r.website) : "",
  }));

  const bodyRows = items.map((item, idx) => {
    const bName = pdfSafeText(item.business_name || item.source_business_name, 46);
    const cat = pdfSafeText(item.business_category || item.original_keyword, 38);
    const emailLine = item.email
      ? `${pdfSafeText(item.email, 45)} (${pdfSafeText(item.email_verification_status, 24)})`
      : "No Email Found";
    const phoneLine = item.phone
      ? `${pdfSafeText(item.normalized_phone || item.phone, 24)} [${pdfSafeText(item.phone_status, 18)}]`
      : "No Phone";
    const webLine = item.website ? pdfSafeText(item.website, 42) : "No Website";
    const locLine = [item.city, item.state_region, item.country].filter(Boolean).join(", ");
    const reviewLine = item.review_summary
      ? `${pdfSafeText(item.review_summary, 110)} [Conf: ${item.review_confidence || "Low"}]`
      : `Reviews: ${item.review_status || "Unavailable"}`;
    const oppLine = item.opportunity_analysis ? pdfSafeText(item.opportunity_analysis, 110) : "-";
    const subjLine = item.personalized_subject
      ? `Subj: ${pdfSafeText(item.personalized_subject, 65)}`
      : "Email Pending";
    const bodyExcerpt = item.personalized_body
      ? pdfSafeText(item.personalized_body, 115)
      : "";

    return [
      String(idx + 1),
      `${bName}\n${cat}${locLine ? `\n${pdfSafeText(locLine, 35)}` : ""}`,
      `E: ${emailLine}\nP: ${phoneLine}\nW: ${webLine}\n[Open Maps Listing]`,
      `${reviewLine}\nOpp: ${oppLine}`,
      `${subjLine}${bodyExcerpt ? `\n${bodyExcerpt}` : ""}`,
    ];
  });

  autoTable(doc, {
    startY: 28,
    head: [["#", "Business & Location", "Verified Contact & Links", "Negative Review & Opportunity", "Personalized Cold Email"]],
    body: bodyRows,
    theme: "grid",
    margin: { left: 10, right: 10, top: 28, bottom: 12 },
    styles: {
      fontSize: 7.2,
      cellPadding: 2.2,
      overflow: "linebreak",
      valign: "top",
      textColor: [25, 32, 46],
      lineColor: [215, 222, 232],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [23, 37, 84],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 7.8,
    },
    alternateRowStyles: {
      fillColor: [247, 250, 253],
    },
    columnStyles: {
      0: { cellWidth: 10, halign: "center" },
      1: { cellWidth: 48 },
      2: { cellWidth: 72 },
      3: { cellWidth: 74 },
      4: { cellWidth: 73 },
    },
    didDrawCell: (data) => {
      if (data.section === "body" && data.column.index === 2) {
        const linkInfo = rowLinks[data.row.index];
        if (!linkInfo) return;
        const cellX = data.cell.x + 2;
        const cellW = Math.max(10, data.cell.width - 4);
        // Bottom band of the contact cell opens Google Maps URL directly
        if (linkInfo.mapsUrl) {
          doc.link(cellX, data.cell.y + data.cell.height - 5.2, cellW, 4.8, {
            url: linkInfo.mapsUrl,
          });
        }
        // Website line band opens website URL if present
        if (linkInfo.websiteUrl) {
          doc.link(cellX, data.cell.y + data.cell.height - 10.2, cellW, 4.6, {
            url: linkInfo.websiteUrl,
          });
        }
      }
    },
    didDrawPage: () => {
      const pageCount = (doc as any).internal.getNumberOfPages();
      doc.setFontSize(7.5);
      doc.setTextColor(115, 125, 145);
      doc.text(
        `USMAN AI GTM — Verified Source Data Only (No Fabricated Contacts)  |  Page ${doc.getCurrentPageInfo().pageNumber} of ${pageCount}`,
        10,
        pageHeight - 5
      );
    },
  });

  const arrBuf = doc.output("arraybuffer");
  return new Uint8Array(arrBuf);
}
