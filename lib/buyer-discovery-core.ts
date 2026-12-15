import { executeMultiProviderSearch } from "@/lib/search-providers";
import { cleanDomain, isSocialOrDirectoryHost, researchOfficialWebsite, verifyBusinessEmailHonest } from "@/lib/enrichment-website-researcher";
import { normalizePhoneNumberStrict } from "@/lib/whatsapp-verify-phone";
import { assertSafeOutboundHttpUrl } from "@/lib/workflow-engine";
import {
  BUYER_CATEGORIES,
  PAKISTAN_CITIES,
  INTERNATIONAL_COUNTRIES,
  BUYER_CRM_STAGES,
  QUALIFICATION_TYPES,
} from "@/lib/buyer-discovery-constants";

export {
  BUYER_CATEGORIES,
  PAKISTAN_CITIES,
  INTERNATIONAL_COUNTRIES,
  BUYER_CRM_STAGES,
  QUALIFICATION_TYPES,
};

const NOISE_SKIP_HOSTS = [
  "wikipedia.org",
  "reddit.com",
  "quora.com",
  "youtube.com",
  "youtu.be",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "pinterest.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "github.com",
];

function isSkippedDiscoveryDomain(domain: string): boolean {
  const d = domain.toLowerCase();
  return NOISE_SKIP_HOSTS.some((h) => d === h || d.endsWith(`.${h}`));
}

export function buildBuyerSearchQueries(params: {
  geography_mode: "PAKISTAN" | "PAKISTAN_CITY" | "INTERNATIONAL" | "WORLDWIDE";
  target_city?: string | null;
  target_country?: string | null;
  buyer_category: string;
  custom_query?: string | null;
}): Array<{ q: string; gl: string; label: string }> {
  const geo = params.geography_mode;
  const city = String(params.target_city || "").trim();
  const country = String(params.target_country || "").trim();
  const cat = String(params.buyer_category || "Software acquisition companies").trim();
  const custom = String(params.custom_query || "").trim();

  let gl = "us";
  let geoTerm = "";

  if (geo === "PAKISTAN") {
    gl = "pk";
    geoTerm = "Pakistan";
  } else if (geo === "PAKISTAN_CITY") {
    gl = "pk";
    geoTerm = city ? `"${city}" Pakistan` : "Pakistan";
  } else if (geo === "INTERNATIONAL") {
    const matched = INTERNATIONAL_COUNTRIES.find(
      (c) => c.name.toLowerCase() === country.toLowerCase()
    );
    gl = matched?.gl || "us";
    geoTerm = country ? `"${country}"` : "";
  } else {
    gl = "us";
    geoTerm = "";
  }

  if (custom) {
    const q1 = geoTerm && !custom.toLowerCase().includes(geoTerm.replace(/"/g, "").toLowerCase())
      ? `${custom} ${geoTerm}`
      : custom;
    const q2 = `${custom} ${geoTerm} contact website email phone`.trim();
    return [
      { q: q1, gl, label: "Primary Custom Buyer Query" },
      { q: q2, gl, label: "Custom Contact Discovery Query" },
    ];
  }

  const catTemplates: Record<string, string[]> = {
    "Software acquisition companies": [
      `"software acquisition" OR "we acquire software" OR "acquire SaaS" company ${geoTerm}`.trim(),
      `"software acquisition" "sell your software" OR "acquisitions" contact ${geoTerm}`.trim(),
    ],
    "SaaS acquisition companies": [
      `"SaaS acquisition" OR "we buy SaaS" OR "acquire SaaS businesses" ${geoTerm}`.trim(),
      `"micro private equity" OR "SaaS buyer" "acquisition criteria" ${geoTerm}`.trim(),
    ],
    "Companies buying existing software products": [
      `"buy existing software" OR "acquiring software products" OR "acquiring B2B SaaS" ${geoTerm}`.trim(),
      `"looking to acquire" "software product" OR "SaaS platform" ${geoTerm}`.trim(),
    ],
    "Businesses acquiring source-code projects": [
      `"acquire SaaS" OR "buy SaaS codebase" OR "software marketplace" "source code" ${geoTerm}`.trim(),
      `"ready-made software" "acquisition" OR "white label SaaS" buyer ${geoTerm}`.trim(),
    ],
    "Technology investment companies": [
      `"technology investment" "software" OR "SaaS" firm portfolio ${geoTerm}`.trim(),
      `"venture studio" OR "tech holding company" acquiring software ${geoTerm}`.trim(),
    ],
    "Software houses interested in acquiring ready-made platforms": [
      `"software house" ("acquire" OR "partnership" OR "white label SaaS" OR "B2B product") ${geoTerm}`.trim(),
      `"software development company" SaaS products contact ${geoTerm}`.trim(),
    ],
    "Digital agencies expanding through acquisitions": [
      `"digital agency" ("acquisition" OR "acquiring" OR "expand" OR "SaaS product") ${geoTerm}`.trim(),
      `"marketing agency" ("white label SaaS" OR "software acquisition") contact ${geoTerm}`.trim(),
    ],
    "SaaS founders and operators": [
      `"SaaS founder" OR "SaaS operator" "acquiring" OR "holding company" ${geoTerm}`.trim(),
      `"SaaS studio" OR "B2B SaaS" company contact email phone ${geoTerm}`.trim(),
    ],
    "Business acquisition marketplaces": [
      `"buy a SaaS business" OR "acquire software businesses" marketplace ${geoTerm}`.trim(),
      `"online business acquisition" marketplace software SaaS ${geoTerm}`.trim(),
    ],
    "Technology entrepreneurs": [
      `"tech entrepreneur" OR "venture builder" acquiring SaaS software ${geoTerm}`.trim(),
      `"software entrepreneur" holding company acquisitions ${geoTerm}`.trim(),
    ],
    "Strategic technology buyers": [
      `"strategic acquisition" OR "corporate development" B2B SaaS software ${geoTerm}`.trim(),
      `"acquisitions" "B2B software" company contact ${geoTerm}`.trim(),
    ],
    "Relevant investors and acquisition firms": [
      `"private equity" OR "acquisition firm" software SaaS investment criteria ${geoTerm}`.trim(),
      `"tech investor" OR "SaaS investor" venture firm ${geoTerm}`.trim(),
    ],
  };

  if (cat === "All Categories") {
    const expanded: Array<{ q: string; gl: string; label: string }> = [];
    for (const [k, tplList] of Object.entries(catTemplates)) {
      if (tplList[0]) {
        expanded.push({ q: tplList[0], gl, label: `${k} (All Categories)` });
      }
    }
    return expanded.slice(0, 8);
  }

  const baseQueries = catTemplates[cat] || [
    `"${cat}" software SaaS ${geoTerm}`.trim(),
    `${cat} acquisition contact ${geoTerm}`.trim(),
  ];

  return baseQueries.map((q, idx) => ({
    q,
    gl,
    label: idx === 0 ? `${cat} (Primary)` : `${cat} (Contact & Criteria)`,
  }));
}

export function qualifyBuyerProspectHonest(input: {
  title: string;
  snippet: string;
  domain: string;
  pageTextSample?: string;
  buyerCategory: string;
  hasPhone: boolean;
  hasEmail: boolean;
}): {
  qualification_type: string;
  qualification_score: number;
  qualification_reason: string;
  confidence_level: "HIGH" | "MEDIUM" | "LOW";
  acquisition_signals: string;
  evidence_snippets: string[];
} {
  const combined = `${input.title} ${input.snippet} ${input.pageTextSample || ""}`.toLowerCase();
  const evidenceSnippets: string[] = [];
  if (input.snippet) evidenceSnippets.push(input.snippet.slice(0, 260));

  let score = 0;
  const reasons: string[] = [];

  const strongAcqPhrases = [
    "we acquire",
    "we buy saas",
    "acquire software",
    "saas acquisition",
    "software acquisition",
    "acquisition criteria",
    "sell your saas",
    "sell your software",
    "micro-pe",
    "micro private equity",
    "buy a saas business",
    "acquire profitable",
    "mergers and acquisitions",
  ];
  const matchedStrong = strongAcqPhrases.filter((p) => combined.includes(p));
  if (matchedStrong.length > 0) {
    score += Math.min(50, matchedStrong.length * 18);
    reasons.push(`Explicit acquisition language: ${matchedStrong.slice(0, 4).join(", ")}`);
  }

  const investorTerms = ["private equity", "venture capital", "investment firm", "holding company", "venture studio", "portfolio companies", "fund"];
  const matchedInvestor = investorTerms.filter((p) => combined.includes(p));
  if (matchedInvestor.length > 0) {
    score += 22;
    reasons.push(`Investment/holding signals: ${matchedInvestor.slice(0, 3).join(", ")}`);
  }

  const softHouseTerms = ["software house", "software development", "digital agency", "saas platform", "b2b saas", "enterprise software"];
  const matchedSoft = softHouseTerms.filter((p) => combined.includes(p));
  if (matchedSoft.length > 0) {
    score += 15;
    reasons.push(`Software/agency operator signals: ${matchedSoft.slice(0, 3).join(", ")}`);
  }

  if (input.hasEmail) {
    score += 10;
    reasons.push("Public business email discovered");
  }
  if (input.hasPhone) {
    score += 10;
    reasons.push("Public business phone discovered");
  }

  score = Math.min(100, score);

  let qualification_type = "Unqualified Prospect";
  if (matchedStrong.length >= 2) {
    qualification_type = "Confirmed Public Software Acquisition Activity";
  } else if (
    matchedStrong.length >= 1 &&
    (combined.includes("acquisition") || input.buyerCategory.toLowerCase().includes("acquisition") || input.buyerCategory.toLowerCase().includes("marketplace"))
  ) {
    qualification_type = "Acquisition Company";
  } else if (matchedInvestor.length >= 1) {
    qualification_type = score >= 45 ? "Investor" : "Potential Strategic Buyer";
  } else if (combined.includes("software house") || input.buyerCategory.toLowerCase().includes("software house")) {
    qualification_type = "Software House";
  } else if (matchedSoft.length >= 1 && score >= 30) {
    qualification_type = "Potential Strategic Buyer";
  } else if (score >= 25) {
    qualification_type = "General Technology Company";
  }

  const confidence_level: "HIGH" | "MEDIUM" | "LOW" =
    score >= 60 ? "HIGH" : score >= 35 ? "MEDIUM" : "LOW";

  const reasonStr =
    (reasons.length > 0 ? reasons.join("; ") : "Limited acquisition terminology found in public listing.") +
    " Note: Potential buyer prospect only — has not confirmed interest in acquiring USMAN AI GTM.";

  return {
    qualification_type,
    qualification_score: score,
    qualification_reason: reasonStr,
    confidence_level,
    acquisition_signals: [...matchedStrong, ...matchedInvestor, ...matchedSoft].slice(0, 8).join(", ") || "General business signal",
    evidence_snippets: evidenceSnippets,
  };
}

/**
 * Deduplicates and saves discovered buyer prospect + preserves source URL references cleanly.
 */
export async function upsertDiscoveredBuyerProspect(
  sql: any,
  params: {
    ownerUserId: number;
    workspaceId: number;
    jobId: string;
    companyName: string;
    contactPersonName?: string | null;
    website: string;
    domain: string;
    emails: Array<{ email: string; status: string; sourceUrl: string }>;
    phones: Array<{ raw: string; e164: string | null; isPk: boolean; sourceUrl?: string }>;
    country: string;
    city: string;
    geographyScope: "PAKISTAN" | "INTERNATIONAL";
    companyCategory: string;
    description: string;
    primarySourceUrl: string;
    discoveryQuery: string;
    discoveryProvider: string;
    snippet: string;
    qualification: ReturnType<typeof qualifyBuyerProspectHonest>;
  }
): Promise<{ prospectId: number; mergedDuplicate: boolean }> {
  const sortedPhones = [...params.phones].sort((a, b) => {
    const aPk = a.isPk || String(a.e164 || a.raw || "").startsWith("+92") ? 1 : 0;
    const bPk = b.isPk || String(b.e164 || b.raw || "").startsWith("+92") ? 1 : 0;
    if (aPk !== bPk) return bPk - aPk;
    return (b.e164 ? 1 : 0) - (a.e164 ? 1 : 0);
  });

  const primaryPhoneObj = sortedPhones[0] || null;
  const primaryPhone = primaryPhoneObj ? primaryPhoneObj.e164 || primaryPhoneObj.raw : null;
  const normalizedPhone = primaryPhoneObj?.e164 || null;
  const isPakistanPhone = Boolean(primaryPhoneObj?.isPk);
  const primaryEmail = params.emails[0]?.email || null;

  // Deduplicate by normalized_domain, normalized_phone, or primary_email
  const existing = await sql.query(
    `SELECT id, all_emails_json, all_phones_json, evidence_snippets_json, qualification_score,
            primary_email, primary_phone, normalized_phone, contact_person_name
     FROM owner_buyer_prospects
     WHERE owner_user_id = $1
       AND (
         (NULLIF($2,'') IS NOT NULL AND normalized_domain = $2)
         OR (NULLIF($3,'') IS NOT NULL AND normalized_phone = $3)
         OR (NULLIF($4,'') IS NOT NULL AND LOWER(primary_email) = LOWER($4))
       )
     ORDER BY id ASC LIMIT 1`,
    [params.ownerUserId, params.domain || "", normalizedPhone || "", primaryEmail || ""]
  );

  let prospectId = 0;
  let mergedDuplicate = false;

  if (existing && existing.length > 0) {
    mergedDuplicate = true;
    const ex = existing[0];
    prospectId = Number(ex.id);
    const mergedEmails = Array.from(
      new Map(
        [...(Array.isArray(ex.all_emails_json) ? ex.all_emails_json : []), ...params.emails].map((e: any) => [
          String(e.email || "").toLowerCase(),
          e,
        ])
      ).values()
    );
    const mergedPhones = Array.from(
      new Map(
        [...(Array.isArray(ex.all_phones_json) ? ex.all_phones_json : []), ...sortedPhones].map((p: any) => [
          String(p.e164 || p.raw || ""),
          p,
        ])
      ).values()
    );
    const mergedSnippets = Array.from(
      new Set([
        ...(Array.isArray(ex.evidence_snippets_json) ? ex.evidence_snippets_json : []),
        ...params.qualification.evidence_snippets,
      ])
    ).slice(0, 8);

    const upgradeScore = params.qualification.qualification_score > Number(ex.qualification_score || 0);

    await sql.query(
      `UPDATE owner_buyer_prospects
       SET last_job_id = $2,
           contact_person_name = COALESCE(NULLIF(contact_person_name,''), $3),
           primary_email = COALESCE(NULLIF(primary_email,''), $4),
           all_emails_json = $5::jsonb,
           primary_phone = COALESCE(NULLIF(primary_phone,''), $6),
           normalized_phone = COALESCE(NULLIF(normalized_phone,''), $7),
           all_phones_json = $8::jsonb,
           is_pakistan_phone = (is_pakistan_phone OR $9),
           evidence_snippets_json = $10::jsonb,
           qualification_type = CASE WHEN $11 THEN $12 ELSE qualification_type END,
           qualification_score = CASE WHEN $11 THEN $13 ELSE qualification_score END,
           qualification_reason = CASE WHEN $11 THEN $14 ELSE qualification_reason END,
           confidence_level = CASE WHEN $11 THEN $15 ELSE confidence_level END,
           updated_at = NOW()
       WHERE id = $1`,
      [
        prospectId,
        params.jobId,
        params.contactPersonName || null,
        primaryEmail,
        JSON.stringify(mergedEmails),
        primaryPhone,
        normalizedPhone,
        JSON.stringify(mergedPhones),
        isPakistanPhone,
        JSON.stringify(mergedSnippets),
        upgradeScore,
        params.qualification.qualification_type,
        params.qualification.qualification_score,
        params.qualification.qualification_reason,
        params.qualification.confidence_level,
      ]
    );
  } else {
    const ins = await sql.query(
      `INSERT INTO owner_buyer_prospects (
         owner_user_id, workspace_id, last_job_id, company_name, contact_person_name,
         website, normalized_domain, primary_email, all_emails_json,
         primary_phone, normalized_phone, all_phones_json, is_pakistan_phone,
         country, city, geography_scope, company_category, acquisition_signals,
         description, primary_source_url, discovery_query, discovery_provider,
         qualification_type, qualification_score, qualification_reason, confidence_level,
         evidence_snippets_json, crm_status
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12::jsonb,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27::jsonb,'New'
       )
       RETURNING id`,
      [
        params.ownerUserId,
        params.workspaceId,
        params.jobId,
        params.companyName.slice(0, 260),
        params.contactPersonName ? params.contactPersonName.slice(0, 180) : null,
        params.website,
        params.domain || null,
        primaryEmail,
        JSON.stringify(params.emails),
        primaryPhone,
        normalizedPhone,
        JSON.stringify(sortedPhones),
        isPakistanPhone,
        params.country || null,
        params.city || null,
        params.geographyScope,
        params.companyCategory,
        params.qualification.acquisition_signals,
        params.description.slice(0, 1200),
        params.primarySourceUrl,
        params.discoveryQuery,
        params.discoveryProvider,
        params.qualification.qualification_type,
        params.qualification.qualification_score,
        params.qualification.qualification_reason,
        params.qualification.confidence_level,
        JSON.stringify(params.qualification.evidence_snippets),
      ]
    );
    prospectId = Number(ins[0].id);
  }

  await sql
    .query(
      `INSERT INTO owner_buyer_sources (prospect_id, owner_user_id, job_id, source_url, search_query, search_provider, snippet)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (prospect_id, source_url) DO UPDATE SET
         job_id = EXCLUDED.job_id,
         snippet = COALESCE(NULLIF(EXCLUDED.snippet,''), owner_buyer_sources.snippet)`,
      [
        prospectId,
        params.ownerUserId,
        params.jobId,
        params.primarySourceUrl,
        params.discoveryQuery,
        params.discoveryProvider,
        params.snippet.slice(0, 500),
      ]
    )
    .catch(() => {});

  return { prospectId, mergedDuplicate };
}

/**
 * Executes ONE checkpointed step of a Buyer Discovery Search Job:
 * - Step Type 1: Runs next PENDING search query via executeMultiProviderSearch -> populates candidate_urls_json
 * - Step Type 2: Visits & qualifies up to 2 PENDING candidate URLs via researchOfficialWebsite -> saves immediately
 */
export async function processBuyerDiscoveryJobStep(
  sql: any,
  jobId: string,
  ownerUserId: number,
  workspaceId: number
): Promise<{ job: any; stepAction: string; stepMessage: string; hasMoreSteps: boolean }> {
  const jobRows = await sql.query(
    "SELECT * FROM owner_buyer_search_jobs WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [jobId, ownerUserId]
  );
  const job = jobRows?.[0];
  if (!job) throw new Error("Buyer search job not found");

  if (job.status !== "RUNNING") {
    return {
      job,
      stepAction: "HALTS",
      stepMessage: `Job is ${job.status}.`,
      hasMoreSteps: false,
    };
  }

  const queries: any[] = Array.isArray(job.queries_json) ? [...job.queries_json] : [];
  const candidates: any[] = Array.isArray(job.candidate_urls_json) ? [...job.candidate_urls_json] : [];
  const targetLimit = Math.max(3, Math.min(50, Number(job.results_limit || 15)));

  // Step Phase A: Run next pending search query if we haven't finished search queries yet
  const pendingQueryIdx = queries.findIndex((q) => q.status === "PENDING");
  if (pendingQueryIdx >= 0 && candidates.length < targetLimit * 2) {
    const qObj = queries[pendingQueryIdx];
    const searchRes = await executeMultiProviderSearch(qObj.q, {
      numResults: Math.min(15, targetLimit),
      countryCode: qObj.gl || "us",
      targetCountry: job.target_country || (job.geography_mode.startsWith("PAKISTAN") ? "Pakistan" : ""),
    });

    if (searchRes.error && (!searchRes.results || searchRes.results.length === 0)) {
      qObj.status = "FAILED";
      qObj.error = searchRes.error;
      qObj.provider = searchRes.providerUsed;
    } else {
      qObj.status = "COMPLETED";
      qObj.provider = searchRes.providerUsed;
      qObj.results_count = searchRes.results.length;

      const existingDomains = new Set(
        candidates.map((c) => cleanDomain(c.url)).filter(Boolean)
      );
      for (const r of searchRes.results) {
        const dom = cleanDomain(r.link);
        if (!dom || isSkippedDiscoveryDomain(dom)) continue;
        if (existingDomains.has(dom)) continue;
        existingDomains.add(dom);
        candidates.push({
          url: r.link,
          domain: dom,
          title: r.title,
          snippet: r.snippet,
          query: qObj.q,
          provider: searchRes.providerUsed,
          status: "PENDING",
        });
      }
    }

    const generousCap = Math.max(targetLimit * 3, 30);
    const cappedCandidates = candidates.slice(0, generousCap);
    const completedQCount = queries.filter((q) => q.status !== "PENDING").length;
    const anyQSuccess = queries.some((q) => q.status === "COMPLETED");
    const lastErr = qObj.error || job.last_error || null;

    // If all queries finished with zero candidates, mark FAILED honestly with provider error details!
    let nextStatus = "RUNNING";
    if (completedQCount === queries.length && cappedCandidates.length === 0) {
      nextStatus = anyQSuccess ? "COMPLETED" : "FAILED";
    }

    const upd = await sql.query(
      `UPDATE owner_buyer_search_jobs
       SET queries_json = $2::jsonb,
           candidate_urls_json = $3::jsonb,
           queries_completed = $4,
           candidates_total = $5,
           provider_used = COALESCE($6, provider_used),
           last_error = $7,
           status = $8,
           completed_at = CASE WHEN $8 IN ('COMPLETED','FAILED') THEN NOW() ELSE NULL END,
           updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [
        jobId,
        JSON.stringify(queries),
        JSON.stringify(cappedCandidates),
        completedQCount,
        cappedCandidates.length,
        qObj.provider || null,
        lastErr,
        nextStatus,
      ]
    );

    const msg =
      qObj.status === "FAILED"
        ? `Query failed (${qObj.error})`
        : `Query via ${qObj.provider}: queued ${cappedCandidates.length} unique candidate domain(s).`;

    await sql
      .query(
        `INSERT INTO owner_buyer_activity_logs (owner_user_id, job_id, event_type, status, message)
         VALUES ($1, $2, 'SEARCH_QUERY_EXECUTED', $3, $4)`,
        [ownerUserId, jobId, qObj.status === "FAILED" ? "ERROR" : "INFO", msg]
      )
      .catch(() => {});

    return {
      job: upd[0],
      stepAction: "SEARCH_QUERY",
      stepMessage: msg,
      hasMoreSteps: upd[0].status === "RUNNING",
    };
  }

  // Step Phase B: Check if target prospect quota already satisfied, else research up to 2 pending candidates
  const jobTargetLimit = Math.max(3, Math.min(50, Number(job.results_limit || 15)));
  if (Number(job.prospects_saved || 0) >= jobTargetLimit) {
    const hasErr = queries.some((q) => q.status === "FAILED");
    const finalStatus = hasErr ? "COMPLETED_WITH_ERRORS" : "COMPLETED";
    const upd = await sql.query(
      `UPDATE owner_buyer_search_jobs
       SET status = $2,
           completed_at = NOW(),
           next_scheduled_run_at = CASE WHEN is_recurring AND COALESCE(schedule_interval_hours, 0) > 0 THEN NOW() + make_interval(hours => schedule_interval_hours) ELSE next_scheduled_run_at END,
           updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [jobId, finalStatus]
    );
    return {
      job: upd[0],
      stepAction: "DONE",
      stepMessage: `Target reached (${upd[0].prospects_saved}/${jobTargetLimit} buyer prospect(s) saved).`,
      hasMoreSteps: false,
    };
  }

  const pendingCandIndices: number[] = [];
  for (let i = 0; i < candidates.length && pendingCandIndices.length < 2; i++) {
    if (candidates[i].status === "PENDING") pendingCandIndices.push(i);
  }

  if (pendingCandIndices.length === 0) {
    const hasErr = queries.some((q) => q.status === "FAILED");
    const finalStatus = hasErr ? "COMPLETED_WITH_ERRORS" : "COMPLETED";
    const totalSaved = Number(job.prospects_saved || 0);
    const failedCandCount = candidates.filter((c) => c.status === "FAILED").length;
    const shortfallNote =
      totalSaved < jobTargetLimit
        ? `Searched ${candidates.length} candidate domain(s); saved ${totalSaved} of ${jobTargetLimit} requested (${failedCandCount} unreachable or skipped).`
        : null;
    const upd = await sql.query(
      `UPDATE owner_buyer_search_jobs
       SET status = $2,
           last_error = COALESCE($3, last_error),
           completed_at = NOW(),
           next_scheduled_run_at = CASE WHEN is_recurring AND COALESCE(schedule_interval_hours, 0) > 0 THEN NOW() + make_interval(hours => schedule_interval_hours) ELSE next_scheduled_run_at END,
           updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [jobId, finalStatus, shortfallNote]
    );
    return {
      job: upd[0],
      stepAction: "DONE",
      stepMessage: shortfallNote || `Discovery completed (${upd[0].prospects_saved} prospect(s) saved).`,
      hasMoreSteps: false,
    };
  }

  let savedNow = 0;
  let dupNow = 0;
  const geoScope: "PAKISTAN" | "INTERNATIONAL" =
    job.geography_mode === "PAKISTAN" || job.geography_mode === "PAKISTAN_CITY"
      ? "PAKISTAN"
      : "INTERNATIONAL";
  const defaultCountryHint =
    geoScope === "PAKISTAN" ? "Pakistan" : job.target_country || "";

  for (const idx of pendingCandIndices) {
    // Re-check Pause / Stop flag cleanly between candidates
    const checkStatus = await sql.query("SELECT status FROM owner_buyer_search_jobs WHERE id = $1", [jobId]);
    if (checkStatus?.[0]?.status !== "RUNNING") break;

    const cand = candidates[idx];
    try {
      let originUrl = cand.url;
      try {
        originUrl = new URL(cand.url).origin;
      } catch {}
      assertSafeOutboundHttpUrl(originUrl);

      const siteRes = await researchOfficialWebsite(cand.url, {
        countryHint: defaultCountryHint,
        timeoutMs: 6500,
      });

      const emailsFormatted: Array<{ email: string; status: string; sourceUrl: string }> = [];
      for (const em of (siteRes?.emails || []).slice(0, 4)) {
        const verified = await verifyBusinessEmailHonest(em.email, em.sourceUrl || cand.url, {
          resolveMx: true,
        });
        if (verified.email && verified.syntaxValid) {
          emailsFormatted.push({
            email: verified.email,
            status: verified.status,
            sourceUrl: em.sourceUrl || cand.url,
          });
        }
      }

      const phonesFormatted: Array<{ raw: string; e164: string | null; isPk: boolean; sourceUrl?: string }> = [];
      for (const ph of (siteRes?.phones || []).slice(0, 4)) {
        const rawPh = String(ph.normalized || ph.raw || "").trim();
        if (!rawPh) continue;
        const norm = normalizePhoneNumberStrict(rawPh, defaultCountryHint || null);
        const e164 = norm.valid ? norm.normalizedE164 : null;
        const isPk = Boolean(e164?.startsWith("+92") || norm.countryIso === "PK");
        phonesFormatted.push({
          raw: rawPh,
          e164,
          isPk,
          sourceUrl: ph.sourceUrl || cand.url,
        });
      }

      const qualification = qualifyBuyerProspectHonest({
        title: cand.title || cand.domain,
        snippet: cand.snippet || "",
        pageTextSample: `${siteRes?.businessName || ""} ${siteRes?.address || ""}`,
        domain: cand.domain,
        buyerCategory: job.buyer_category,
        hasPhone: phonesFormatted.length > 0,
        hasEmail: emailsFormatted.length > 0,
      });

      const companyName =
        (siteRes?.businessName && siteRes.businessName.length > 2 ? siteRes.businessName : "") ||
        String(cand.title || cand.domain).split(/\s[-|–—·]\s/)[0].trim() ||
        cand.domain;

      const upRes = await upsertDiscoveredBuyerProspect(sql, {
        ownerUserId,
        workspaceId,
        jobId,
        companyName,
        contactPersonName: null,
        website: originUrl,
        domain: cand.domain,
        emails: emailsFormatted,
        phones: phonesFormatted,
        country: defaultCountryHint || (isSocialOrDirectoryHost(cand.domain) ? "" : ""),
        city: job.target_city || "",
        geographyScope: geoScope,
        companyCategory: job.buyer_category,
        description: cand.snippet || "",
        primarySourceUrl: cand.url,
        discoveryQuery: cand.query,
        discoveryProvider: cand.provider,
        snippet: cand.snippet || "",
        qualification,
      });

      cand.status = "COMPLETED";
      if (upRes.mergedDuplicate) dupNow++;
      else savedNow++;
    } catch (err: any) {
      cand.status = "FAILED";
      cand.error = err?.message || "Research skipped/error";
    }
  }

  const processedTotal = candidates.filter((c) => c.status !== "PENDING").length;
  const totalSavedAfterStep = Number(job.prospects_saved || 0) + savedNow;
  const reachedTarget = totalSavedAfterStep >= jobTargetLimit;
  const stillPending = !reachedTarget && candidates.some((c) => c.status === "PENDING");
  const curJobStatusRes = await sql.query("SELECT status FROM owner_buyer_search_jobs WHERE id = $1", [jobId]);
  let finalJobStatus = String(curJobStatusRes?.[0]?.status || "RUNNING");
  let shortfallNote: string | null = null;
  if (finalJobStatus === "RUNNING" && !stillPending) {
    finalJobStatus = queries.some((q) => q.status === "FAILED") ? "COMPLETED_WITH_ERRORS" : "COMPLETED";
    if (!reachedTarget && totalSavedAfterStep < jobTargetLimit) {
      const failedCandCount = candidates.filter((c) => c.status === "FAILED").length;
      shortfallNote = `Searched ${candidates.length} candidate domain(s); saved ${totalSavedAfterStep} of ${jobTargetLimit} requested (${failedCandCount} unreachable or skipped).`;
    }
  }

  const upd = await sql.query(
    `UPDATE owner_buyer_search_jobs
     SET candidate_urls_json = $2::jsonb,
         candidates_processed = $3,
         prospects_saved = prospects_saved + $4,
         duplicates_merged = duplicates_merged + $5,
         status = $6,
         last_error = COALESCE($7, last_error),
         completed_at = CASE WHEN $6 IN ('COMPLETED','COMPLETED_WITH_ERRORS') THEN NOW() ELSE NULL END,
         next_scheduled_run_at = CASE WHEN $6 IN ('COMPLETED','COMPLETED_WITH_ERRORS') AND is_recurring AND COALESCE(schedule_interval_hours, 0) > 0 THEN NOW() + make_interval(hours => schedule_interval_hours) ELSE next_scheduled_run_at END,
         updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [jobId, JSON.stringify(candidates), processedTotal, savedNow, dupNow, finalJobStatus, shortfallNote]
  );

  return {
    job: upd[0],
    stepAction: "CRAWL_PROSPECTS",
    stepMessage: `Researched ${pendingCandIndices.length} candidate website(s): saved ${savedNow} new prospect(s), merged ${dupNow} duplicate(s).`,
    hasMoreSteps: upd[0].status === "RUNNING",
  };
}
