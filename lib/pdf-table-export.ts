import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

export interface PdfTableColumn {
  header: string;
  key: string;
  width?: number;
}

export interface PdfExportOptions {
  title: string;
  subtitle?: string;
  filenamePrefix: string;
  orientation?: "portrait" | "landscape";
  columns: PdfTableColumn[];
  rows: Array<Record<string, unknown>>;
  footerNote?: string;
}

function pdfText(v: unknown, maxLen = 280): string {
  const s = String(v ?? "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2014|\u2013/g, "-")
    .replace(/[^\x20-\x7E\r\n]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "-";
  return s.length > maxLen ? s.slice(0, maxLen - 3) + "..." : s;
}

/**
 * Generates a paginated, multi-page PDF table report with repeating headers,
 * word-wrapped text cells, page numbering ("Page X of Y"), and consistent USMAN AI GTM branding.
 */
export function buildStandardPdfBuffer(opts: PdfExportOptions): Buffer {
  const orientation = opts.orientation || (opts.columns.length >= 6 ? "landscape" : "portrait");
  const doc = new jsPDF({
    orientation,
    unit: "mm",
    format: "a4",
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Top Header Banner
  doc.setFillColor(12, 16, 23);
  doc.rect(0, 0, pageWidth, 22, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(pdfText(opts.title, 95), 10, 9.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(180, 195, 220);
  const sub = opts.subtitle
    ? `${pdfText(opts.subtitle, 105)}  |  Records: ${opts.rows.length}`
    : `Records: ${opts.rows.length}`;
  doc.text(sub, 10, 16.5);

  doc.setTextColor(145, 165, 195);
  doc.text(`Generated: ${new Date().toISOString().replace("T", " ").slice(0, 19)} UTC`, pageWidth - 76, 16.5);

  const head = [opts.columns.map((c) => pdfText(c.header, 50))];
  const body =
    opts.rows.length > 0
      ? opts.rows.map((r) =>
          opts.columns.map((c) => pdfText(r[c.key], c.width && c.width >= 35 ? 240 : 120))
        )
      : [[pdfText("No records matched the selected export scope.", 100), ...opts.columns.slice(1).map(() => "")]];

  const usableWidth = pageWidth - 16;
  const specifiedSum = opts.columns.reduce((acc, c) => acc + (c.width || 0), 0);
  const scale = specifiedSum > usableWidth && specifiedSum > 0 ? usableWidth / specifiedSum : 1;

  const columnStyles: Record<number, { cellWidth?: number }> = {};
  opts.columns.forEach((c, idx) => {
    if (c.width) {
      columnStyles[idx] = { cellWidth: Number((c.width * scale).toFixed(2)) };
    }
  });

  autoTable(doc, {
    startY: 26,
    tableWidth: usableWidth,
    margin: { top: 20, right: 8, bottom: 14, left: 8 },
    head,
    body,
    theme: "grid",
    showHead: "everyPage",
    rowPageBreak: "avoid",
    styles: {
      fontSize: opts.columns.length >= 8 ? 7 : 7.8,
      cellPadding: 2,
      overflow: "linebreak",
      valign: "top",
      textColor: [25, 32, 48],
      lineColor: [215, 222, 232],
      lineWidth: 0.15,
    },
    headStyles: {
      fillColor: [22, 36, 68],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: opts.columns.length >= 8 ? 7.2 : 8,
    },
    alternateRowStyles: {
      fillColor: [246, 248, 252],
    },
    columnStyles,
    didDrawPage: (data: any) => {
      if (data.pageNumber > 1) {
        doc.setFillColor(12, 16, 23);
        doc.rect(0, 0, pageWidth, 14, "F");
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9.5);
        doc.setTextColor(255, 255, 255);
        doc.text(pdfText(opts.title, 95), 10, 9);
      }
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      const foot = opts.footerNote
        ? pdfText(opts.footerNote, 90)
        : "USMAN AI GTM — Verified Data Export";
      doc.text(foot, 10, pageHeight - 6);
    },
  });

  // Render exact Page X of Y numbering across all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - 28, pageHeight - 6);
  }

  return Buffer.from(doc.output("arraybuffer"));
}
