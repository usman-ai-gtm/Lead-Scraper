import * as XLSX from "xlsx";
import { sanitizeSpreadsheetCell } from "@/lib/export-formatter";
import { generatePersonalizedColdEmail } from "@/lib/enrichment-intelligence";

export interface SenderSlotSpec {
  slot: number; // 1-based
  label: string; // e.g., Gmail_1
  accountId: number | null;
  senderEmail: string | null;
  targetLimit?: number | null;
}

export interface DistributionLeadInput {
  business_name?: string;
  contact_name?: string;
  lead_id?: number | string | null;
  email: string;
  phone?: string;
  website?: string;
  original_keyword?: string;
  personalized_subject?: string;
  personalized_body?: string;
  personalization_reason?: string;
  evidence_url?: string;
  approval_status?: string;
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
  assigned_at?: string;
  email_fingerprint?: string;
  uniqueness_status?: string;
}

export interface SenderAllocationSummary extends SenderSlotSpec {
  count: number;
  target_allocation: number | null;
  assigned_count: number;
  unique_email_count: number;
  duplicate_count: number;
  failed_count: number;
  remaining_count: number;
  export_status: string;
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
    totalLimit?: number | null;
    allocationMode?: "EQUAL" | "CUSTOM";
  }
): {
  assigned: AssignedDistributionItem[];
  senderCounts: SenderAllocationSummary[];
  totalInput: number;
  totalValidUnique: number;
  availableUniqueCount: number;
  requestedTotalLimit: number | null;
  unavailableCount: number;
  allocationMode: "EQUAL" | "CUSTOM";
  duplicatesRemoved: number;
  invalidRemoved: number;
  suppressedSkipped: number;
} {
  if (!senders || senders.length === 0) {
    throw new Error("At least 1 Gmail sender slot must be selected.");
  }

  const excluded = options?.excludedNormalizedEmails || new Set<string>();
  const autoFill = options?.autoFillColdEmailIfMissing !== false;
  const allocationMode: "EQUAL" | "CUSTOM" = options?.allocationMode === "CUSTOM" ? "CUSTOM" : "EQUAL";
  const reqTotalRaw = options?.totalLimit != null && Number(options.totalLimit) > 0 ? Math.floor(Number(options.totalLimit)) : null;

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

    const evUrl = String(
      row.evidence_url ||
        row.email_source_url ||
        row.website ||
        row.google_maps_url ||
        row.source_urls_json?.email_source_url ||
        row.source_urls_json?.google_maps_url ||
        ""
    ).trim();

    const reason =
      String(row.personalization_reason || "").trim() ||
      (row.review_summary
        ? `Based on observed review intelligence (${String(row.review_summary).slice(0, 110)})`
        : row.website
        ? `Based on business website domain (${row.website})`
        : `Matched category/keyword (${row.original_keyword || "B2B prospect"})`);

    validUnique.push({
      ...row,
      email: cleanEmail,
      normalized_email: cleanEmail,
      personalized_subject: subj,
      personalized_body: body,
      personalization_reason: reason,
      evidence_url: evUrl,
      approval_status: row.approval_status || "READY",
    });
  }

  const availableUniqueCount = validUnique.length;
  const n = senders.length;
  const assignedAtIso = new Date().toISOString();

  // Compute requested limit across custom slots OR explicit totalLimit
  const customCaps = senders.map((s) =>
    allocationMode === "CUSTOM" && s.targetLimit != null && Number(s.targetLimit) >= 0
      ? Math.floor(Number(s.targetLimit))
      : null
  );
  const customSum =
    allocationMode === "CUSTOM" && customCaps.every((c) => c !== null)
      ? customCaps.reduce<number>((acc, v) => acc + (v || 0), 0)
      : null;

  const effectiveTargetTotal =
    reqTotalRaw !== null ? reqTotalRaw : customSum !== null ? customSum : null;

  const poolToAssign =
    effectiveTargetTotal !== null ? validUnique.slice(0, effectiveTargetTotal) : validUnique;

  const counts = new Array(n).fill(0);
  const assigned: AssignedDistributionItem[] = [];

  if (allocationMode === "CUSTOM") {
    let cursor = 0;
    for (const item of poolToAssign) {
      let pickedIdx = -1;
      for (let attempt = 0; attempt < n; attempt++) {
        const idx = (cursor + attempt) % n;
        const cap = customCaps[idx];
        if (cap === null || counts[idx] < cap) {
          pickedIdx = idx;
          cursor = (idx + 1) % n;
          break;
        }
      }
      if (pickedIdx === -1) break;
      const sender = senders[pickedIdx];
      counts[pickedIdx]++;
      assigned.push({
        ...item,
        sender_slot: sender.slot,
        sender_label: sender.label,
        sender_account_id: sender.accountId ?? null,
        sender_email: sender.senderEmail ?? null,
        assigned_at: assignedAtIso,
      });
    }
  } else {
    for (let i = 0; i < poolToAssign.length; i++) {
      const slotIdx = i % n;
      const sender = senders[slotIdx];
      counts[slotIdx]++;
      assigned.push({
        ...poolToAssign[i],
        sender_slot: sender.slot,
        sender_label: sender.label,
        sender_account_id: sender.accountId ?? null,
        sender_email: sender.senderEmail ?? null,
        assigned_at: assignedAtIso,
      });
    }
  }

  const unavailableCount =
    effectiveTargetTotal !== null ? Math.max(0, effectiveTargetTotal - assigned.length) : 0;

  const senderCounts: SenderAllocationSummary[] = senders.map((s, idx) => {
    const cap = customCaps[idx];
    const targetForSlot =
      cap !== null
        ? cap
        : effectiveTargetTotal !== null
        ? Math.floor(effectiveTargetTotal / n) + (idx < effectiveTargetTotal % n ? 1 : 0)
        : null;
    const assignedCnt = counts[idx];
    return {
      ...s,
      count: assignedCnt,
      target_allocation: targetForSlot,
      assigned_count: assignedCnt,
      unique_email_count: assignedCnt,
      duplicate_count: 0,
      failed_count: 0,
      remaining_count: targetForSlot !== null ? Math.max(0, targetForSlot - assignedCnt) : 0,
      export_status: assignedCnt > 0 ? "READY_FOR_EXPORT" : "NO_LEADS_AVAILABLE",
    };
  });

  return {
    assigned,
    senderCounts,
    totalInput: rawLeads.length,
    totalValidUnique: assigned.length,
    availableUniqueCount,
    requestedTotalLimit: effectiveTargetTotal,
    unavailableCount,
    allocationMode,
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
  "Account Identifier",
  "Recipient Email",
  "Business Name",
  "Contact Name",
  "Subject",
  "Personalized Email Body",
  "Personalization Reason",
  "Evidence URL",
  "Lead ID",
  "Assigned Date/Time",
  "Approval Status",
  "Phone",
  "Website",
  "Original Keyword",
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
    const evidenceUrl = String(item.evidence_url || emailSrc || item.website || mapsUrl || "");
    const acctId = senderMeta.senderEmail
      ? `${senderMeta.senderLabel} (${senderMeta.senderEmail})`
      : senderMeta.senderLabel;

    aoa.push([
      sanitizeSpreadsheetCell(acctId),
      sanitizeSpreadsheetCell(item.email || ""),
      sanitizeSpreadsheetCell(item.business_name || ""),
      sanitizeSpreadsheetCell(item.contact_name || ""),
      sanitizeSpreadsheetCell(item.personalized_subject || ""),
      sanitizeSpreadsheetCell(item.personalized_body || ""),
      sanitizeSpreadsheetCell(item.personalization_reason || item.review_summary || item.opportunity_analysis || ""),
      /^https?:\/\//i.test(evidenceUrl) ? evidenceUrl : sanitizeSpreadsheetCell(evidenceUrl),
      sanitizeSpreadsheetCell(item.lead_id ? String(item.lead_id) : item.id ? String(item.id) : ""),
      sanitizeSpreadsheetCell(item.assigned_at ? new Date(item.assigned_at).toISOString() : ""),
      sanitizeSpreadsheetCell(item.approval_status || "READY"),
      sanitizeSpreadsheetCell(item.phone || ""),
      /^https?:\/\//i.test(String(item.website || "")) ? String(item.website) : sanitizeSpreadsheetCell(item.website || ""),
      sanitizeSpreadsheetCell(item.original_keyword || ""),
      sanitizeSpreadsheetCell(item.review_summary || ""),
      sanitizeSpreadsheetCell(item.opportunity_analysis || ""),
      /^https?:\/\//i.test(mapsUrl) ? mapsUrl : sanitizeSpreadsheetCell(mapsUrl),
      /^https?:\/\//i.test(emailSrc) ? emailSrc : sanitizeSpreadsheetCell(emailSrc),
    ]);
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [
    { wch: 28 }, // Account Identifier
    { wch: 30 }, // Recipient Email
    { wch: 28 }, // Business Name
    { wch: 20 }, // Contact Name
    { wch: 38 }, // Subject
    { wch: 60 }, // Personalized Email Body
    { wch: 44 }, // Personalization Reason
    { wch: 38 }, // Evidence URL
    { wch: 14 }, // Lead ID
    { wch: 24 }, // Assigned Date/Time
    { wch: 16 }, // Approval Status
    { wch: 18 }, // Phone
    { wch: 30 }, // Website
    { wch: 24 }, // Original Keyword
    { wch: 42 }, // Negative Review Summary
    { wch: 44 }, // Opportunity Analysis
    { wch: 44 }, // Google Maps URL
    { wch: 34 }, // Email Source URL
  ];
  ws["!views"] = [{ state: "frozen", ySplit: 1 }];
  ws["!autofilter"] = { ref: `A1:R${Math.max(1, aoa.length)}` };

  for (let r = 1; r < aoa.length; r++) {
    const excelRow = r + 1;
    for (const [colIdx, letter] of [
      [7, "H"],
      [12, "M"],
      [16, "Q"],
      [17, "R"],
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
  assignments: Array<any>
): Uint8Array {
  const rows: any[][] = [
    ["USMAN AI GTM — Master Owner Lead Distribution Summary"],
    ["Distribution ID", distHeader.id],
    ["Distribution Name", sanitizeSpreadsheetCell(distHeader.name)],
    ["Source File / Batch", sanitizeSpreadsheetCell(distHeader.source_filename)],
    ["Allocation Strategy", String(distHeader.allocation_mode || "EQUAL")],
    ["Requested Total Limit", distHeader.requested_total_limit != null ? Number(distHeader.requested_total_limit) : "All Unique"],
    ["Total Valid Unique Leads Distributed", Number(distHeader.total_valid_leads || 0)],
    ["Unavailable Shortfall (Not Fabricated)", Number(distHeader.unavailable_count || 0)],
    ["Duplicates Removed", Number(distHeader.duplicates_removed || 0)],
    ["Suppressed / Opt-out Skipped", Number(distHeader.suppressed_skipped || 0)],
    ["Sender Accounts Used", Number(distHeader.sender_count || assignments.length)],
    [],
    ["Slot #", "Account Identifier", "Gmail Account", "Target Limit", "Assigned Leads", "Unique Emails", "Remaining", "Share %", "Status"],
  ];

  const total = Math.max(1, Number(distHeader.total_valid_leads || 0));
  for (const a of assignments) {
    const cnt = Number(a.count ?? a.assigned_count ?? 0);
    rows.push([
      a.slot,
      a.label,
      sanitizeSpreadsheetCell(a.senderEmail || "Unlinked Slot (Export Ready)"),
      a.target_allocation != null ? Number(a.target_allocation) : "Auto",
      cnt,
      Number(a.unique_email_count ?? cnt),
      Number(a.remaining_count ?? 0),
      `${((cnt / total) * 100).toFixed(2)}%`,
      a.export_status || "READY_FOR_EXPORT",
    ]);
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [
    { wch: 32 }, { wch: 22 }, { wch: 34 }, { wch: 14 }, { wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 12 }, { wch: 22 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Distribution Summary");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx", compression: true }));
}
