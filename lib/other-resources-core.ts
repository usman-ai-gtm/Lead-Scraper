import { executeMultiProviderSearch } from "@/lib/search-providers";
import { cleanDomain, researchOfficialWebsite, verifyBusinessEmailHonest } from "@/lib/enrichment-website-researcher";
import { normalizePhoneNumberStrict } from "@/lib/whatsapp-verify-phone";

export const OTHER_RESOURCE_PLATFORMS = [
  { key: "ALL", label: "All Supported Sources" },
  { key: "GOOGLE_SEARCH", label: "Google Search (Web)" },
  { key: "YOUTUBE", label: "YouTube Channels" },
  { key: "TIKTOK", label: "TikTok Profiles" },
  { key: "INSTAGRAM", label: "Instagram Business" },
  { key: "FACEBOOK", label: "Facebook Pages" },
  { key: "REDDIT", label: "Reddit Discussions" },
  { key: "DIRECTORIES", label: "Public Directories" },
] as const;

export function inferPlatformFromUrl(url: string): string {
  const u = String(url || "").toLowerCase();
  if (u.includes("youtube.com") || u.includes("youtu.be")) return "YouTube";
  if (u.includes("tiktok.com")) return "TikTok";
  if (u.includes("instagram.com")) return "Instagram";
  if (u.includes("facebook.com") || u.includes("fb.com")) return "Facebook";
  if (u.includes("reddit.com")) return "Reddit";
  if (/(clutch\.co|crunchbase\.com|yelp\.com|yellowpages|trustpilot|g2\.com|capterra|goodfirms)/.test(u)) {
    return "Public Directories";
  }
  return "Google Search";
}

export function normalizeSourceUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.startsWith("http") ? rawUrl : `https://${rawUrl}`);
    return `${u.hostname.replace(/^www\./, "").toLowerCase()}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return String(rawUrl || "").trim().toLowerCase();
  }
}

export function buildOtherResourceQueries(input: {
  keyword: string;
  business_category?: string | null;
  industry?: string | null;
  country?: string | null;
  city?: string | null;
  platforms: string[];
  custom_query?: string | null;
}): Array<{ q: string; gl: string; platformKey: string; label: string }> {
  const kw = String(input.keyword || "").trim();
  const cat = String(input.business_category || "").trim();
  const ind = String(input.industry || "").trim();
  const country = String(input.country || "").trim();
  const city = String(input.city || "").trim();
  const custom = String(input.custom_query || "").trim();

  const cLow = country.toLowerCase();
  let gl = "us";
  if (cLow.includes("pakistan")) gl = "pk";
  else if (cLow.includes("kingdom") || cLow === "uk") gl = "uk";
  else if (cLow.includes("emirates") || cLow === "uae") gl = "ae";
  else if (cLow.includes("canada")) gl = "ca";
  else if (cLow.includes("australia")) gl = "au";
  else if (cLow.includes("germany")) gl = "de";

  const geoTerm = [city, country].filter(Boolean).join(" ");
  const coreTopic = custom || [kw, cat, ind].filter(Boolean).join(" ");

  const requested = input.platforms.includes("ALL") || input.platforms.length === 0
    ? ["GOOGLE_SEARCH", "YOUTUBE", "TIKTOK", "INSTAGRAM", "FACEBOOK", "REDDIT", "DIRECTORIES"]
    : input.platforms;

  const queries: Array<{ q: string; gl: string; platformKey: string; label: string }> = [];

  for (const pk of requested) {
    if (pk === "GOOGLE_SEARCH") {
      queries.push({
        q: `${coreTopic} ${geoTerm} official website contact`.trim(),
        gl,
        platformKey: "Google Search",
        label: "Google Web Search",
      });
    } else if (pk === "YOUTUBE") {
      queries.push({
        q: `site:youtube.com ${coreTopic} ${geoTerm}`.trim(),
        gl,
        platformKey: "YouTube",
        label: "YouTube Public Search",
      });
    } else if (pk === "TIKTOK") {
      queries.push({
        q: `site:tiktok.com ${coreTopic} ${geoTerm}`.trim(),
        gl,
        platformKey: "TikTok",
        label: "TikTok Public Search",
      });
    } else if (pk === "INSTAGRAM") {
      queries.push({
        q: `site:instagram.com ${coreTopic} ${geoTerm}`.trim(),
        gl,
        platformKey: "Instagram",
        label: "Instagram Public Search",
      });
    } else if (pk === "FACEBOOK") {
      queries.push({
        q: `site:facebook.com ${coreTopic} ${geoTerm}`.trim(),
        gl,
        platformKey: "Facebook",
        label: "Facebook Public Search",
      });
    } else if (pk === "REDDIT") {
      queries.push({
        q: `site:reddit.com ${coreTopic} ${geoTerm}`.trim(),
        gl,
        platformKey: "Reddit",
        label: "Reddit Public Search",
      });
    } else if (pk === "DIRECTORIES") {
      queries.push({
        q: `(site:clutch.co OR site:goodfirms.co OR site:crunchbase.com OR site:yelp.com) ${coreTopic} ${geoTerm}`.trim(),
        gl,
        platformKey: "Public Directories",
        label: "Public Business Directories",
      });
    }
  }

  return queries.slice(0, 8);
}

export async function processOtherResourceJobStep(
  sql: any,
  jobId: string,
  ownerUserId: number,
  workspaceId: number
): Promise<{ job: any; stepAction: string; stepMessage: string; hasMoreSteps: boolean }> {
  const rows = await sql.query(
    "SELECT * FROM owner_other_research_jobs WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [jobId, ownerUserId]
  );
  const job = rows?.[0];
  if (!job) throw new Error("Research job not found");
  if (job.status !== "RUNNING") {
    return { job, stepAction: "HALTS", stepMessage: `Job is ${job.status}.`, hasMoreSteps: false };
  }

  const queries: any[] = Array.isArray(job.queries_json) ? [...job.queries_json] : [];
  const candidates: any[] = Array.isArray(job.candidate_items_json) ? [...job.candidate_items_json] : [];
  const limit = Math.max(5, Math.min(50, Number(job.results_limit || 25)));

  // Phase A: Execute next pending search query
  const pqIdx = queries.findIndex((q) => q.status === "PENDING");
  if (pqIdx >= 0 && candidates.length < limit * 2) {
    const qObj = queries[pqIdx];
    const sr = await executeMultiProviderSearch(qObj.q, {
      numResults: Math.min(20, limit),
      countryCode: qObj.gl || "us",
      targetCountry: job.country || undefined,
    });

    if (sr.error && (!sr.results || sr.results.length === 0)) {
      qObj.status = "FAILED";
      qObj.error = sr.error;
      qObj.provider = sr.providerUsed;
    } else {
      qObj.status = "COMPLETED";
      qObj.provider = sr.providerUsed;
      qObj.results_count = sr.results.length;

      const seenUrls = new Set(candidates.map((c) => c.norm_url));
      for (const r of sr.results || []) {
        const nu = normalizeSourceUrl(r.link);
        if (!nu || seenUrls.has(nu)) continue;
        seenUrls.add(nu);
        candidates.push({
          url: r.link,
          norm_url: nu,
          title: r.title,
          snippet: r.snippet || "",
          platform: inferPlatformFromUrl(r.link),
          query: qObj.q,
          provider: sr.providerUsed,
          status: "PENDING",
        });
      }
    }

    const cappedCandidates = candidates.slice(0, limit * 2);
    const doneQ = queries.filter((q) => q.status !== "PENDING").length;
    const anyQOk = queries.some((q) => q.status === "COMPLETED");
    const nextStatus = doneQ === queries.length && cappedCandidates.length === 0 ? (anyQOk ? "COMPLETED" : "FAILED") : "RUNNING";

    const upd = await sql.query(
      `UPDATE owner_other_research_jobs
       SET queries_json = $2::jsonb,
           candidate_items_json = $3::jsonb,
           queries_completed = $4,
           candidates_total = $5,
           provider_used = COALESCE($6, provider_used),
           last_error = COALESCE($7, last_error),
           status = $8,
           completed_at = CASE WHEN $8 IN ('COMPLETED','FAILED') THEN NOW() ELSE NULL END,
           updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [
        jobId,
        JSON.stringify(queries),
        JSON.stringify(cappedCandidates),
        doneQ,
        cappedCandidates.length,
        qObj.provider || null,
        qObj.error || null,
        nextStatus,
      ]
    );

    return {
      job: upd[0],
      stepAction: "SEARCH_QUERY",
      stepMessage: qObj.error ? `Query failed (${qObj.error})` : `Collected ${sr.results.length} results from ${qObj.label}`,
      hasMoreSteps: upd[0].status === "RUNNING",
    };
  }

  // Phase B: Extract public details from up to 3 pending candidates
  const batchIdx: number[] = [];
  for (let i = 0; i < candidates.length && batchIdx.length < 3; i++) {
    if (candidates[i].status === "PENDING") batchIdx.push(i);
  }
  if (batchIdx.length === 0 || Number(job.results_saved || 0) >= limit) {
    const upd = await sql.query(
      `UPDATE owner_other_research_jobs SET status = 'COMPLETED', completed_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`,
      [jobId]
    );
    return { job: upd[0], stepAction: "COMPLETED", stepMessage: "Research batch completed.", hasMoreSteps: false };
  }

  let savedDelta = 0;
  let dupDelta = 0;

  for (const idx of batchIdx) {
    const cand = candidates[idx];
    const dom = cleanDomain(cand.url);
    const isSocialHost = /(youtube\.com|youtu\.be|tiktok\.com|instagram\.com|facebook\.com|fb\.com|reddit\.com|clutch\.co|crunchbase\.com|yelp\.com|g2\.com|capterra\.com)/i.test(dom);

    let extractedEmails: string[] = [];
    let extractedPhones: string[] = [];
    let description = String(cand.snippet || "").slice(0, 400);

    // Inline snippet regex checks (publicly indexed text only — never fabricate!)
    const emailMatches = `${cand.title} ${cand.snippet}`.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    for (const em of emailMatches) {
      const ver = await verifyBusinessEmailHonest(em, dom).catch(() => null);
      if (ver?.email && !extractedEmails.includes(ver.email)) extractedEmails.push(ver.email);
    }
    const phoneMatches = `${cand.title} ${cand.snippet}`.match(/(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g) || [];
    for (const ph of phoneMatches) {
      if (!extractedPhones.includes(ph.trim())) extractedPhones.push(ph.trim());
    }

    // Crawl official non-social business website politely for public contact info
    if (!isSocialHost && dom) {
      try {
        const webRes = await researchOfficialWebsite(`https://${dom}`, {
          countryHint: job.country || undefined,
          timeoutMs: 4500,
        });
        if (webRes?.emails?.length) {
          for (const em of webRes.emails) {
            const addr = String(typeof em === "string" ? em : em?.email || "").trim().toLowerCase();
            if (addr && !extractedEmails.includes(addr)) extractedEmails.push(addr);
          }
        }
        if (webRes?.phones?.length) {
          for (const ph of webRes.phones) {
            const phStr = String(typeof ph === "string" ? ph : ph?.normalized || ph?.raw || "").trim();
            if (phStr && !extractedPhones.includes(phStr)) extractedPhones.push(phStr);
          }
        }
      } catch {}
    }

    const bestEmail = extractedEmails[0] || null;
    const rawPhone = extractedPhones[0] || null;
    const normPhone = rawPhone ? normalizePhoneNumberStrict(rawPhone, job.country || null) : null;
    const e164 = normPhone?.valid ? normPhone.normalizedE164 : null;

    const cleanName = String(cand.title || dom)
      .split(/\s*[|\-–]\s*/)[0]
      .replace(/^@\w+\s*/, "")
      .trim()
      .slice(0, 180) || dom || "Public Business Profile";

    const ins = await sql.query(
      `INSERT INTO owner_other_research_results (
         owner_user_id, workspace_id, job_id, business_name, source_platform,
         source_url, normalized_source_url, website, normalized_domain,
         public_email, email_status, public_phone, normalized_phone, phone_status,
         social_profile_url, description, location_text, country, city,
         keyword, business_category, industry, search_query, discovery_provider
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
       ON CONFLICT (owner_user_id, normalized_source_url) DO NOTHING
       RETURNING id`,
      [
        ownerUserId,
        workspaceId,
        jobId,
        cleanName,
        cand.platform,
        cand.url,
        cand.norm_url,
        !isSocialHost && dom ? `https://${dom}` : null,
        !isSocialHost ? dom : null,
        bestEmail,
        bestEmail ? "PUBLIC_FOUND" : "MISSING",
        rawPhone,
        e164,
        rawPhone ? (e164 ? "E164_NORMALIZED" : "FOUND_RAW") : "MISSING",
        isSocialHost ? cand.url : null,
        description || null,
        [job.city, job.country].filter(Boolean).join(", ") || null,
        job.country || null,
        job.city || null,
        job.keyword,
        job.business_category || null,
        job.industry || null,
        cand.query,
        cand.provider,
      ]
    );

    if (ins && ins.length > 0) savedDelta++;
    else dupDelta++;

    cand.status = "PROCESSED";
  }

  const totalSaved = Number(job.results_saved || 0) + savedDelta;
  const processedCands = candidates.filter((c) => c.status !== "PENDING").length;
  const remainingCands = candidates.some((c) => c.status === "PENDING");
  const finished = !remainingCands || totalSaved >= limit;

  const upd = await sql.query(
    `UPDATE owner_other_research_jobs
     SET candidate_items_json = $2::jsonb,
         candidates_processed = $3,
         results_saved = results_saved + $4,
         duplicates_merged = duplicates_merged + $5,
         status = CASE WHEN $6 THEN 'COMPLETED' ELSE status END,
         completed_at = CASE WHEN $6 THEN NOW() ELSE completed_at END,
         updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [jobId, JSON.stringify(candidates), processedCands, savedDelta, dupDelta, finished]
  );

  return {
    job: upd[0],
    stepAction: finished ? "COMPLETED" : "EXTRACTED_BATCH",
    stepMessage: `Processed ${batchIdx.length} source(s): saved ${savedDelta} new, merged ${dupDelta} duplicate(s).`,
    hasMoreSteps: upd[0].status === "RUNNING" && !finished,
  };
}
