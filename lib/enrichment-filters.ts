export type EnrichmentFilterKey =
  | "all"
  | "only_phone"
  | "only_email"
  | "only_website"
  | "phone_email"
  | "phone_website"
  | "email_website"
  | "phone_email_website"
  | "no_contact";

export interface EnrichmentFilterMeta {
  key: EnrichmentFilterKey;
  label: string;
  description: string;
  exportLabel: string;
  filenameSlug: string;
}

export const ENRICHMENT_FILTERS: EnrichmentFilterMeta[] = [
  {
    key: "all",
    label: "All Results",
    description: "Every valid business listing in the selected batch",
    exportLabel: "Export All Results",
    filenameSlug: "all_results",
  },
  {
    key: "only_phone",
    label: "Only Phone",
    description: "Businesses with a phone number (regardless of email or website)",
    exportLabel: "Export Only Phone",
    filenameSlug: "only_phone",
  },
  {
    key: "only_email",
    label: "Only Email",
    description: "Businesses with an email address (regardless of phone or website)",
    exportLabel: "Export Only Email",
    filenameSlug: "only_email",
  },
  {
    key: "only_website",
    label: "Only Website",
    description: "Businesses with a website URL (regardless of phone or email)",
    exportLabel: "Export Only Website",
    filenameSlug: "only_website",
  },
  {
    key: "phone_email",
    label: "Phone + Email",
    description: "Businesses containing BOTH phone and email",
    exportLabel: "Export Phone + Email",
    filenameSlug: "phone_plus_email",
  },
  {
    key: "phone_website",
    label: "Phone + Website",
    description: "Businesses containing BOTH phone and website",
    exportLabel: "Export Phone + Website",
    filenameSlug: "phone_plus_website",
  },
  {
    key: "email_website",
    label: "Email + Website",
    description: "Businesses containing BOTH email and website",
    exportLabel: "Export Email + Website",
    filenameSlug: "email_plus_website",
  },
  {
    key: "phone_email_website",
    label: "Phone + Email + Website",
    description: "Complete profiles containing ALL THREE contact fields",
    exportLabel: "Export Phone + Email + Website",
    filenameSlug: "phone_email_website",
  },
  {
    key: "no_contact",
    label: "No Contact Information",
    description: "Records with none of phone, email, or website",
    exportLabel: "Export No Contact Info",
    filenameSlug: "no_contact_info",
  },
];

export function normalizeEnrichmentFilterKey(raw?: string | null): EnrichmentFilterKey {
  const val = String(raw || "all").trim().toLowerCase();
  const valid = new Set<EnrichmentFilterKey>(ENRICHMENT_FILTERS.map((f) => f.key));
  return valid.has(val as EnrichmentFilterKey) ? (val as EnrichmentFilterKey) : "all";
}

export function getFilterPredicateSql(filterKey: EnrichmentFilterKey, alias = "i"): string {
  const p = alias ? `${alias}.` : "";
  switch (filterKey) {
    case "only_phone":
      return `${p}has_phone = TRUE`;
    case "only_email":
      return `${p}has_email = TRUE`;
    case "only_website":
      return `${p}has_website = TRUE`;
    case "phone_email":
      return `(${p}has_phone = TRUE AND ${p}has_email = TRUE)`;
    case "phone_website":
      return `(${p}has_phone = TRUE AND ${p}has_website = TRUE)`;
    case "email_website":
      return `(${p}has_email = TRUE AND ${p}has_website = TRUE)`;
    case "phone_email_website":
      return `(${p}has_phone = TRUE AND ${p}has_email = TRUE AND ${p}has_website = TRUE)`;
    case "no_contact":
      return `(${p}has_phone = FALSE AND ${p}has_email = FALSE AND ${p}has_website = FALSE)`;
    case "all":
    default:
      return "1 = 1";
  }
}

export function buildEnrichmentWhereSql(params: {
  batchId: string;
  filterKey: EnrichmentFilterKey;
  searchQuery?: string;
  statusFilter?: string;
  cursorId?: number;
  alias?: string;
}): { sql: string; values: any[] } {
  const p = params.alias ? `${params.alias}.` : "";
  const clauses: string[] = [`${p}batch_id = $1`];
  const values: any[] = [params.batchId];

  const filterSql = getFilterPredicateSql(params.filterKey, params.alias || "");
  if (filterSql !== "1 = 1") {
    clauses.push(filterSql);
  }

  if (params.statusFilter && params.statusFilter !== "ALL") {
    values.push(params.statusFilter.toUpperCase());
    clauses.push(`${p}job_status = $${values.length}`);
  }

  const q = String(params.searchQuery || "").trim();
  if (q) {
    values.push(`%${q}%`);
    const idx = values.length;
    clauses.push(
      `(COALESCE(${p}business_name, ${p}source_business_name, '') ILIKE $${idx}
        OR COALESCE(${p}email, '') ILIKE $${idx}
        OR COALESCE(${p}phone, '') ILIKE $${idx}
        OR COALESCE(${p}normalized_phone, '') ILIKE $${idx}
        OR COALESCE(${p}city, '') ILIKE $${idx}
        OR COALESCE(${p}website_domain, '') ILIKE $${idx}
        OR COALESCE(${p}website, '') ILIKE $${idx}
        OR COALESCE(${p}original_keyword, '') ILIKE $${idx})`
    );
  }

  if (params.cursorId && params.cursorId > 0) {
    values.push(params.cursorId);
    clauses.push(`${p}id > $${values.length}`);
  }

  return {
    sql: clauses.join(" AND "),
    values,
  };
}

export function matchesEnrichmentFilter(
  item: {
    phone?: string | null;
    email?: string | null;
    website?: string | null;
    has_phone?: boolean;
    has_email?: boolean;
    has_website?: boolean;
  },
  filterKey: EnrichmentFilterKey
): boolean {
  const hasPhone =
    typeof item.has_phone === "boolean"
      ? item.has_phone
      : Boolean(String(item.phone || "").trim());
  const hasEmail =
    typeof item.has_email === "boolean"
      ? item.has_email
      : Boolean(String(item.email || "").trim());
  const hasWebsite =
    typeof item.has_website === "boolean"
      ? item.has_website
      : Boolean(String(item.website || "").trim());

  switch (filterKey) {
    case "only_phone":
      return hasPhone;
    case "only_email":
      return hasEmail;
    case "only_website":
      return hasWebsite;
    case "phone_email":
      return hasPhone && hasEmail;
    case "phone_website":
      return hasPhone && hasWebsite;
    case "email_website":
      return hasEmail && hasWebsite;
    case "phone_email_website":
      return hasPhone && hasEmail && hasWebsite;
    case "no_contact":
      return !hasPhone && !hasEmail && !hasWebsite;
    case "all":
    default:
      return true;
  }
}
