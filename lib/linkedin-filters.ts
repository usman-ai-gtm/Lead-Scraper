export type LinkedInFilterKey =
  | "all"
  | "with_email"
  | "without_email"
  | "with_job_title"
  | "with_company"
  | "with_location"
  | "with_website"
  | "fully_enriched"
  | "partially_enriched"
  | "failed"
  | "duplicates"
  | "email_company"
  | "email_job_title"
  | "email_location"
  | "company_job_title"
  | "email_company_location";

export interface LinkedInFilterMeta {
  key: LinkedInFilterKey;
  label: string;
  group: "STANDARD" | "COMBINED";
  description: string;
}

export const LINKEDIN_ENRICHMENT_FILTERS: LinkedInFilterMeta[] = [
  { key: "all", label: "All Profiles", group: "STANDARD", description: "All profile records in batch" },
  { key: "with_email", label: "With Public Emails", group: "STANDARD", description: "Profiles with a genuinely discovered email" },
  { key: "without_email", label: "Without Emails", group: "STANDARD", description: "Profiles where email is Not Found" },
  { key: "with_job_title", label: "With Job Titles", group: "STANDARD", description: "Profiles with current job title" },
  { key: "with_company", label: "With Company Info", group: "STANDARD", description: "Profiles with current company" },
  { key: "with_location", label: "With Locations", group: "STANDARD", description: "Profiles with public location" },
  { key: "with_website", label: "With Websites", group: "STANDARD", description: "Profiles with discovered business website" },
  { key: "fully_enriched", label: "Fully Enriched", group: "STANDARD", description: "Profiles marked enrichment_level = FULL" },
  { key: "partially_enriched", label: "Partially Enriched", group: "STANDARD", description: "Profiles marked enrichment_level = PARTIAL" },
  { key: "failed", label: "Failed Profiles", group: "STANDARD", description: "Failed or unindexed profile lookups" },
  { key: "duplicates", label: "Duplicate Profiles", group: "STANDARD", description: "Records flagged as duplicate URLs" },
  { key: "email_company", label: "Email + Company", group: "COMBINED", description: "Has both Email AND Company" },
  { key: "email_job_title", label: "Email + Job Title", group: "COMBINED", description: "Has both Email AND Job Title" },
  { key: "email_location", label: "Email + Location", group: "COMBINED", description: "Has both Email AND Location" },
  { key: "company_job_title", label: "Company + Job Title", group: "COMBINED", description: "Has both Company AND Job Title" },
  { key: "email_company_location", label: "Email + Company + Location", group: "COMBINED", description: "Has Email, Company, AND Location" },
];

export function normalizeLinkedInFilterKey(raw?: string | null): LinkedInFilterKey {
  const val = String(raw || "all").trim().toLowerCase();
  const valid = new Set(LINKEDIN_ENRICHMENT_FILTERS.map((f) => f.key));
  return valid.has(val as LinkedInFilterKey) ? (val as LinkedInFilterKey) : "all";
}

export function getLinkedInFilterWhereSql(filterKey: LinkedInFilterKey, alias = "i"): string {
  const p = alias ? `${alias}.` : "";
  switch (filterKey) {
    case "with_email":
      return `${p}has_email = TRUE`;
    case "without_email":
      return `${p}has_email = FALSE`;
    case "with_job_title":
      return `${p}has_job_title = TRUE`;
    case "with_company":
      return `${p}has_company = TRUE`;
    case "with_location":
      return `${p}has_location = TRUE`;
    case "with_website":
      return `${p}has_website = TRUE`;
    case "fully_enriched":
      return `${p}enrichment_level = 'FULL'`;
    case "partially_enriched":
      return `${p}enrichment_level = 'PARTIAL'`;
    case "failed":
      return `(${p}job_status = 'FAILED' OR ${p}enrichment_level = 'FAILED')`;
    case "duplicates":
      return `${p}is_duplicate = TRUE`;
    case "email_company":
      return `(${p}has_email = TRUE AND ${p}has_company = TRUE)`;
    case "email_job_title":
      return `(${p}has_email = TRUE AND ${p}has_job_title = TRUE)`;
    case "email_location":
      return `(${p}has_email = TRUE AND ${p}has_location = TRUE)`;
    case "company_job_title":
      return `(${p}has_company = TRUE AND ${p}has_job_title = TRUE)`;
    case "email_company_location":
      return `(${p}has_email = TRUE AND ${p}has_company = TRUE AND ${p}has_location = TRUE)`;
    case "all":
    default:
      return "1=1";
  }
}

export async function getLinkedInBatchFilterCounts(sql: any, batchId: string): Promise<Record<LinkedInFilterKey, number>> {
  const rows = await sql.query(
    `SELECT
       COUNT(*)::int AS all,
       COUNT(*) FILTER (WHERE has_email = TRUE)::int AS with_email,
       COUNT(*) FILTER (WHERE has_email = FALSE)::int AS without_email,
       COUNT(*) FILTER (WHERE has_job_title = TRUE)::int AS with_job_title,
       COUNT(*) FILTER (WHERE has_company = TRUE)::int AS with_company,
       COUNT(*) FILTER (WHERE has_location = TRUE)::int AS with_location,
       COUNT(*) FILTER (WHERE has_website = TRUE)::int AS with_website,
       COUNT(*) FILTER (WHERE enrichment_level = 'FULL')::int AS fully_enriched,
       COUNT(*) FILTER (WHERE enrichment_level = 'PARTIAL')::int AS partially_enriched,
       COUNT(*) FILTER (WHERE job_status = 'FAILED' OR enrichment_level = 'FAILED')::int AS failed,
       COUNT(*) FILTER (WHERE is_duplicate = TRUE)::int AS duplicates,
       COUNT(*) FILTER (WHERE has_email = TRUE AND has_company = TRUE)::int AS email_company,
       COUNT(*) FILTER (WHERE has_email = TRUE AND has_job_title = TRUE)::int AS email_job_title,
       COUNT(*) FILTER (WHERE has_email = TRUE AND has_location = TRUE)::int AS email_location,
       COUNT(*) FILTER (WHERE has_company = TRUE AND has_job_title = TRUE)::int AS company_job_title,
       COUNT(*) FILTER (WHERE has_email = TRUE AND has_company = TRUE AND has_location = TRUE)::int AS email_company_location
     FROM linkedin_enrichment_items
     WHERE batch_id = $1`,
    [batchId]
  );
  const r = rows?.[0] || {};
  return {
    all: Number(r.all || 0),
    with_email: Number(r.with_email || 0),
    without_email: Number(r.without_email || 0),
    with_job_title: Number(r.with_job_title || 0),
    with_company: Number(r.with_company || 0),
    with_location: Number(r.with_location || 0),
    with_website: Number(r.with_website || 0),
    fully_enriched: Number(r.fully_enriched || 0),
    partially_enriched: Number(r.partially_enriched || 0),
    failed: Number(r.failed || 0),
    duplicates: Number(r.duplicates || 0),
    email_company: Number(r.email_company || 0),
    email_job_title: Number(r.email_job_title || 0),
    email_location: Number(r.email_location || 0),
    company_job_title: Number(r.company_job_title || 0),
    email_company_location: Number(r.email_company_location || 0),
  };
}
