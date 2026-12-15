import * as XLSX from "xlsx";
import { sanitizeSpreadsheetCell } from "@/lib/export-formatter";
import { generatePersonalizedColdEmail } from "@/lib/enrichment-intelligence";

export interface SenderSlotSpec {
  slot: number; // 1-based
  label: string; // e.g., Gmail_1
  accountId: number | null;
  senderEmail: string | null;
}

export interface DistributionLeadInput {
  business_name?: string;
  email: string;
  phone?: string;
  website?: string;
  original_keyword?: string;
  personalized_subject?: string;
  personalized_body?: string;
  review_summary?: string;
  opportunity_analysis?: string;
  google_maps_url?: string;
  email_source_url?: string;
  source_urls_json?: Record<string, any>;
  meta_json?: Record<string, any>;
}

export interface AssignedDistributionItem extends DistributionLeadInput {
  normalized_email: string;
  sender_slot: number;
  sender_label: string;
  sender_account_id: number | null;
  sender_email: string | null;
}

export function isValidSimpleEmail(raw: string): boolean {
  const s = String(raw || "").trim().toLowerCase();
  if (s.length < 5 || s.length > 254) return false;
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(
    s
  );
}

/**
 * Equal, zero-overlap round-robin distributor across 1..N sender accounts.
 * Example: 15,000 leads -> 10 accounts = exact 1,500 each.
 * Example: 10 leads -> 3 accounts = 4, 3, 3 (max bucket - min bucket <= 1).
 */
export function distributeLeadsAcrossSenders(
  rawLeads: DistributionLeadInput[],
  senders: SenderSlotSpec[],
  options?: {
    excludedNormalizedEmails?: Set<string>;
    autoFillColdEmailIfMissing?: boolean;
  }
): {
  assigned: AssignedDistributionItem[];
  senderCounts: Array<SenderSlotSpec & { count: number }>;
  totalInput: number;
  totalValidUnique: number;
  duplicatesRemoved: number;
  invalidRemoved: number;
  suppressedSkipped: number;
} {
  if (!senders || senders.length === 0) {
    throw new Error("At least 1 Gmail sender slot must be selected.");
  }

  const excluded = options?.excludedNormalizedEmails || new Set<string>();
  const autoFill = options?.autoFillColdEmailIfMissing !== false;
  const seen = new Set<string>();
  const validUnique: Array<DistributionLeadInput & { normalized_email: string }> = [];

  let duplicatesRemoved = 0;
  let invalidRemoved = 0;
  let suppressedSkipped = 0;

  for (const row of rawLeads) {
    const cleanEmail = String(row.email || "").trim().toLowerCase();
    if (!isValidSimpleEmail(cleanEmail)) {
      invalidRemoved++;
      continue;
    }
    if (seen.has(cleanEmail)) {
      duplicatesRemoved++;
      continue;
    }
    seen.add(cleanEmail);
    if (excluded.has(cleanEmail)) {
      suppressedSkipped++;
      continue;
    }

    let subj = String(row.personalized_subject || "").trim();
    let body = String(row.personalized_body || "").trim();
    if (autoFill && (!subj || !body)) {
      const gen = generatePersonalizedColdEmail({
        businessName: row.business_name,
        originalKeyword: row.original_keyword,
        websiteDomain: row.website,
        reviewSummary: row.review_summary,
        opportunityAnalysis: row.opportunity_analysis,
      });
      if (!subj) subj = gen.personalized_subject;
      if (!body) body = gen.personalized_body;
    }

    validUnique.push({
      ...row,
      email: cleanEmail,
      normalized_email: cleanEmail,
      personalized_subject: subj,
      personalized_body: body,
    });
  }

  const n = senders.length;
  const counts = new Array(n).fill(0);
  const assigned: AssignedDistributionItem[] = [];

  for (let i = 0; i < validUnique.length; i++) {
    const slotIdx = i % n;
    const sender = senders[slotIdx];
    counts[slotIdx]++;
    assigned.push({
      ...validUnique[i],
      sender_slot: sender.slot,
      sender_label: sender.label,
      sender_account_id: sender.accountId ?? null,
      sender_email: sender.senderEmail ?? null,
    });
  }

  const senderCounts = senders.map((s, idx) => ({
    ...s,
    count: counts[idx],
  }));

  return {
    assigned,
    senderCounts,
    totalInput: rawLeads.length,
    totalValidUnique: assigned.length,
    duplicatesRemoved,
    invalidRemoved,
    suppressedSkipped,
  };
}

export function extractDistributionLeadsFromWorkbook(buffer: ArrayBuffer): {
  rows: DistributionLeadInput[];
  sheetsProcessed: number;
  rawRowCount: number;
} {
  const wb = XLSX.read(buffer, { type: "array" });
  const rows: DistributionLeadInput[] = [];
  let rawRowCount = 0;

  for (const sheetName of wb.SheetNames) {
    if (sheetName.toLowerCase().includes("summary") || sheetName.toLowerCase().includes("error")) {
      continue;
    }
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const sheetRows = XLSX.utils.sheet_to_json<Record<string, any>>(ws, { defval: "" });
    for (const r of sheetRows) {
      rawRowCount++;
      const normMap: Record<string, string> = {};
      for (const [k, v] of Object.entries(r)) {
        normMap[k.toLowerCase().replace(/[^a-z0-9]/g, "")] = String(v ?? "").trim();
      }
      const email =
        normMap.email ||
        normMap.primaryemail ||
        normMap.businessemail ||
        normMap.workemail ||
        normMap.email1value ||
        normMap.contactemail ||
        normMap.emailaddress ||
        "";
      if (!email) continue;

      const businessName =
        normMap.businessname ||
        normMap.companyname ||
        normMap.organizationname ||
        normMap.currentcompany ||
        normMap.company ||
        normMap.fullname ||
        normMap.name ||
        "";
      const phone = normMap.normalizedphone || normMap.phonenumber || normMap.phone1value || normMap.phone || "";
      const website = normMap.website || normMap.companywebsite || normMap.publicbusinesswebsite || normMap.websiteurl || normMap.domain || "";
      const keyword = normMap.originalkeyword || normMap.keyword || normMap.businesscategory || normMap.headline || "";
      const subject = normMap.personalizedsubject || normMap.subject || normMap.emailsubject || "";
      const body = normMap.personalizedemailbody || normMap.personalizedbody || normMap.emailbody || normMap.message || "";
      const reviewSummary = normMap.negativereviewsummary || normMap.reviewsummary || "";
      const oppAnalysis = normMap.opportunityanalysis || normMap.opportunity || "";
      const mapsUrl = normMap.googlemapsurl || normMap.mapsurl || normMap.linkedinprofileurl || normMap.profileurl || "";
      const emailSrc = normMap.emailsourceurl || normMap.sourceurl || "";

      rows.push({
        business_name: businessName,
        email,
        phone,
        website,
        original_keyword: keyword,
        personalized_subject: subject,
        personalized_body: body,
        review_summary: reviewSummary,
        opportunity_analysis: oppAnalysis,
        google_maps_url: mapsUrl,
        email_source_url: emailSrc,
        source_urls_json: {
          ...(mapsUrl ? { google_maps_url: mapsUrl } : {}),
          ...(emailSrc ? { email_source_url: emailSrc } : {}),
        },
        meta_json: { source_sheet: sheetName },
      });
    }
  }

  return {
    rows,
    sheetsProcessed: wb.SheetNames.length,
    rawRowCount,
  };
}

export const DISTRIBUTION_EXPORT_HEADERS = [
  "Sender Slot",
  "Sender Gmail Account",
  "Business Name",
  "Email",
  "Phone",
  "Website",
  "Original Keyword",
  "Personalized Subject",
  "Personalized Email Body",
  "Negative Review Summary",
  "Opportunity Analysis",
  "Google Maps URL",
  "Email Source URL",
] as const;

export function buildSenderDistributionXlsxUint8Array(
  senderMeta: {
    distributionId: string;
    distributionName: string;
    senderSlot: number;
    senderLabel: string;
    senderEmail?: string | null;
  },
  items: any[]
): Uint8Array {
  const aoa: any[][] = [[...DISTRIBUTION_EXPORT_HEADERS]];
  for (const item of items) {
    const urls = item.source_urls_json && typeof item.source_urls_json === "object" ? item.source_urls_json : {};
    const mapsUrl = String(item.google_maps_url || urls.google_maps_url || "");
    const emailSrc = String(item.email_source_url || urls.email_source_url || "");
    aoa.push([
      sanitizeSpreadsheetCell(senderMeta.senderLabel),
      sanitizeSpreadsheetCell(senderMeta.senderEmail || `Assigned Slot #${senderMeta.senderSlot}`),
      sanitizeSpreadsheetCell(item.business_name || ""),
      sanitizeSpreadsheetCell(item.email || ""),
      sanitizeSpreadsheetCell(item.phone || ""),
      /^https?:\/\//i.test(String(item.website || "")) ? String(item.website) : sanitizeSpreadsheetCell(item.website || ""),
      sanitizeSpreadsheetCell(item.original_keyword || ""),
      sanitizeSpreadsheetCell(item.personalized_subject || ""),
      sanitizeSpreadsheetCell(item.personalized_body || ""),
      sanitizeSpreadsheetCell(item.review_summary || ""),
      sanitizeSpreadsheetCell(item.opportunity_analysis || ""),
      /^https?:\/\//i.test(mapsUrl) ? mapsUrl : sanitizeSpreadsheetCell(mapsUrl),
      /^https?:\/\//i.test(emailSrc) ? emailSrc : sanitizeSpreadsheetCell(emailSrc),
    ]);
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [
    { wch: 14 }, // Sender Slot
    { wch: 28 }, // Sender Email
    { wch: 28 }, // Business Name
    { wch: 30 }, // Email
    { wch: 18 }, // Phone
    { wch: 30 }, // Website
    { wch: 24 }, // Keyword
    { wch: 38 }, // Personalized Subject
    { wch: 60 }, // Personalized Body
    { wch: 42 }, // Review Summary
    { wch: 44 }, // Opportunity Analysis
    { wch: 44 }, // Maps URL
    { wch: 34 }, // Email Src
  ];
  ws["!views"] = [{ state: "frozen", ySplit: 1 }];
  ws["!autofilter"] = { ref: `A1:M${Math.max(1, aoa.length)}` };

  for (let r = 1; r < aoa.length; r++) {
    const excelRow = r + 1;
    for (const [colIdx, letter] of [
      [5, "F"],
      [11, "L"],
      [12, "M"],
    ] as const) {
      const val = String(aoa[r][colIdx] || "").trim();
      if (/^https?:\/\//i.test(val) && ws[`${letter}${excelRow}`]) {
        ws[`${letter}${excelRow}`].l = { Target: val, Tooltip: val };
      }
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, senderMeta.senderLabel.slice(0, 31) || "Assigned_Leads");

  const summaryRows = [
    ["Distribution ID", senderMeta.distributionId],
    ["Campaign Batch", sanitizeSpreadsheetCell(senderMeta.distributionName)],
    ["Assigned Sender Slot", senderMeta.senderLabel],
    ["Connected Gmail Address", sanitizeSpreadsheetCell(senderMeta.senderEmail || "Assign during import")],
    ["Assigned Lead Count (Zero Overlap)", items.length],
    ["Generated At (UTC)", new Date().toUTCString()],
  ];
  const wsSum = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSum["!cols"] = [{ wch: 28 }, { wch: 52 }];
  XLSX.utils.book_append_sheet(wb, wsSum, "Sender Info");

  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx", compression: true }));
}

export function buildDistributionSummaryXlsxUint8Array(
  distHeader: any,
  assignments: Array<{ slot: number; label: string; senderEmail?: string | null; count: number }>
): Uint8Array {
  const rows: any[][] = [
    ["USMAN AI GTM — Master Owner Lead Distribution Summary"],
    ["Distribution ID", distHeader.id],
    ["Distribution Name", sanitizeSpreadsheetCell(distHeader.name)],
    ["Source File / Batch", sanitizeSpreadsheetCell(distHeader.source_filename)],
    ["Total Valid Unique Leads Distributed", Number(distHeader.total_valid_leads || 0)],
    ["Duplicates Removed", Number(distHeader.duplicates_removed || 0)],
    ["Suppressed / Opt-out Skipped", Number(distHeader.suppressed_skipped || 0)],
    ["Sender Accounts Used", Number(distHeader.sender_count || assignments.length)],
    ["Distribution Strategy", "Equal Round-Robin (Zero Duplicate Overlap Across Senders)"],
    [],
    ["Slot #", "File / Label", "Gmail Account", "Assigned Unique Leads", "Share %"],
  ];

  const total = Math.max(1, Number(distHeader.total_valid_leads || 0));
  for (const a of assignments) {
    rows.push([
      a.slot,
      a.label,
      sanitizeSpreadsheetCell(a.senderEmail || "Unlinked Slot (Export Ready)"),
      Number(a.count || 0),
      `${((Number(a.count || 0) / total) * 100).toFixed(2)}%`,
    ]);
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [{ wch: 36 }, { wch: 22 }, { wch: 34 }, { wch: 24 }, { wch: 14 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Distribution Summary");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx", compression: true }));
}
