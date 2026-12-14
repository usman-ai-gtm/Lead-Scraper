export function buildOwnerContactsFilterSql(ownerUserId: number, sp: {
  search?: string | null;
  country?: string | null;
  category?: string | null;
  source?: string | null;
  quick?: string | null; // google_maps | linkedin | manual | with_email | with_website | missing_info | duplicates | invalid
}) {
  const clauses: string[] = ["owner_user_id = $1"];
  const values: any[] = [ownerUserId];
  let idx = 2;

  const search = String(sp.search || "").trim();
  if (search) {
    clauses.push(
      `(gtm_id ILIKE $${idx} OR gtm_display_name ILIKE $${idx} OR COALESCE(business_name,'') ILIKE $${idx} OR raw_phone ILIKE $${idx} OR COALESCE(normalized_phone,'') ILIKE $${idx} OR COALESCE(email,'') ILIKE $${idx})`
    );
    values.push(`%${search}%`);
    idx++;
  }

  const country = String(sp.country || "").trim();
  if (country) {
    clauses.push(`(LOWER(COALESCE(country_name,'')) = LOWER($${idx}) OR UPPER(COALESCE(country_iso,'')) = UPPER($${idx}))`);
    values.push(country);
    idx++;
  }

  const category = String(sp.category || "").trim();
  if (category) {
    clauses.push(`LOWER(COALESCE(category,'')) = LOWER($${idx})`);
    values.push(category);
    idx++;
  }

  const source = String(sp.source || "").trim();
  if (source) {
    clauses.push(`(primary_source = $${idx} OR source_flags ? $${idx})`);
    values.push(source);
    idx++;
  }

  const quick = String(sp.quick || "").trim().toLowerCase();
  if (quick === "google_maps") {
    clauses.push(
      `(primary_source IN ('GOOGLE_MAPS_RESEARCH','GOOGLE_MAPS_LEADS') OR source_flags ? 'GOOGLE_MAPS_RESEARCH' OR source_flags ? 'GOOGLE_MAPS_LEADS')`
    );
  } else if (quick === "linkedin") {
    clauses.push(`(primary_source = 'LINKEDIN' OR source_flags ? 'LINKEDIN')`);
  } else if (quick === "manual") {
    clauses.push(`(primary_source = 'MANUAL' OR source_flags ? 'MANUAL')`);
  } else if (quick === "with_email") {
    clauses.push(`has_email = TRUE`);
  } else if (quick === "with_website") {
    clauses.push(`has_website = TRUE`);
  } else if (quick === "missing_info") {
    clauses.push(`has_missing_info = TRUE`);
  } else if (quick === "duplicates") {
    clauses.push(`business_count > 1`);
  } else if (quick === "invalid") {
    clauses.push(`is_valid_phone = FALSE`);
  }

  return { whereSql: clauses.join(" AND "), values, nextIdx: idx };
}
