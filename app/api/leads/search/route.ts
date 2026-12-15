import { NextResponse } from "next/server";
import {
  getCurrentUserFromRequest,
  isAuthorizedOwner,
  verifyClientActiveSubscription,
  saveServerlessSearchRecordAndLeads,
  getPktDateTime,
} from "@/lib/serverless-auth";
import {
  saveNeonSearchRecordAndLeads,
  isNeonConfigured,
  getNeonSql,
  getNeonWorkspaceLeadSignatures,
  getWorkspaceLeadQuotaState,
  acquireActiveSearchJob,
  completeActiveSearchJob,
  logAccountAudit,
} from "@/lib/neon-db";
import { interpretSearchIntent, SearchIntentResult } from "@/lib/ai-search-parser";
import {
  LeadUseCaseId,
  B2B_USE_CASE_PROFILES,
  classifyUseCaseIntent,
  canonicalCountryKey,
  extractOwnedCompanyDomain,
  resolveGeoSpec,
} from "@/lib/b2b-verticals";
import {
  evaluateContactRequirement,
  calculateLeadQualityScore,
  ContactRequirement,
} from "@/lib/lead-quality-engine";
import { normalizeCountryName } from "@/lib/countries";
import { parseMapsCountriesAndCities } from "@/lib/maps-extractor";
import { consumeFree48hFeatureQuota } from "@/lib/free-48h";
import { consumeRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";
import {
  verifyLeadEmailTruthfully,
  evaluatePhoneQualityTruthfully,
} from "@/lib/contact-verification";
import {
  lookupGleifEntity,
  searchUkCompaniesHouse,
  getFreeSourceCapabilities,
} from "@/lib/free-sources";
import {
  cleanDomain,
  cleanBusinessName,
  isGenericTitleText,
  isNoiseOrListicleResult,
  generateB2bKeywordVariations,
  extractContactsFromText,
  crawlWebsiteForContacts,
  querySerperForDomainContact,
  computeLeadRelevanceScore,
  mergeLeadIntoList,
  QualifiedLeadItem,
  DiscoveredContact,
} from "@/lib/search-intelligence";
import { executeMultiProviderSearch, UnifiedSearchOrganicResult } from "@/lib/search-providers";
import { resolveProviderKey } from "@/lib/provider-credentials";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface SerperOrganicItem {
  title?: string;
  link?: string;
  snippet?: string;
  position?: number;
}

interface SourceStatus {
  id: string;
  source_name: string;
  status: "WORKING" | "NO RESULTS" | "NOT CONFIGURED" | "RATE LIMITED" | "ERROR" | "SKIPPED";
  leads_contributed: number;
  sample_url?: string;
  error_detail?: string;
}

interface SearchChannel {
  id: string;
  name: string;
  platformLabel: string;
  buildQuery: (variation: string, geoCity: string, geoCountry: string, gl: string) => string;
}

interface CollectedCandidate {
  channelId: string;
  platformLabel: string;
  title: string;
  link: string;
  snippet: string;
  rawHost: string;
  ownedDomain: string;
  businessName: string;
  snippetEmails: string[];
  snippetPhones: string[];
  country: string;
  city: string;
}

function buildIntentChannels(
  useCase: LeadUseCaseId,
  effectiveKeyword: string,
  aiStrategy: SearchIntentResult,
  countryName: string,
  glCode: string
): SearchChannel[] {
  const shortCountry =
    countryName === "United States"
      ? "USA"
      : countryName === "United Kingdom"
      ? "UK"
      : countryName === "United Arab Emirates"
      ? "UAE"
      : countryName === "Global"
      ? ""
      : countryName;

  const tldHint =
    glCode === "de"
      ? "site:.de"
      : glCode === "gb"
      ? "site:.co.uk OR site:.uk"
      : glCode === "au"
      ? "site:.com.au"
      : glCode === "ca"
      ? "site:.ca"
      : glCode === "ae"
      ? "site:.ae OR Dubai"
      : glCode === "pk"
      ? "site:.pk OR Pakistan"
      : glCode === "in"
      ? "site:.in OR India"
      : "";

  const deLegalHint = glCode === "de" ? "(impressum OR kontakt OR e-mail)" : "(contact OR email OR phone)";

  const channels: SearchChannel[] = [];

  if (useCase === "hiring_signals") {
    const role = aiStrategy.hiring_role || effectiveKeyword;
    channels.push(
      {
        id: "company_careers",
        name: "Company Career & Hiring Pages",
        platformLabel: "Company Career Page (Hiring Signal)",
        buildQuery: (_v, c, co) =>
          `"${role}" (careers OR "we are hiring" OR "join our team" OR "open positions") ${[c, shortCountry || co].filter(Boolean).join(" ")} -site:indeed.com -site:glassdoor.com -site:ziprecruiter.com`,
      },
      {
        id: "ats_boards",
        name: "Public ATS Job Portals (Greenhouse/Lever/Workable)",
        platformLabel: "Public ATS Career Portal",
        buildQuery: (_v, c, co) =>
          `(site:boards.greenhouse.io OR site:jobs.lever.co OR site:apply.workable.com OR site:jobs.ashbyhq.com) "${role}" ${[c, shortCountry || co].filter(Boolean).join(" ")}`,
      },
      {
        id: "google_organic",
        name: "Google Organic Hiring Announcements",
        platformLabel: "Google Organic Hiring Search",
        buildQuery: (_v, c, co) =>
          `"hiring ${role}" OR "looking for ${role}" ${[c, shortCountry || co].filter(Boolean).join(" ")} email -site:indeed.com -site:glassdoor.com`,
      }
    );
    return channels;
  }

  if (useCase === "ecommerce_shopify") {
    const nicheTerm = effectiveKeyword
      .replace(/\b(shopify|woocommerce|stores?|brands?|online|shops?|websites?)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    const nicheQuery = nicheTerm ? `"${nicheTerm}" ` : "";
    const locTerm = shortCountry || countryName || "";

    channels.push(
      {
        id: "ecommerce_shopify",
        name: "Shopify Storefronts & Powered-By Sites",
        platformLabel: "Shopify Storefront",
        buildQuery: (_v, c, co) =>
          `${tldHint ? `(${tldHint}) ` : ""}"powered by shopify" ${nicheQuery}${c || locTerm || co} (contact OR email) -site:shopify.com -site:apps.shopify.com`,
      },
      {
        id: "myshopify_stores",
        name: "Shopify Direct Store Domains",
        platformLabel: "Shopify Storefront",
        buildQuery: (_v, c, co) =>
          `(site:myshopify.com OR "cdn.shopify.com") ${nicheQuery}${[c, locTerm || co].filter(Boolean).join(" ")} (email OR contact OR "@") -site:shopify.com`,
      },
      {
        id: "official_websites",
        name: "Regional E-commerce Websites",
        platformLabel: "Official Store Website",
        buildQuery: (_v, c, co) =>
          `${tldHint ? `(${tldHint}) ` : ""}${nicheQuery || "shopify online store"} (collections OR "add to cart") (email OR contact) ${c || locTerm || co} -site:shopify.com -"top 10" -"best"`,
      },
      {
        id: "instagram_business",
        name: "Instagram E-commerce Brands",
        platformLabel: "Instagram Store Profile",
        buildQuery: (_v, c, co) =>
          `site:instagram.com ${nicheQuery || "shopify"} ${[c, locTerm || co].filter(Boolean).join(" ")} (email OR "@gmail.com" OR shop)`,
      }
    );
    return channels;
  }

  if (useCase === "decision_makers") {
    channels.push(
      {
        id: "linkedin_people",
        name: "LinkedIn Public Decision Makers",
        platformLabel: "LinkedIn Decision Maker",
        buildQuery: (v, c, co) =>
          `site:linkedin.com/in ("founder" OR "CEO" OR "managing partner" OR "director") "${v}" ${[c, shortCountry || co].filter(Boolean).join(" ")}`,
      },
      {
        id: "official_websites",
        name: "Company Leadership & Contact Pages",
        platformLabel: "Official Company Website",
        buildQuery: (v, c, co) =>
          `"${v}" (leadership OR "our team" OR founders OR partner) contact email ${[c, shortCountry || co].filter(Boolean).join(" ")}`,
      },
      {
        id: "linkedin_company",
        name: "LinkedIn Company Directory",
        platformLabel: "LinkedIn Company Profile",
        buildQuery: (v, c, co) =>
          `site:linkedin.com/company "${v}" ${[c, shortCountry || co].filter(Boolean).join(" ")}`,
      }
    );
    return channels;
  }

  if (useCase === "wholesale_manufacturing") {
    channels.push(
      {
        id: "official_websites",
        name: "Official Manufacturer & Supplier Websites",
        platformLabel: "Official Company Website",
        buildQuery: (v, c, co) =>
          glCode === "de"
            ? `(site:.de) (${v} OR hersteller OR maschinenbau OR industrie) (impressum OR kontakt) ${c || "Deutschland"} -"top 10" -site:alibaba.com`
            : `${tldHint ? `(${tldHint}) ` : ""}${v} ${deLegalHint} ${[c, shortCountry || co].filter(Boolean).join(" ")} -"top 10" -site:alibaba.com -site:made-in-china.com`,
      },
      {
        id: "wholesale_b2b",
        name: "B2B Distributors & Trade Suppliers",
        platformLabel: "B2B Trade Website",
        buildQuery: (_v, c, co) =>
          glCode === "de"
            ? `(hersteller OR industrieunternehmen OR manufacturing) (gmbh OR ag) (email OR telefon OR kontakt) ${c || "Germany"} -"top 10"`
            : `"${effectiveKeyword}" (manufacturer OR distributor OR wholesale OR factory) email ${[c, shortCountry || co].filter(Boolean).join(" ")} -"top 10"`,
      },
      {
        id: "linkedin_company",
        name: "LinkedIn Company Directory",
        platformLabel: "LinkedIn Company Profile",
        buildQuery: (v, c, co) =>
          `site:linkedin.com/company "${effectiveKeyword}" ${[c, shortCountry || co].filter(Boolean).join(" ")}`,
      }
    );
    return channels;
  }

  // Balanced B2B defaults for local_services, agency_web_audit, finance_accounting, commercial_real_estate, software_it, general_b2b
  channels.push(
    {
      id: "official_websites",
      name: "Official Business Websites",
      platformLabel: "Official Business Website",
      buildQuery: (v, c, co) =>
        `${tldHint ? `(${tldHint}) ` : ""}${v} ${deLegalHint} ${c || shortCountry || co} -"top 10" -"best 10" -reddit -quora`,
    },
    {
      id: "google_organic",
      name: "Google Organic Web Search",
      platformLabel: "Google Organic Web Search",
      buildQuery: (v, c, co) =>
        `${v} ${c || shortCountry || co} email OR phone -"top 10" -"best" -pinterest -reddit`,
    },
    {
      id: "linkedin_company",
      name: "LinkedIn Public Company Directory",
      platformLabel: "LinkedIn Public Company Profile",
      buildQuery: (_v, c, co) =>
        `site:linkedin.com/company "${effectiveKeyword}" ${[c, shortCountry || co].filter(Boolean).join(" ")}`,
    },
    {
      id: "social_business",
      name: "Facebook & Instagram Business Profiles",
      platformLabel: "Public Social Business Profile",
      buildQuery: (_v, c, co) =>
        `(site:facebook.com OR site:instagram.com) "${effectiveKeyword}" ${[c, shortCountry || co].filter(Boolean).join(" ")} (email OR contact OR "@")`,
    }
  );

  return channels;
}

/**
 * Bounded resolver for ATS / LinkedIn company pages lacking public emails on the platform URL itself.
 */
async function resolveOfficialCompanyDomain(
  businessName: string,
  country: string,
  activeSearchKey: string
): Promise<string> {
  if (!businessName || !activeSearchKey) return "";
  try {
    const shortCo =
      country === "United States" ? "USA" : country === "United Kingdom" ? "UK" : country === "Global" ? "" : country;
    const q = `"${businessName}" ${shortCo} official website -site:linkedin.com -site:greenhouse.io -site:lever.co -site:indeed.com -site:glassdoor.com`;
    const searchResp = await executeMultiProviderSearch(q, { numResults: 4, targetCountry: country });
    for (const o of searchResp.results) {
      const owned = extractOwnedCompanyDomain(o.link);
      if (owned) return owned;
    }
  } catch {
    // Non-fatal
  }
  return "";
}

export async function POST(req: Request) {
  const startTime = Date.now();
  let currentJobId: string | null = null;
  const qualifiedLeads: QualifiedLeadItem[] = [];

  try {
    const body = await req.json().catch(() => ({}));
    const currentUser = getCurrentUserFromRequest(req);

    const rawKeyword = String(body.keyword || body.query || body.natural_query || "").trim();
    const rawIndustry = String(body.industry || "").trim();
    const explicitFocus = String(body.search_focus || body.use_case || "auto").trim();
    const useBusinessProfile = Boolean(body.use_business_profile || body.use_profile);
    let targetCount = Math.min(1000, Math.max(1, Number(body.target_count || body.limit) || 50));

    const geo = parseMapsCountriesAndCities(body);
    if (geo.error) {
      return NextResponse.json(
        { status: "error", message: geo.error, qualified_count: 0, leads: [] },
        { status: 400 }
      );
    }
    const countriesList = geo.countries;

    const authCheck = await verifyClientActiveSubscription(
      currentUser,
      countriesList.length > 1 ? "multi_country_search" : "find_leads"
    );
    if (!authCheck.allowed) {
      return NextResponse.json(
        { status: "error", message: authCheck.message },
        { status: authCheck.statusCode || 403 }
      );
    }
    const workspaceId = Number(authCheck.userRecord?.workspace_id || currentUser.workspace_id) || 1;

    if (authCheck.trialStatus?.isActive) {
      const remFind = authCheck.trialStatus.remainingFindInCurrentDay;
      if (remFind <= 0) {
        const dayNum = authCheck.trialStatus.windowNumber || 1;
        return NextResponse.json(
          {
            status: "error",
            code: "TRIAL_DAILY_QUOTA_EXCEEDED",
            message: `48-Hour Trial Day ${dayNum} Find Leads limit reached (${dayNum === 1 ? "5/5" : "10/10"} used). Google Maps Leads allowance is tracked separately; ${dayNum === 1 ? "Day 2 opens 10 Find Leads after 24 hours." : "upgrade to unlock unlimited search."}`,
            trial_48h: authCheck.trialStatus,
          },
          { status: 403 }
        );
      }
      targetCount = Math.min(targetCount, remFind);
    } else if (isNeonConfigured()) {
      const quota = await getWorkspaceLeadQuotaState(workspaceId, authCheck.userRecord);
      if (quota.remainingLeadsQuota !== null) {
        if (quota.remainingLeadsQuota <= 0) {
          return NextResponse.json(
            {
              status: "error",
              code: "LEAD_QUOTA_EXCEEDED",
              message: `Plan lead allowance exhausted (${quota.leadsUsedInPeriod}/${quota.maxLeadsQuota} leads generated in this subscription period). Upgrade or renew to generate more leads.`,
              remaining_leads_quota: 0,
              max_leads_quota: quota.maxLeadsQuota,
            },
            { status: 403 }
          );
        }
        targetCount = Math.min(targetCount, quota.remainingLeadsQuota);
      }
    }

    const contactRequirement: ContactRequirement = [
      "EMAIL_AND_PHONE",
      "EMAIL_ONLY",
      "PHONE_ONLY",
      "EMAIL_OR_PHONE",
    ].includes(body.contact_requirement)
      ? (body.contact_requirement as ContactRequirement)
      : "EMAIL_AND_PHONE"; // Default: require both email AND phone for highest quality leads

    if (!rawKeyword && !rawIndustry && !useBusinessProfile) {
      return NextResponse.json(
        {
          status: "error",
          message: "Please enter a target keyword or description (e.g. Dental clinics, Shopify stores, Recruitment agencies).",
          qualified_count: 0,
          leads: [],
        },
        { status: 400 }
      );
    }

    const keyword = rawKeyword || rawIndustry || "Business Prospects";
    const countrySummary = countriesList.length > 5 ? `${countriesList.length} Countries` : countriesList.join(", ");
    const citySummary = geo.specificCitiesEnabled
      ? geo.cities.map((c) => c.city).slice(0, 5).join(", ")
      : "";
    const rawCountry = countriesList[0] || "United States";
    const rawCity = geo.specificCitiesEnabled && geo.cities[0] ? geo.cities[0].city : "";

    const rl = await consumeRateLimit({
      bucket: "lead_search",
      identifier: String(workspaceId),
      limit: 20,
      windowSeconds: 60,
    });
    if (!rl.allowed) {
      return rateLimitExceededResponse(
        rl.retryAfterSeconds,
        `Search rate limit reached. Please retry in ${rl.retryAfterSeconds} seconds.`
      );
    }

    const activeSearchKey = (await resolveProviderKey("serper", "SERPER_API_KEY")) ||
      (await resolveProviderKey("serpapi", "SERPAPI_API_KEY")) ||
      (await resolveProviderKey("tavily", "TAVILY_API_KEY")) ||
      (await resolveProviderKey("exa", "EXA_API_KEY")) ||
      (process.env.SERPER_API_KEY || "").trim();

    if (!activeSearchKey) {
      return NextResponse.json(
        {
          status: "error",
          message: "Search discovery engine is currently unavailable. Please try again shortly or contact support.",
          qualified_count: 0,
          leads: [],
        },
        { status: 503 }
      );
    }

    const jobLock = await acquireActiveSearchJob(
      workspaceId,
      Number(authCheck.userRecord?.id || currentUser.id) || 1,
      "WEB_SEARCH",
      keyword,
      countrySummary,
      citySummary,
      targetCount
    );
    if (!jobLock.allowed) {
      return NextResponse.json(
        {
          status: "error",
          code: "SEARCH_ALREADY_RUNNING",
          message:
            jobLock.message ||
            "A lead generation search is already in progress for your workspace. Please wait for it to complete.",
          active_job_id: jobLock.jobId,
        },
        { status: 409 }
      );
    }
    currentJobId = jobLock.jobId || null;

    let businessProfile: any = null;
    if (useBusinessProfile && isNeonConfigured()) {
      try {
        const sql = getNeonSql();
        if (sql) {
          const profileRows = await sql.query(
            "SELECT * FROM workspace_profiles WHERE workspace_id = $1 LIMIT 1",
            [workspaceId]
          );
          if (profileRows && profileRows.length > 0) {
            businessProfile = profileRows[0];
          }
        }
      } catch (err) {
        console.error("Error loading workspace profile for search:", err);
      }
    }

    const aiStrategy: SearchIntentResult = await interpretSearchIntent(
      keyword,
      countrySummary || rawCountry,
      citySummary || rawCity,
      businessProfile,
      explicitFocus
    );

    const effectiveUseCase: LeadUseCaseId =
      explicitFocus && explicitFocus !== "auto"
        ? classifyUseCaseIntent(keyword, explicitFocus)
        : aiStrategy.use_case;
    const effectiveKeyword = aiStrategy.interpreted_keyword || keyword;
    const effectiveCountry = aiStrategy.detected_country || countrySummary || rawCountry;
    const effectiveCity = aiStrategy.detected_city || citySummary || rawCity;

    const combinedVariations = Array.from(
      new Set([
        effectiveKeyword,
        ...aiStrategy.search_variations,
        ...generateB2bKeywordVariations(effectiveKeyword, effectiveCountry, effectiveCity, rawIndustry, effectiveUseCase),
      ].filter(Boolean))
    );

    // Preload workspace deduplication signatures (ignoring legacy platform domains)
    const existingSignatures = isNeonConfigured()
      ? await getNeonWorkspaceLeadSignatures(workspaceId)
      : { domains: new Set<string>(), emails: new Set<string>(), phones: new Set<string>(), placeIds: new Set<string>() };

    const seenDomains = new Set<string>(
      Array.from(existingSignatures.domains).filter((d) => Boolean(extractOwnedCompanyDomain(d)))
    );
    const seenEmails = new Set<string>(existingSignatures.emails);
    const seenPhones = new Set<string>(existingSignatures.phones);
    const seenNames = new Set<string>();
    const seenUrls = new Set<string>();

    let candidatesScanned = 0;
    let excludedExistingDuplicates = 0;
    let missingContactCount = 0;
    let rejectedNoise = 0;
    let rejectedGenericTitle = 0;
    let businessesWithWebsite = 0;
    let totalEmailsFound = 0;
    let totalPhonesFound = 0;
    let bothEmailAndPhoneCount = 0;
    let emailOnlyCount = 0;
    let phoneOnlyCount = 0;
    let noContactCount = 0;
    let missingEmailOnlyRejected = 0;
    let missingPhoneOnlyRejected = 0;
    let missingBothRejected = 0;
    let dbInsertionsSuccessful = 0;
    const partialContactLeads: Array<QualifiedLeadItem & { partial_reason: string }> = [];
    const failedProviders: string[] = [];
    const providerErrorDetails: Array<{ provider: string; status_code: number; reason: string; category: string }> = [];

    const sourceStats: Record<string, SourceStatus> = {};
    const registerChannelStat = (id: string, name: string) => {
      if (!sourceStats[id]) {
        sourceStats[id] = { id, source_name: name, status: "WORKING", leads_contributed: 0 };
      }
    };

    const countryStats: Record<
      string,
      { candidates: number; eligible: number; duplicates: number; missing_contact: number }
    > = {};
    for (const c of countriesList) {
      countryStats[c] = { candidates: 0, eligible: 0, duplicates: 0, missing_contact: 0 };
    }

    const geoTargets: Array<{ country: string; city: string | null }> =
      geo.specificCitiesEnabled && geo.cities.length > 0
        ? geo.cities.map((ct) => ({ country: normalizeCountryName(ct.country), city: ct.city }))
        : countriesList.map((c) => ({ country: normalizeCountryName(c), city: null }));

    const maxPagesPerGeo = Math.min(3, Math.max(1, Math.ceil(targetCount / (8 * Math.max(1, geoTargets.length))) + 1));

    // Optional UK Companies House discovery when key configured
    const hasUkTarget = geoTargets.some((g) => g.country.toLowerCase() === "united kingdom");
    const chCapabilities = getFreeSourceCapabilities().uk_companies_house;
    if (hasUkTarget) {
      registerChannelStat("uk_companies_house", "UK Companies House Official Registry");
      if (!chCapabilities.configured) {
        sourceStats["uk_companies_house"].status = "NOT CONFIGURED";
        sourceStats["uk_companies_house"].error_detail = `Set ${chCapabilities.env_var} to enable direct UK Companies House filings.`;
      }
    }

    for (const geoTarget of geoTargets) {
      if (qualifiedLeads.length >= targetCount || Date.now() - startTime > 38000) break;

      const currentCountry = geoTarget.country;
      const currentCity = geoTarget.city || effectiveCity || "";
      const geoSpec = resolveGeoSpec(currentCountry, currentCity);
      const channels = buildIntentChannels(effectiveUseCase, effectiveKeyword, aiStrategy, currentCountry, geoSpec.glCode);
      for (const ch of channels) registerChannelStat(ch.id, ch.name);

      // Optional UK Companies House feed if active & UK selected
      if (currentCountry.toLowerCase() === "united kingdom" && chCapabilities.configured && Date.now() - startTime < 35000) {
        const chRes = await searchUkCompaniesHouse(effectiveKeyword, currentCity, 8);
        if (chRes.error) {
          sourceStats["uk_companies_house"].status = "ERROR";
          sourceStats["uk_companies_house"].error_detail = chRes.error;
          failedProviders.push(`UK Companies House: ${chRes.error}`);
        } else if (chRes.companies.length === 0) {
          sourceStats["uk_companies_house"].status = "NO RESULTS";
        } else {
          const chResolved = await Promise.all(
            chRes.companies.slice(0, 6).map(async (comp) => {
              const dom = await resolveOfficialCompanyDomain(comp.companyName, "United Kingdom", activeSearchKey);
              return { comp, dom };
            })
          );
          for (const { comp, dom } of chResolved) {
            if (!dom || seenDomains.has(dom)) continue;
            const crawl = await crawlWebsiteForContacts(dom, "", "", { countryName: "United Kingdom" });
            const evalRes = evaluateContactRequirement({ email: crawl.email, phone: crawl.phone }, contactRequirement, "United Kingdom");
            if (!evalRes.eligible) continue;
            const pkt = getPktDateTime();
            const q = calculateLeadQualityScore({
              business_name: comp.companyName,
              email: evalRes.normalizedEmail || crawl.email,
              phone: evalRes.normalizedPhone || crawl.phone,
              website: `https://${dom}`,
              country: "United Kingdom",
              city: comp.locality || currentCity,
            });
            const rel = computeLeadRelevanceScore({
              businessName: comp.companyName,
              ownedDomain: dom,
              keyword: effectiveKeyword,
              useCase: effectiveUseCase,
              geo: geoSpec,
              research: crawl,
            });
            const item: QualifiedLeadItem = {
              id: Date.now() + qualifiedLeads.length + 1,
              business_name: comp.companyName,
              website: `https://${dom}`,
              domain: dom,
              email: evalRes.normalizedEmail || crawl.email,
              email_source_url: crawl.emailSourceUrl || `https://${dom}`,
              email_status: crawl.emailStatus || "Domain Valid",
              phone: evalRes.normalizedPhone || crawl.phone,
              phone_source_url: crawl.phoneSourceUrl || "",
              phone_status: crawl.phoneStatus || "Not Found",
              country: "United Kingdom",
              city: comp.locality || currentCity,
              address: comp.addressSnippet || [comp.locality, comp.postalCode, "United Kingdom"].filter(Boolean).join(", "),
              industry: aiStrategy.industry || effectiveKeyword,
              source_platform: "UK Companies House + Website",
              original_source_url: comp.registryUrl,
              search_keyword: effectiveKeyword,
              search_date: pkt.date,
              search_time: pkt.time,
              saved_date: pkt.date,
              saved_time: pkt.time,
              extraction_date: pkt.date,
              extraction_time: pkt.time,
              created_at: new Date().toISOString(),
              quality_score: q.score,
              quality_category: q.category,
              quality_reasons: q.reasons,
              relevance_score: rel.score,
              relevance_reasons: rel.reasons,
              positive_signals: `Companies House Active #${comp.companyNumber}`,
              buying_intent_category: B2B_USE_CASE_PROFILES[effectiveUseCase].label,
              enrichment_data: { companies_house: comp, tech_stack: crawl.techStack || [] },
              contact_requirement: contactRequirement,
            };
            if (mergeLeadIntoList(qualifiedLeads, item, seenDomains, seenNames, seenEmails, seenPhones)) {
              sourceStats["uk_companies_house"].leads_contributed += 1;
              sourceStats["uk_companies_house"].sample_url = comp.registryUrl;
              if (countryStats[currentCountry]) countryStats[currentCountry].eligible++;
            }
          }
        }
      }

      for (let pageNum = 1; pageNum <= maxPagesPerGeo; pageNum++) {
        if (qualifiedLeads.length >= targetCount || Date.now() - startTime > 36000) break;

        const variation = combinedVariations[(pageNum - 1) % combinedVariations.length] || effectiveKeyword;

        // 1. Fire multi-provider search queries across channels with automated fallback
        const serperResults = await Promise.all(
          channels.map(async (channel) => {
            const qStr = channel.buildQuery(variation, currentCity, currentCountry, geoSpec.glCode);
            try {
              const searchResp = await executeMultiProviderSearch(qStr, {
                numResults: 10,
                countryCode: geoSpec.glCode,
                targetCountry: currentCountry,
              });

              if (searchResp.results.length === 0 && searchResp.error) {
                const isQuota = searchResp.errorCode === "PROVIDER_QUOTA_EXHAUSTED";
                sourceStats[channel.id].status = isQuota ? "RATE LIMITED" : "ERROR";
                sourceStats[channel.id].error_detail = searchResp.error;
                failedProviders.push(`${channel.name} (${searchResp.error})`);
                providerErrorDetails.push({
                  provider: `${channel.name} [${searchResp.providerUsed}]`,
                  status_code: isQuota ? 429 : 500,
                  reason: searchResp.error,
                  category: isQuota ? "QUOTA_EXHAUSTED" : "HTTP_ERROR",
                });
                return { channel, items: [] as SerperOrganicItem[] };
              }

              const organic: SerperOrganicItem[] = searchResp.results.map((r) => ({
                title: r.title,
                link: r.link,
                snippet: r.snippet,
                position: r.position,
              }));

              if (organic.length === 0 && pageNum === 1 && sourceStats[channel.id].leads_contributed === 0) {
                sourceStats[channel.id].status = "NO RESULTS";
              }
              return { channel, items: organic };
            } catch (err: any) {
              sourceStats[channel.id].status = "ERROR";
              sourceStats[channel.id].error_detail = err?.name === "AbortError" ? "Timeout" : "Fetch failure";
              return { channel, items: [] as SerperOrganicItem[] };
            }
          })
        );

        // 2. Collect, clean & deduplicate raw SERP candidates BEFORE network crawls
        const batchCandidates: CollectedCandidate[] = [];
        for (const { channel, items } of serperResults) {
          for (const item of items) {
            const link = (item.link || "").trim();
            const rawTitle = (item.title || "").trim();
            const snippet = (item.snippet || "").trim();
            if (!link || !rawTitle) continue;

            const normUrl = link.replace(/\/$/, "").toLowerCase();
            if (seenUrls.has(normUrl)) continue;
            seenUrls.add(normUrl);

            if (isNoiseOrListicleResult(link, rawTitle, effectiveUseCase)) {
              rejectedNoise++;
              continue;
            }

            const rawHost = cleanDomain(link);
            if (!rawHost) continue;
            const ownedDomain = extractOwnedCompanyDomain(link);
            if (ownedDomain) businessesWithWebsite++;

            if (ownedDomain && seenDomains.has(ownedDomain)) {
              excludedExistingDuplicates++;
              if (countryStats[currentCountry]) countryStats[currentCountry].duplicates++;
              continue;
            }

            const fullText = `${rawTitle} ${snippet}`;
            const { emails, phones } = extractContactsFromText(fullText, currentCountry);

            if (emails[0] && seenEmails.has(emails[0])) {
              excludedExistingDuplicates++;
              if (countryStats[currentCountry]) countryStats[currentCountry].duplicates++;
              continue;
            }

            const businessName = cleanBusinessName(rawTitle, link, emails[0]);
            if (!businessName || isGenericTitleText(businessName) || businessName.length < 2) {
              rejectedGenericTitle++;
              continue;
            }

            candidatesScanned++;
            if (countryStats[currentCountry]) countryStats[currentCountry].candidates++;

            batchCandidates.push({
              channelId: channel.id,
              platformLabel: channel.platformLabel,
              title: rawTitle,
              link,
              snippet,
              rawHost,
              ownedDomain,
              businessName,
              snippetEmails: emails,
              snippetPhones: phones,
              country: currentCountry,
              city: currentCity,
            });
          }
        }

        // 3. Process candidates concurrently in bounded chunks of 8
        const chunkSize = 8;
        for (let i = 0; i < batchCandidates.length; i += chunkSize) {
          if (qualifiedLeads.length >= targetCount || Date.now() - startTime > 36000) break;
          const chunk = batchCandidates.slice(i, i + chunkSize);

          const processed = await Promise.all(
            chunk.map(async (cand) => {
              let email = cand.snippetEmails[0] || "";
              let emailSourceUrl = email ? cand.link : "";
              let phone = cand.snippetPhones[0] || "";
              let phoneSourceUrl = phone ? cand.link : "";
              let targetDomain = cand.ownedDomain;
              let resolvedWebsite = cand.ownedDomain ? `https://${cand.ownedDomain}` : "";
              let research: DiscoveredContact | undefined;

              const isAtsOrLinkedIn =
                !targetDomain &&
                (cand.rawHost.includes("linkedin.com") ||
                  cand.rawHost.includes("greenhouse.io") ||
                  cand.rawHost.includes("lever.co") ||
                  cand.rawHost.includes("workable.com") ||
                  cand.rawHost.includes("ashbyhq.com"));

              // For ATS job portals or LinkedIn companies lacking public email/phone in snippet,
              // try resolving official company domain cleanly when within budget
              if (
                isAtsOrLinkedIn &&
                ((!email && contactRequirement !== "PHONE_ONLY") || (!phone && contactRequirement !== "EMAIL_ONLY")) &&
                Date.now() - startTime < 31000
              ) {
                const resolvedDom = await resolveOfficialCompanyDomain(cand.businessName, cand.country, activeSearchKey);
                if (resolvedDom && !seenDomains.has(resolvedDom)) {
                  targetDomain = resolvedDom;
                  resolvedWebsite = `https://${resolvedDom}`;
                }
              }

              // Direct website HTML research & contact extraction
              if (targetDomain && Date.now() - startTime < 34000) {
                const crawl = await crawlWebsiteForContacts(targetDomain, email, phone, {
                  countryName: cand.country,
                  extraPaths: geoSpec.extraContactPaths,
                  checkCareers: effectiveUseCase === "hiring_signals",
                });
                research = crawl;
                if (!email && crawl.email) {
                  email = crawl.email;
                  emailSourceUrl = crawl.emailSourceUrl || `https://${targetDomain}`;
                }
                if (!phone && crawl.phone) {
                  phone = crawl.phone;
                  phoneSourceUrl = crawl.phoneSourceUrl || `https://${targetDomain}`;
                }

                // Fallback indexed search on the owned domain if still missing needed contact
                const stillNeedsEmail = contactRequirement !== "PHONE_ONLY" && !email;
                const stillNeedsPhone = (contactRequirement === "PHONE_ONLY" || contactRequirement === "EMAIL_AND_PHONE") && !phone;
                if ((stillNeedsEmail || stillNeedsPhone) && Date.now() - startTime < 32000) {
                  const fb = await querySerperForDomainContact(targetDomain, activeSearchKey, cand.country);
                  if (!email && fb.email) {
                    email = fb.email;
                    emailSourceUrl = fb.emailSourceUrl || `https://${targetDomain}`;
                  }
                  if (!phone && fb.phone) {
                    phone = fb.phone;
                    phoneSourceUrl = fb.phoneSourceUrl || `https://${targetDomain}`;
                  }
                }
              }

              // Truthful DNS MX & phone verification for every extracted contact
              let emailStatus = "Not Found";
              if (email) {
                const ev = await verifyLeadEmailTruthfully(email, { resolveMx: true });
                email = ev.email || email;
                emailStatus = ev.displayLabel;
              }

              let phoneStatus = "Not Found";
              if (phone) {
                const pv = evaluatePhoneQualityTruthfully(phone, cand.country, phoneSourceUrl || cand.link);
                phone = pv.normalized || phone;
                phoneStatus = pv.displayLabel;
              }

              return {
                cand,
                email,
                emailSourceUrl,
                emailStatus,
                phone,
                phoneSourceUrl,
                phoneStatus,
                targetDomain,
                resolvedWebsite,
                research,
              };
            })
          );

          for (const resItem of processed) {
            if (qualifiedLeads.length >= targetCount) break;
            const { cand, email, emailSourceUrl, emailStatus, phone, phoneSourceUrl, phoneStatus, targetDomain, resolvedWebsite, research } = resItem;

            const contactEval = evaluateContactRequirement({ email, phone }, contactRequirement, cand.country);
            if (contactEval.emailValid) totalEmailsFound++;
            if (contactEval.phoneValid) totalPhonesFound++;
            if (contactEval.emailValid && contactEval.phoneValid) bothEmailAndPhoneCount++;
            else if (contactEval.emailValid) emailOnlyCount++;
            else if (contactEval.phoneValid) phoneOnlyCount++;
            else noContactCount++;

            if (!contactEval.eligible) {
              missingContactCount++;
              if (!contactEval.emailValid && !contactEval.phoneValid) missingBothRejected++;
              else if (!contactEval.emailValid) missingEmailOnlyRejected++;
              else missingPhoneOnlyRejected++;

              if (
                contactRequirement === "EMAIL_AND_PHONE" &&
                (contactEval.emailValid || contactEval.phoneValid) &&
                partialContactLeads.length < 25
              ) {
                const pktP = getPktDateTime();
                partialContactLeads.push({
                  id: Date.now() + qualifiedLeads.length + partialContactLeads.length + 1000,
                  business_name: cand.businessName,
                  website: resolvedWebsite || (cand.link.startsWith("http") ? cand.link : ""),
                  domain: targetDomain,
                  email: contactEval.normalizedEmail || "",
                  email_source_url: contactEval.emailValid ? emailSourceUrl || cand.link : "",
                  email_status: contactEval.emailValid ? emailStatus : "Not Found",
                  phone: contactEval.normalizedPhone || "",
                  phone_source_url: contactEval.phoneValid ? phoneSourceUrl || cand.link : "",
                  phone_status: contactEval.phoneValid ? phoneStatus : "Not Found",
                  country: cand.country || "Global",
                  city: cand.city || "",
                  address: cand.city ? `${cand.city}, ${cand.country}` : cand.country,
                  industry: rawIndustry && rawIndustry !== "Any" ? rawIndustry : aiStrategy.industry || effectiveKeyword,
                  source_platform: cand.platformLabel,
                  original_source_url: cand.link,
                  search_keyword: effectiveKeyword,
                  search_date: pktP.date,
                  search_time: pktP.time,
                  saved_date: pktP.date,
                  saved_time: pktP.time,
                  extraction_date: pktP.date,
                  extraction_time: pktP.time,
                  created_at: new Date().toISOString(),
                  contact_requirement: contactRequirement,
                  partial_reason: contactEval.emailValid ? "Missing verified phone" : "Missing verified email",
                });
              }

              if (countryStats[cand.country]) countryStats[cand.country].missing_contact++;
              continue;
            }

            const cleanEmail = contactEval.normalizedEmail || email;
            const cleanPhone = contactEval.normalizedPhone || phone;

            if (cleanEmail && seenEmails.has(cleanEmail)) {
              excludedExistingDuplicates++;
              if (countryStats[cand.country]) countryStats[cand.country].duplicates++;
              continue;
            }
            if (targetDomain && seenDomains.has(targetDomain)) {
              excludedExistingDuplicates++;
              if (countryStats[cand.country]) countryStats[cand.country].duplicates++;
              continue;
            }
            if (cleanPhone && seenPhones.has(cleanPhone)) {
              excludedExistingDuplicates++;
              if (countryStats[cand.country]) countryStats[cand.country].duplicates++;
              continue;
            }

            const canonicalWebsite = resolvedWebsite || (cand.link.startsWith("http") ? cand.link : "");
            const quality = calculateLeadQualityScore({
              business_name: cand.businessName,
              email: cleanEmail,
              phone: cleanPhone,
              website: canonicalWebsite,
              country: cand.country,
              city: cand.city,
              snippet: research?.metaDescription || cand.snippet,
            });
            const relevance = computeLeadRelevanceScore({
              businessName: cand.businessName,
              title: cand.title,
              snippet: cand.snippet,
              url: cand.link,
              ownedDomain: targetDomain,
              keyword: effectiveKeyword,
              useCase: effectiveUseCase,
              geo: geoSpec,
              research,
            });

            const observedSignals: string[] = [];
            if (research?.techStack?.length) observedSignals.push(`Tech: ${research.techStack.join(", ")}`);
            if (research?.hiringDetected || effectiveUseCase === "hiring_signals") {
              if (research?.careersUrl || cand.link.includes("greenhouse.io") || cand.link.includes("lever.co") || cand.link.includes("workable.com") || /\bhiring|careers|jobs\b/i.test(`${cand.title} ${cand.snippet}`)) {
                observedSignals.push("Active Hiring / Careers Signal");
              }
            }
            if (research?.websiteWeaknesses?.length && effectiveUseCase === "agency_web_audit") {
              observedSignals.push(`Site Audit: ${research.websiteWeaknesses.slice(0, 2).join(", ")}`);
            }
            if (emailStatus.includes("Domain Valid")) {
              observedSignals.push("MX Domain Valid");
            }

            const socials = research?.socials || {};
            if (!socials.linkedin && cand.link.includes("linkedin.com/")) socials.linkedin = cand.link;
            if (!socials.facebook && cand.link.includes("facebook.com/")) socials.facebook = cand.link;
            if (!socials.instagram && cand.link.includes("instagram.com/")) socials.instagram = cand.link;

            const pkt = getPktDateTime();
            const qualifiedItem: QualifiedLeadItem = {
              id: Date.now() + qualifiedLeads.length + 1,
              business_name: cand.businessName,
              website: canonicalWebsite,
              domain: targetDomain,
              email: cleanEmail,
              email_source_url: emailSourceUrl || canonicalWebsite || cand.link,
              email_status: emailStatus,
              phone: cleanPhone || "",
              phone_source_url: cleanPhone ? phoneSourceUrl || cand.link : "",
              phone_status: phoneStatus,
              country: cand.country || "Global",
              city: cand.city || "",
              address: cand.city ? `${cand.city}, ${cand.country}` : cand.country,
              industry: rawIndustry && rawIndustry !== "Any" ? rawIndustry : aiStrategy.industry || effectiveKeyword,
              category: B2B_USE_CASE_PROFILES[effectiveUseCase].label,
              source_platform: cand.platformLabel,
              original_source_url: cand.link,
              search_keyword: effectiveKeyword,
              search_date: pkt.date,
              search_time: pkt.time,
              saved_date: pkt.date,
              saved_time: pkt.time,
              extraction_date: pkt.date,
              extraction_time: pkt.time,
              created_at: new Date().toISOString(),
              last_verified_at: new Date().toISOString(),
              collection_timestamp: new Date().toISOString(),
              quality_score: quality.score,
              quality_category: quality.category,
              quality_reasons: quality.reasons,
              relevance_score: relevance.score,
              relevance_reasons: relevance.reasons,
              snippet: research?.metaDescription || cand.snippet || undefined,
              positive_signals: observedSignals.join(" | ") || undefined,
              buying_intent_category: B2B_USE_CASE_PROFILES[effectiveUseCase].label,
              enrichment_data: {
                ...(research?.techStack?.length ? { tech_stack: research.techStack } : {}),
                ...(research?.careersUrl ? { careers_url: research.careersUrl } : {}),
                ...(research?.hiringDetected ? { hiring_detected: true } : {}),
                ...(research?.websiteWeaknesses?.length ? { website_weaknesses: research.websiteWeaknesses } : {}),
                ...(research?.metaTitle ? { meta_title: research.metaTitle } : {}),
              },
              linkedin: socials.linkedin,
              facebook: socials.facebook,
              instagram: socials.instagram,
              twitter: socials.twitter,
              youtube: socials.youtube,
              tiktok: socials.tiktok,
              contact_requirement: contactRequirement,
            };

            const wasAdded = mergeLeadIntoList(
              qualifiedLeads,
              qualifiedItem,
              seenDomains,
              seenNames,
              seenEmails,
              seenPhones
            );
            if (wasAdded) {
              sourceStats[cand.channelId].leads_contributed += 1;
              if (!sourceStats[cand.channelId].sample_url) {
                sourceStats[cand.channelId].sample_url = cand.link;
              }
              if (countryStats[cand.country]) countryStats[cand.country].eligible++;
            } else {
              excludedExistingDuplicates++;
            }
          }
        }
      }
    }

    // Optional zero-key GLEIF Global Registry corroboration for corporate verticals (bounded <= 2s)
    if (
      qualifiedLeads.length > 0 &&
      Date.now() - startTime < 42000 &&
      ["wholesale_manufacturing", "finance_accounting", "software_it", "commercial_real_estate"].includes(effectiveUseCase)
    ) {
      registerChannelStat("gleif_registry", "GLEIF Global Legal Entity Registry");
      const gleifTargets = qualifiedLeads.slice(0, 6);
      const gleifResults = await Promise.all(
        gleifTargets.map((l) => lookupGleifEntity(l.business_name, l.country, 1800))
      );
      let gleifMatched = 0;
      gleifResults.forEach((match, idx) => {
        if (!match) return;
        gleifMatched++;
        const lead = gleifTargets[idx];
        lead.enrichment_data = { ...(lead.enrichment_data || {}), gleif: match };
        const sig = `LEI Registry Verified (${match.lei})`;
        lead.positive_signals = lead.positive_signals ? `${lead.positive_signals} | ${sig}` : sig;
        if (!lead.city && match.city) lead.city = match.city;
      });
      sourceStats["gleif_registry"].status = gleifMatched > 0 ? "WORKING" : "NO RESULTS";
      sourceStats["gleif_registry"].leads_contributed = gleifMatched;
    }

    // Sort highest relevance + quality leads to the top
    qualifiedLeads.sort((a, b) => {
      const scoreA = (a.relevance_score || 50) * 0.55 + (a.quality_score || 50) * 0.45;
      const scoreB = (b.relevance_score || 50) * 0.55 + (b.quality_score || 50) * 0.45;
      return scoreB - scoreA;
    });

    const pkt = getPktDateTime();
    const searchRecordId = `SR-${Date.now()}`;
    const configuredSources = Object.values(sourceStats).map((s) => s.source_name);

    // Save ONLY when actual leads found (partial or full) — zero quota impact on failed searches
    if (qualifiedLeads.length > 0) {
      saveServerlessSearchRecordAndLeads(
        workspaceId,
        {
          keyword: effectiveKeyword,
          country: effectiveCountry,
          city: effectiveCity,
          sources: configuredSources,
          requested_quantity: targetCount,
          search_record_id: searchRecordId,
        },
        qualifiedLeads
      );

      if (isNeonConfigured()) {
        try {
          const savedRec: any = await saveNeonSearchRecordAndLeads(
            workspaceId,
            {
              keyword: effectiveKeyword,
              country: effectiveCountry,
              city: effectiveCity,
              sources: configuredSources,
              requested_quantity: targetCount,
              search_record_id: searchRecordId,
            },
            qualifiedLeads
          );
          if (savedRec && typeof savedRec.inserted_count === "number") {
            dbInsertionsSuccessful = savedRec.inserted_count;
          } else if (savedRec) {
            dbInsertionsSuccessful = qualifiedLeads.length;
          }
          try {
            const { requireV3Feature, consumeV3Quota } = await import("@/lib/v3-entitlements");
            const g = await requireV3Feature(req, "find_leads", { routePath: "/api/leads/search" });
            if (g.access) await consumeV3Quota(g.access, "monthly_leads", qualifiedLeads.length).catch(() => {});
          } catch {}
          if (authCheck.trialStatus?.isActive && authCheck.trialStatus.entitlementId && authCheck.trialStatus.windowNumber) {
            const sqlT = getNeonSql();
            await consumeFree48hFeatureQuota(
              authCheck.trialStatus.entitlementId,
              authCheck.trialStatus.windowNumber,
              "find_leads",
              qualifiedLeads.length
            );
            if (sqlT) {
              await sqlT.query(
                `INSERT INTO free_48h_usage_logs (entitlement_id, user_id, workspace_id, window_number, source_feature, leads_generated, keyword, provider_used)
                 VALUES ($1,$2,$3,$4,'find_leads',$5,$6,'find_leads_search')`,
                [
                  authCheck.trialStatus.entitlementId,
                  Number(authCheck.userRecord?.id || currentUser.id) || 0,
                  workspaceId,
                  authCheck.trialStatus.windowNumber,
                  qualifiedLeads.length,
                  effectiveKeyword,
                ]
              ).catch(() => {});
            }
          }
        } catch (dbErr) {
          console.error("Neon PostgreSQL search auto-save error:", dbErr);
        }
      }
    }

    if (currentJobId) {
      await completeActiveSearchJob(currentJobId, "COMPLETED", qualifiedLeads.length, searchRecordId);
    }

    const searchUserId = Number(authCheck.userRecord?.id || currentUser.id) || 0;
    if (searchUserId > 0) {
      await logAccountAudit({
        adminId: searchUserId,
        adminEmail: authCheck.userRecord?.email || authCheck.userRecord?.username || "client",
        clientId: searchUserId,
        clientEmail: authCheck.userRecord?.email || authCheck.userRecord?.username || "",
        workspaceId,
        action: "FIND_LEADS_SEARCH",
        details: {
          keyword: effectiveKeyword,
          use_case: effectiveUseCase,
          country: effectiveCountry || "Global",
          city: effectiveCity || "All Cities",
          requested: targetCount,
          qualified_count: qualifiedLeads.length,
          search_record_id: searchRecordId,
        },
      }).catch(() => {});
    }

    const durationMs = Date.now() - startTime;
    const leadsWithEmail = qualifiedLeads.filter((l) => Boolean(l.email)).length;
    const mxVerifiedEmails = qualifiedLeads.filter((l) => String(l.email_status || "").includes("Domain Valid")).length;
    const leadsWithPhone = qualifiedLeads.filter((l) => Boolean(l.phone)).length;

    const allProvidersFailed =
      candidatesScanned === 0 &&
      qualifiedLeads.length === 0 &&
      providerErrorDetails.length > 0;
    const hasQuotaFailure = providerErrorDetails.some((e) => e.category === "QUOTA_EXHAUSTED");

    const diagnostics = {
      candidates_discovered: candidatesScanned,
      candidates_rejected: rejectedNoise + rejectedGenericTitle + missingContactCount + excludedExistingDuplicates,
      rejection_breakdown: {
        noise_or_listicle: rejectedNoise,
        generic_title: rejectedGenericTitle,
        missing_email: missingEmailOnlyRejected,
        missing_phone: missingPhoneOnlyRejected,
        missing_both: missingBothRejected,
        duplicate_workspace_or_batch: excludedExistingDuplicates,
      },
      businesses_with_website: businessesWithWebsite,
      emails_found: totalEmailsFound,
      phones_found: totalPhonesFound,
      both_email_and_phone: bothEmailAndPhoneCount,
      email_only: emailOnlyCount,
      phone_only: phoneOnlyCount,
      no_contact: noContactCount,
      duplicates: excludedExistingDuplicates,
      new_records_accepted: qualifiedLeads.length,
      db_insertions_successful: dbInsertionsSuccessful,
      provider_errors: providerErrorDetails,
    };

    const isOwnerCaller = Boolean(isAuthorizedOwner(authCheck.userRecord) || isAuthorizedOwner(currentUser));
    const safeProviderErrors = isOwnerCaller
      ? providerErrorDetails
      : providerErrorDetails.map((e) => ({ ...e, provider: "Discovery Channel" }));
    const safeFailedProviders = isOwnerCaller
      ? Array.from(new Set(failedProviders))
      : failedProviders.length > 0 ? ["Discovery Channel unavailable"] : [];
    diagnostics.provider_errors = safeProviderErrors;

    if (allProvidersFailed) {
      const rawTopReason = providerErrorDetails[0]?.reason || "Search provider returned errors";
      const safeTopReason = isOwnerCaller
        ? rawTopReason
        : hasQuotaFailure
        ? "Search capacity temporarily reached"
        : "Public search channel temporarily unavailable";
      return NextResponse.json(
        {
          status: "error",
          code: hasQuotaFailure ? "PROVIDER_QUOTA_EXHAUSTED" : "PROVIDER_ERROR",
          search_record_id: searchRecordId,
          keyword: effectiveKeyword,
          country: effectiveCountry || "Global",
          city: effectiveCity || "All Cities",
          contact_requirement: contactRequirement,
          qualified_count: 0,
          candidates_scanned: 0,
          duplicates_skipped: 0,
          missing_contact_skipped: 0,
          failed_providers: safeFailedProviders,
          sources_breakdown: Object.values(sourceStats),
          diagnostics,
          leads: [],
          partial_contact_leads: [],
          duration_ms: durationMs,
          message: hasQuotaFailure
            ? isOwnerCaller
              ? `Search provider quota exhausted (${rawTopReason}). Please recharge or update the search API key in Owner API Configuration.`
              : "Search discovery capacity is temporarily limited. Please try again shortly."
            : `Search could not complete right now (${safeTopReason}).`,
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      status: "success",
      search_record_id: searchRecordId,
      search_date: pkt.date,
      search_time: pkt.time,
      completion_time: pkt.completionTime,
      keyword: effectiveKeyword,
      use_case: effectiveUseCase,
      use_case_label: B2B_USE_CASE_PROFILES[effectiveUseCase].label,
      country: effectiveCountry || "Global",
      city: effectiveCity || "All Cities",
      selected_countries: countriesList,
      contact_requirement: contactRequirement,
      country_stats: countryStats,
      target_count: targetCount,
      qualified_count: qualifiedLeads.length,
      unique_businesses_count: qualifiedLeads.length,
      emails_found_count: leadsWithEmail,
      mx_verified_emails_count: mxVerifiedEmails,
      leads_with_phone_count: leadsWithPhone,
      both_email_and_phone_count: bothEmailAndPhoneCount,
      email_only_count: emailOnlyCount,
      phone_only_count: phoneOnlyCount,
      no_contact_count: noContactCount,
      candidates_scanned: candidatesScanned,
      duplicates_skipped: excludedExistingDuplicates,
      missing_contact_skipped: missingContactCount,
      failed_providers: safeFailedProviders,
      duration_ms: durationMs,
      leads: qualifiedLeads,
      partial_contact_leads: partialContactLeads,
      diagnostics,
      sources_breakdown: Object.values(sourceStats),
      capabilities: getFreeSourceCapabilities(),
      ai_strategy: {
        raw_query: aiStrategy.raw_query,
        interpreted_keyword: aiStrategy.interpreted_keyword,
        use_case: effectiveUseCase,
        use_case_label: B2B_USE_CASE_PROFILES[effectiveUseCase].label,
        target_business_type: aiStrategy.target_business_type,
        industry: aiStrategy.industry,
        target_audience: aiStrategy.target_audience,
        reasoning: aiStrategy.reasoning,
        used_business_profile: aiStrategy.used_business_profile,
        excluded_previous_duplicates: excludedExistingDuplicates,
      },
      message:
        qualifiedLeads.length >= targetCount
          ? `Discovered and saved ${qualifiedLeads.length} unique leads (${mxVerifiedEmails} MX-domain verified emails, ${leadsWithPhone} phones) in ${(durationMs / 1000).toFixed(1)}s.`
          : qualifiedLeads.length > 0
          ? `Discovered and saved ${qualifiedLeads.length} unique qualified leads (${leadsWithEmail} emails, ${mxVerifiedEmails} MX-verified, ${leadsWithPhone} phones) out of ${targetCount} requested. (${excludedExistingDuplicates} workspace duplicates excluded; ${missingContactCount} skipped due to contact filter).`
          : (() => {
              const parts: string[] = [];
              if (candidatesScanned === 0) {
                if (failedProviders.length > 0) {
                  parts.push(`All providers failed to return results (${failedProviders.slice(0,2).join(", ")})`);
                } else {
                  parts.push(`No business candidates were discovered for "${keyword}" in the selected market`);
                }
              } else {
                parts.push(`${candidatesScanned} businesses were discovered`);
                if (missingContactCount > 0) {
                  parts.push(`${missingContactCount} lacked required ${contactRequirement.replace(/_/g," ")} contact info`);
                }
                if (excludedExistingDuplicates > 0) {
                  parts.push(`${excludedExistingDuplicates} already exist in your workspace`);
                }
              }
              const suggestions = contactRequirement === "EMAIL_AND_PHONE"
                ? " Try switching to Email Only or Email OR Phone to get more results, or broaden your keyword."
                : " Try broadening your keyword or adding more countries.";
              return `0 qualified leads saved. ${parts.join("; ")}.${suggestions}`;
            })(),
    });
  } catch (err: any) {
    if (currentJobId) {
      await completeActiveSearchJob(currentJobId, "FAILED", 0, undefined, err?.message);
    }
    return NextResponse.json(
      {
        status: "error",
        message: err?.message || "Search extraction failed.",
        qualified_count: 0,
        leads: [],
      },
      { status: 500 }
    );
  }
}
