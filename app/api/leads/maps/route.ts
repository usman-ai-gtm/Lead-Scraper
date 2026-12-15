import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import {
  isNeonConfigured,
  getNeonSql,
  saveNeonSearchRecordAndLeads,
  getNeonWorkspaceLeadSignatures,
  getWorkspaceLeadQuotaState,
  acquireActiveSearchJob,
  completeActiveSearchJob,
} from "@/lib/neon-db";
import { consumeFree48hFeatureQuota } from "@/lib/free-48h";
import {
  resolveSerperKeyAsync,
  parseContactRequirement,
  parseMapsCountriesAndCities,
  buildInitialMapsQueue,
  processMapsBatchStep,
  buildShortfallMessage,
  MapsCountryStat,
  MapsLeadItem,
} from "@/lib/maps-extractor";
import { consumeRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  let currentJobId: string | undefined;
  try {
    const user = getCurrentUserFromRequest(req);
    const subCheck = await verifyClientActiveSubscription(user, "google_maps");

    if (!subCheck.allowed) {
      return NextResponse.json(
        {
          status: "error",
          code: "UPGRADE_REQUIRED",
          message: subCheck.message || "Google Maps Lead Generator access is restricted for this plan.",
          upgrade_url:
            "https://wa.me/923174383702?text=Hi%20Usman%2C%20I%20want%20to%20upgrade%20to%20the%20%24100%20Annual%20Plan%20for%20Google%20Maps%20Lead%20Generator",
        },
        { status: subCheck.statusCode || 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const keyword = String(body.keyword || "").trim();
    if (!keyword) {
      return NextResponse.json(
        { status: "error", message: "Keyword is required for Google Maps lead generation." },
        { status: 400 }
      );
    }

    const geo = parseMapsCountriesAndCities(body);
    if (geo.error) {
      return NextResponse.json({ status: "error", message: geo.error }, { status: 400 });
    }

    if (geo.countries.length > 1 && subCheck.entitlements && !subCheck.entitlements.features.multi_country_maps) {
      return NextResponse.json(
        {
          status: "error",
          code: "ENTITLEMENT_RESTRICTED",
          message: `Multi-country Google Maps search is not enabled on your ${subCheck.entitlements.planLabel}.`,
        },
        { status: 403 }
      );
    }

    let requestedQuantity = Math.min(Math.max(Number(body.requested_quantity) || 50, 1), 2000);
    const contactRequirement = parseContactRequirement(body.contact_requirement || body.contact_filter);
    const workspaceId = Number(subCheck.userRecord?.workspace_id || user.workspace_id) || 1;
    const userId = Number(subCheck.userRecord?.id || user.id) || 1;

    if (subCheck.trialStatus?.isActive) {
      const remMaps = subCheck.trialStatus.remainingMapsInCurrentDay;
      if (remMaps <= 0) {
        const dayNum = subCheck.trialStatus.windowNumber || 1;
        return NextResponse.json(
          {
            status: "error",
            code: "TRIAL_DAILY_QUOTA_EXCEEDED",
            message: `48-Hour Trial Day ${dayNum} Google Maps Leads limit reached (${dayNum === 1 ? "5/5" : "10/10"} used). Find Leads allowance is tracked separately; ${dayNum === 1 ? "Day 2 opens 10 Maps leads after 24 hours." : "upgrade to unlock unlimited access."}`,
            trial_48h: subCheck.trialStatus,
          },
          { status: 403 }
        );
      }
      requestedQuantity = Math.min(requestedQuantity, remMaps);
    } else if (isNeonConfigured()) {
      const quota = await getWorkspaceLeadQuotaState(workspaceId, subCheck.userRecord);
      if (quota.remainingLeadsQuota !== null) {
        if (quota.remainingLeadsQuota <= 0) {
          return NextResponse.json(
            {
              status: "error",
              code: "LEAD_QUOTA_EXCEEDED",
              message: `Plan lead allowance exhausted (${quota.leadsUsedInPeriod}/${quota.maxLeadsQuota} leads generated in this subscription period). Upgrade or renew to continue.`,
            },
            { status: 403 }
          );
        }
        requestedQuantity = Math.min(requestedQuantity, quota.remainingLeadsQuota);
      }
    }

    const rl = await consumeRateLimit({
      bucket: "maps_search",
      identifier: String(workspaceId),
      limit: 12,
      windowSeconds: 60,
    });
    if (!rl.allowed) {
      return rateLimitExceededResponse(
        rl.retryAfterSeconds,
        `Google Maps search rate limit reached. Please wait ${rl.retryAfterSeconds}s before launching another extraction.`
      );
    }

    const serperKey = await resolveSerperKeyAsync();
    if (!serperKey) {
      return NextResponse.json(
        {
          status: "error",
          code: "PROVIDER_NOT_CONFIGURED",
          message: "Google Maps discovery service is temporarily unavailable.",
        },
        { status: 503 }
      );
    }

    const countrySummary = geo.countries.length > 5 ? `${geo.countries.length} Countries` : geo.countries.join(", ");
    const citySummary = geo.specificCitiesEnabled
      ? geo.cities.map((c) => c.city).slice(0, 5).join(", ")
      : "";

    const jobLock = await acquireActiveSearchJob(
      workspaceId,
      userId,
      "MAPS_SEARCH",
      keyword,
      countrySummary,
      citySummary,
      requestedQuantity
    );

    if (!jobLock.allowed) {
      return NextResponse.json(
        {
          status: "error",
          code: "SEARCH_ALREADY_RUNNING",
          message: jobLock.message || "A lead generation search is already in progress for your workspace.",
          active_job_id: jobLock.jobId,
        },
        { status: 409 }
      );
    }
    currentJobId = jobLock.jobId;

    const wsSignatures = isNeonConfigured()
      ? await getNeonWorkspaceLeadSignatures(workspaceId)
      : { domains: new Set<string>(), emails: new Set<string>(), phones: new Set<string>(), placeIds: new Set<string>() };

    const seenPlaceIds = new Set<string>(wsSignatures.placeIds);
    const seenDomains = new Set<string>(wsSignatures.domains);
    const seenEmails = new Set<string>(wsSignatures.emails);
    const seenPhones = new Set<string>(wsSignatures.phones);

    let queue = buildInitialMapsQueue(geo.countries, geo.specificCitiesEnabled, geo.cities);
    let cursor = 0;
    const countryStats: Record<string, MapsCountryStat> = {};
    const qualifiedLeads: MapsLeadItem[] = [];
    let totalRawDiscovered = 0;
    let duplicatesSkipped = 0;
    let missingContactSkipped = 0;
    let errorsCount = 0;
    const providerErrors: string[] = [];

    const overallStart = Date.now();
    // Bounded synchronous budget (max 42s inside 60s function timeout)
    while (cursor < queue.length && qualifiedLeads.length < requestedQuantity && Date.now() - overallStart < 42000) {
      const step = await processMapsBatchStep({
        serperKey,
        keyword,
        contactRequirement,
        requestedQuantity,
        queue,
        cursor,
        countryStats,
        seenPlaceIds,
        seenDomains,
        seenEmails,
        seenPhones,
        existingEligibleCount: qualifiedLeads.length,
        maxTasksPerStep: 3,
        timeBudgetMs: 8000,
      });

      queue = step.queue;
      cursor = step.nextCursor;
      qualifiedLeads.push(...step.newLeads);
      totalRawDiscovered += step.candidatesDelta;
      duplicatesSkipped += step.duplicatesDelta;
      missingContactSkipped += step.missingContactDelta;
      errorsCount += step.errorsDelta;
      providerErrors.push(...step.providerErrors);
    }

    const searchRecordId = `SR-MAPS-${Date.now()}`;
    if (isNeonConfigured() && qualifiedLeads.length > 0) {
      try {
        await saveNeonSearchRecordAndLeads(
          workspaceId,
          {
            keyword,
            country: countrySummary,
            city: citySummary,
            sources: ["Google Maps Listings"],
            requested_quantity: requestedQuantity,
            search_record_id: searchRecordId,
          },
          qualifiedLeads
        );
        try {
          const { requireV3Feature, consumeV3Quota } = await import("@/lib/v3-entitlements");
          const g = await requireV3Feature(req, "google_maps", { routePath: "/api/leads/maps" });
          if (g.access) await consumeV3Quota(g.access, "monthly_leads", qualifiedLeads.length).catch(() => {});
        } catch {}
        if (subCheck.trialStatus?.isActive && subCheck.trialStatus.entitlementId && subCheck.trialStatus.windowNumber) {
          await consumeFree48hFeatureQuota(
            subCheck.trialStatus.entitlementId,
            subCheck.trialStatus.windowNumber,
            "google_maps",
            qualifiedLeads.length
          );
          const sqlT = getNeonSql();
          if (sqlT) {
            await sqlT.query(
              `INSERT INTO free_48h_usage_logs (entitlement_id, user_id, workspace_id, window_number, source_feature, leads_generated, keyword, provider_used)
               VALUES ($1,$2,$3,$4,'google_maps',$5,$6,'google_maps_search')`,
              [subCheck.trialStatus.entitlementId, userId, workspaceId, subCheck.trialStatus.windowNumber, qualifiedLeads.length, keyword]
            ).catch(() => {});
          }
        }
      } catch (dbErr) {
        console.error("[Google Maps Lead DB Persistence] Error:", dbErr);
      }
    }

    const shortfall = buildShortfallMessage({
      keyword,
      requestedQuantity,
      eligibleCount: qualifiedLeads.length,
      candidatesProcessed: totalRawDiscovered,
      duplicatesSkipped,
      missingContactSkipped,
      errorsCount,
      contactRequirement,
    });

    if (currentJobId) {
      await completeActiveSearchJob(
        currentJobId,
        "COMPLETED",
        qualifiedLeads.length,
        searchRecordId,
        providerErrors[0]
      );
    }

    return NextResponse.json({
      status: "success",
      leads: qualifiedLeads,
      total_scraped: totalRawDiscovered,
      total_qualified: qualifiedLeads.length,
      requested_quantity: requestedQuantity,
      contact_requirement: contactRequirement,
      countries: geo.countries,
      specific_cities_enabled: geo.specificCitiesEnabled,
      cities: geo.cities,
      country_stats: countryStats,
      duplicates_skipped: duplicatesSkipped,
      missing_contact_skipped: missingContactSkipped,
      errors_count: errorsCount,
      provider_errors: Array.from(new Set(providerErrors)).slice(0, 10),
      shortfall_reason: shortfall,
      source: "Google Maps Listings & Public Business Websites",
      message:
        shortfall ||
        `Discovered and saved ${qualifiedLeads.length} unique qualified leads for "${keyword}".`,
    });
  } catch (err: any) {
    console.error("[Google Maps Lead Generator] Top-level error:", err);
    if (currentJobId) {
      await completeActiveSearchJob(currentJobId, "FAILED", 0, undefined, err?.message).catch(() => {});
    }
    return NextResponse.json(
      { status: "error", message: err?.message || "Failed to generate Google Maps leads." },
      { status: 500 }
    );
  }
}
