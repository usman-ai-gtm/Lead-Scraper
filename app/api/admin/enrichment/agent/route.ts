import { NextResponse } from "next/server";
import {
  getEnrichmentSql,
  verifyStrictEnrichmentOwner,
  recomputeEnrichmentBatchStats,
} from "@/lib/enrichment-auth";
import {
  computeEmailUniquenessMetadata,
  generatePersonalizedColdEmail,
} from "@/lib/enrichment-intelligence";
import { DbQuotaExceededError, isQuotaExceededError } from "@/lib/db-usage-governor";

export const dynamic = "force-dynamic";

function handleEnrichmentAgentDbError(err: unknown) {
  if (err instanceof DbQuotaExceededError || isQuotaExceededError(err)) {
    const retryAfter = err instanceof DbQuotaExceededError ? err.retryAfterSeconds : 120;
    return NextResponse.json(
      {
        detail: "Database quota exceeded. Enrichment worker paused safely until quota resets or plan upgrades.",
        code: "DB_QUOTA_EXCEEDED",
        retry_after_seconds: retryAfter,
      },
      { status: 503, headers: { "Retry-After": String(retryAfter), "Cache-Control": "no-store" } }
    );
  }
  console.error("[Enrichment Agent API] Error:", err);
  return NextResponse.json({ detail: "Temporary server error." }, { status: 500 });
}

/**
 * Local Enrichment Worker Polling & Checkpoint Endpoint
 * Authenticated ONLY via Master Owner's revocable enrichment worker JWT.
 */
export async function GET(req: Request) {
  try {
    return await handleGet(req);
  } catch (err) {
    return handleEnrichmentAgentDbError(err);
  }
}

async function handleGet(req: Request) {
  const auth = await verifyStrictEnrichmentOwner(req, { isAgentRequest: true });
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getEnrichmentSql()!;
  const url = new URL(req.url);
  const workerStatus = String(url.searchParams.get("worker_status") || "CONNECTED").slice(0, 40);
  const browserReady = url.searchParams.get("browser_ready") === "true";
  const activeWorkers = Math.max(0, Number(url.searchParams.get("active_workers") || 0));
  const batchIdParam = url.searchParams.get("batch_id");

  // Always record persistent worker heartbeat even before START is clicked
  await sql.query(
    `INSERT INTO enrichment_agent_status (owner_user_id, token_version, worker_status, browser_ready, active_workers, last_heartbeat_at, updated_at)
     VALUES ($1, 1, $2, $3, $4, NOW(), NOW())
     ON CONFLICT (owner_user_id) DO UPDATE SET
       worker_status = EXCLUDED.worker_status,
       browser_ready = EXCLUDED.browser_ready,
       active_workers = EXCLUDED.active_workers,
       last_heartbeat_at = NOW(),
       updated_at = NOW()`,
    [auth.ownerUser.id, workerStatus, browserReady, activeWorkers]
  );

  const batches = batchIdParam
    ? await sql.query(
        "SELECT * FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
        [batchIdParam, auth.ownerUser.id]
      )
    : await sql.query(
        "SELECT * FROM enrichment_batches WHERE owner_user_id = $1 AND status = 'RUNNING' ORDER BY updated_at DESC LIMIT 1",
        [auth.ownerUser.id]
      );

  if (!batches || batches.length === 0 || batches[0].status !== "RUNNING") {
    return NextResponse.json({
      connected: true,
      active: false,
      batch: batches?.[0] || null,
    });
  }

  const batch = batches[0];
  await sql.query(
    "UPDATE enrichment_agent_status SET active_batch_id = $2, updated_at = NOW() WHERE owner_user_id = $1",
    [auth.ownerUser.id, batch.id]
  );

  return NextResponse.json({
    connected: true,
    active: true,
    batch,
  });
}

export async function POST(req: Request) {
  try {
    return await handlePost(req);
  } catch (err) {
    return handleEnrichmentAgentDbError(err);
  }
}

async function handlePost(req: Request) {
  const auth = await verifyStrictEnrichmentOwner(req, { isAgentRequest: true });
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const sql = getEnrichmentSql()!;
  const ownerId = auth.ownerUser.id;
  const action = String(body.action || "heartbeat");
  const workerId = String(body.worker_id || "local-win-worker").slice(0, 80);

  if (action === "heartbeat") {
    const wStatus = String(body.worker_status || "CONNECTED").slice(0, 40);
    const errMsg = body.error ? String(body.error).slice(0, 500) : null;
    await sql.query(
      `INSERT INTO enrichment_agent_status (owner_user_id, token_version, worker_status, active_batch_id, browser_ready, active_workers, last_heartbeat_at, last_error, updated_at)
       VALUES ($1, 1, $2, $3, $4, $5, NOW(), $6, NOW())
       ON CONFLICT (owner_user_id) DO UPDATE SET
         worker_status = EXCLUDED.worker_status,
         active_batch_id = COALESCE(EXCLUDED.active_batch_id, enrichment_agent_status.active_batch_id),
         browser_ready = EXCLUDED.browser_ready,
         active_workers = EXCLUDED.active_workers,
         last_heartbeat_at = NOW(),
         last_error = EXCLUDED.last_error,
         updated_at = NOW()`,
      [
        ownerId,
        wStatus,
        body.batch_id ? String(body.batch_id) : null,
        body.browser_ready !== false,
        Math.max(0, Number(body.active_workers || 0)),
        errMsg,
      ]
    );

    if (wStatus === "CAPTCHA_PAUSED" && body.batch_id) {
      await sql.query(
        `UPDATE enrichment_batches
         SET status = 'PAUSED', paused_at = NOW(), last_error = $2, updated_at = NOW()
         WHERE id = $1 AND owner_user_id = $3 AND status = 'RUNNING'`,
        [String(body.batch_id), errMsg || "Human verification detected in Chrome", ownerId]
      );
    }

    let batchStatus = null;
    let concurrencyLimit = null;
    let speedMode = null;
    let delayMs = null;
    if (body.batch_id) {
      if (body.effective_concurrency !== undefined || body.auto_throttle_increment) {
        const effConc = body.effective_concurrency !== undefined ? Math.max(1, Math.min(5, Number(body.effective_concurrency))) : null;
        const incThrottle = Math.max(0, Number(body.auto_throttle_increment || 0));
        await sql.query(
          `UPDATE enrichment_batches
           SET effective_concurrency = COALESCE($2::int, effective_concurrency),
               auto_throttle_events = auto_throttle_events + $3::int,
               updated_at = NOW()
           WHERE id = $1 AND owner_user_id = $4`,
          [String(body.batch_id), effConc, incThrottle, ownerId]
        );
      }
      const br = await sql.query(
        "SELECT status, concurrency_limit, speed_mode, delay_ms FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
        [String(body.batch_id), ownerId]
      );
      batchStatus = br[0]?.status || null;
      concurrencyLimit = br[0]?.concurrency_limit || 3;
      speedMode = br[0]?.speed_mode || "BALANCED";
      delayMs = br[0]?.delay_ms || 1500;
    }

    return NextResponse.json({
      ok: true,
      batch_status: batchStatus,
      concurrency_limit: concurrencyLimit,
      speed_mode: speedMode,
      delay_ms: delayMs,
    });
  }

  const batchId = String(body.batch_id || "").trim();
  if (!batchId) return NextResponse.json({ detail: "batch_id is required" }, { status: 400 });

  const bRows = await sql.query(
    "SELECT * FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
    [batchId, ownerId]
  );
  if (!bRows || bRows.length === 0) {
    return NextResponse.json({ detail: "Batch not found" }, { status: 404 });
  }
  const batch = bRows[0];

  // Atomically claim next PENDING items using FOR UPDATE SKIP LOCKED
  if (action === "claim_batch") {
    if (batch.status !== "RUNNING") {
      return NextResponse.json({ active: false, batch_status: batch.status, items: [] });
    }

    // Reclaim stale locks (> 5 min) automatically after sudden crash or network drop
    await sql.query(
      `UPDATE enrichment_items
       SET job_status = 'PENDING', worker_lock_id = NULL, locked_at = NULL, updated_at = NOW()
       WHERE batch_id = $1 AND job_status = 'PROCESSING' AND locked_at < NOW() - INTERVAL '5 minutes'`,
      [batchId]
    );

    const limit = Math.max(1, Math.min(10, Number(body.limit || batch.concurrency_limit || 2)));
    const claimed = await sql.query(
      `UPDATE enrichment_items
       SET job_status = 'PROCESSING',
           worker_lock_id = $2,
           locked_at = NOW(),
           attempt_count = attempt_count + 1,
           updated_at = NOW()
       WHERE id IN (
         SELECT id FROM enrichment_items
         WHERE batch_id = $1 AND job_status = 'PENDING'
         ORDER BY id ASC
         LIMIT $3
         FOR UPDATE SKIP LOCKED
       )
       RETURNING *`,
      [batchId, workerId, limit]
    );

    if (claimed.length === 0) {
      const pendingCheck = await sql.query(
        "SELECT COUNT(*)::int AS cnt FROM enrichment_items WHERE batch_id = $1 AND job_status IN ('PENDING', 'PROCESSING')",
        [batchId]
      );
      if (Number(pendingCheck[0]?.cnt || 0) === 0) {
        await recomputeEnrichmentBatchStats(sql, batchId);
      }
      return NextResponse.json({ active: false, batch_status: batch.status, items: [] });
    }

    return NextResponse.json({
      active: true,
      batch_status: batch.status,
      speed_mode: batch.speed_mode || "BALANCED",
      concurrency_limit: batch.concurrency_limit || 3,
      effective_concurrency: batch.effective_concurrency || batch.concurrency_limit || 3,
      delay_ms: batch.delay_ms || 1500,
      max_retries: batch.max_retries ?? 2,
      items: claimed,
    });
  }

  // Persist immediate per-business extraction result cleanly to Neon
  if (action === "save_result") {
    const itemId = Number(body.item_id || 0);
    if (!itemId) return NextResponse.json({ detail: "item_id required" }, { status: 400 });

    const jobStatus = String(body.job_status || "COMPLETED").toUpperCase();
    const businessName = body.business_name ? String(body.business_name).trim().slice(0, 300) : null;
    const phone = body.phone ? String(body.phone).trim().slice(0, 80) : null;
    const normPhone = body.normalized_phone ? String(body.normalized_phone).trim().slice(0, 40) : null;
    const phoneStatus = String(body.phone_status || (phone ? "Source-confirmed" : "Missing")).slice(0, 40);
    const phoneSourceUrl = body.phone_source_url ? String(body.phone_source_url).trim().slice(0, 1000) : null;
    const allPhones = Array.isArray(body.all_phones) ? body.all_phones : [];

    const website = body.website ? String(body.website).trim().slice(0, 500) : null;
    const websiteDomain = body.website_domain ? String(body.website_domain).trim().toLowerCase().slice(0, 200) : null;
    const websiteSourceUrl = body.website_source_url ? String(body.website_source_url).trim().slice(0, 1000) : null;

    const address = body.address ? String(body.address).trim().slice(0, 500) : null;
    const city = body.city ? String(body.city).trim().slice(0, 150) : null;
    const stateRegion = body.state_region ? String(body.state_region).trim().slice(0, 150) : null;
    const country = body.country ? String(body.country).trim().slice(0, 150) : null;
    const category = body.business_category ? String(body.business_category).trim().slice(0, 200) : null;
    const listingRating = body.rating != null && !Number.isNaN(Number(body.rating)) ? Number(body.rating) : null;
    const listingReviewCount = body.review_count != null && !Number.isNaN(Number(body.review_count)) ? Math.round(Number(body.review_count)) : null;
    const listingPhotoUrl = body.photo_url ? String(body.photo_url).trim().slice(0, 1000) : null;

    const email = body.email ? String(body.email).trim().toLowerCase().slice(0, 255) : null;
    const additionalEmails = Array.isArray(body.additional_emails) ? body.additional_emails : [];
    const emailVerStatus = String(body.email_verification_status || (email ? "Source-confirmed" : "Missing")).slice(0, 40);
    const emailSyntaxValid = Boolean(body.email_syntax_valid && email);
    const emailDomain = body.email_domain ? String(body.email_domain).trim().toLowerCase().slice(0, 200) : null;
    const emailMxChecked = Boolean(body.email_mx_checked);
    const emailMxValid = Boolean(body.email_mx_valid);
    const emailSourceUrl = body.email_source_url ? String(body.email_source_url).trim().slice(0, 1000) : null;
    const contactPageUrl = body.contact_page_url ? String(body.contact_page_url).trim().slice(0, 500) : null;

    const mapsStageStatus = String(body.maps_stage_status || "DONE").slice(0, 40);
    const websiteStageStatus = String(body.website_stage_status || (website ? "DONE" : "NO_WEBSITE")).slice(0, 40);
    const extractionStatus = String(body.extraction_status || "Enriched").slice(0, 60);
    const lastError = body.last_error ? String(body.last_error).slice(0, 500) : null;
    const sourceRefs = body.source_references && typeof body.source_references === "object" ? body.source_references : {};

    const hasPhone = Boolean(phone);
    const hasEmail = Boolean(email);
    const hasWebsite = Boolean(website);

    // Phase 5 & 6: Permitted Google Maps Review Intelligence & Personalized Cold Email
    const reviewTotalExamined = Math.max(0, Number(body.review_total_examined || 0));
    const reviewNegativeCount = Math.max(0, Number(body.review_negative_count || 0));
    const reviewThemes = Array.isArray(body.review_themes) ? body.review_themes.slice(0, 12) : [];
    const reviewProblems = Array.isArray(body.review_problems) ? body.review_problems.slice(0, 12) : [];
    const reviewSummary = body.review_summary ? String(body.review_summary).trim().slice(0, 1200) : null;
    const reviewConfidence = String(body.review_confidence || "Unavailable").slice(0, 40);
    const reviewStatus = String(body.review_status || "Unavailable").slice(0, 40);
    const reviewEvidence = Array.isArray(body.review_evidence) ? body.review_evidence.slice(0, 10) : [];
    const reviewSourceUrl = body.review_source_url ? String(body.review_source_url).trim().slice(0, 1000) : null;
    const opportunityAnalysis = body.opportunity_analysis ? String(body.opportunity_analysis).trim().slice(0, 1500) : null;
    const recommendedModules = Array.isArray(body.recommended_modules) ? body.recommended_modules.slice(0, 8) : [];
    let personalizedSubject = body.personalized_subject ? String(body.personalized_subject).trim().slice(0, 300) : null;
    let personalizedBody = body.personalized_body ? String(body.personalized_body).trim().slice(0, 4000) : null;
    let personalizationConfidence = String(body.personalization_confidence || (personalizedSubject && personalizedBody ? "High" : "Pending")).slice(0, 40);
    const hasReviewInsights = Boolean(reviewNegativeCount > 0 || reviewThemes.length > 0 || reviewSummary);

    // Part 9: Batch-wide Email Uniqueness & Similarity Safeguard
    let emailUniquenessHash: string | null = null;
    let subjectUniquenessHash: string | null = null;
    let subjectSimilarityScore = 0;
    let bodySimilarityScore = 0;
    let uniquenessStatus: string | null = null;
    let generationAttempts = Math.max(0, Number(body.generation_attempts || (personalizedBody ? 1 : 0)));

    if (personalizedSubject && personalizedBody) {
      const priorDrafts = await sql
        .query(
          `SELECT personalized_subject AS subject, personalized_body AS body, email_uniqueness_hash
           FROM enrichment_items
           WHERE batch_id = $1 AND id <> $2 AND personalized_body IS NOT NULL
           ORDER BY updated_at DESC
           LIMIT 35`,
          [batchId, itemId]
        )
        .catch(() => []);

      let meta = computeEmailUniquenessMetadata(personalizedSubject, personalizedBody, priorDrafts || []);
      if (meta.uniqueness_status === "NEEDS_REGENERATION") {
        const regen = generatePersonalizedColdEmail(
          {
            businessName: businessName || "",
            category: category || "",
            city: city || "",
            country: country || "",
            websiteDomain: websiteDomain || "",
            reviewNegativeCount,
            reviewThemes,
            variantSeed: itemId % 97,
          },
          priorDrafts || []
        );
        personalizedSubject = regen.personalized_subject;
        personalizedBody = regen.personalized_body;
        personalizationConfidence = regen.personalization_confidence;
        meta = computeEmailUniquenessMetadata(personalizedSubject, personalizedBody, priorDrafts || []);
        generationAttempts += Number(regen.generation_attempts || 1);
      }

      emailUniquenessHash = meta.email_uniqueness_hash;
      subjectUniquenessHash = meta.subject_uniqueness_hash;
      subjectSimilarityScore = meta.subject_similarity_score;
      bodySimilarityScore = meta.body_similarity_score;
      uniquenessStatus = meta.uniqueness_status;
    }

    const hasPersonalizedEmail = Boolean(personalizedSubject && personalizedBody);

    await sql.query(
      `UPDATE enrichment_items
       SET job_status = $1,
           worker_lock_id = NULL,
           locked_at = NULL,
           last_error = $2,
           maps_stage_status = $3,
           website_stage_status = $4,
           business_name = COALESCE($5, business_name),
           phone = $6,
           normalized_phone = $7,
           phone_status = $8,
           phone_source_url = $9,
           all_phones = $10::jsonb,
           website = $11,
           website_domain = $12,
           website_source_url = $13,
           address = $14,
           city = $15,
           state_region = $16,
           country = $17,
           business_category = $18,
           email = $19,
           additional_emails = $20::jsonb,
           email_verification_status = $21,
           email_syntax_valid = $22,
           email_domain = $23,
           email_mx_checked = $24,
           email_mx_valid = $25,
           email_source_url = $26,
           contact_page_url = $27,
           source_references = $28::jsonb,
           has_phone = $29,
           has_email = $30,
           has_website = $31,
           extraction_status = $32,
           review_total_examined = $33,
           review_negative_count = $34,
           review_themes = $35::jsonb,
           review_problems = $36::jsonb,
           review_summary = $37,
           review_confidence = $38,
           review_status = $39,
           review_evidence = $40::jsonb,
           review_source_url = $41,
           opportunity_analysis = $42,
           recommended_modules = $43::jsonb,
           personalized_subject = $44,
           personalized_body = $45,
           personalization_confidence = $46,
           has_review_insights = $47,
           has_personalized_email = $48,
           email_uniqueness_hash = $49,
           subject_uniqueness_hash = $50,
           subject_similarity_score = $51,
           body_similarity_score = $52,
           uniqueness_status = $53,
           generation_attempts = $54,
           rating = COALESCE($58, rating),
           review_count = COALESCE($59, review_count),
           photo_url = COALESCE($60, photo_url),
           extracted_at = NOW(),
           updated_at = NOW()
       WHERE id = $55 AND batch_id = $56 AND owner_user_id = $57`,
      [
        jobStatus,
        lastError,
        mapsStageStatus,
        websiteStageStatus,
        businessName,
        phone,
        normPhone,
        phoneStatus,
        phoneSourceUrl,
        JSON.stringify(allPhones),
        website,
        websiteDomain,
        websiteSourceUrl,
        address,
        city,
        stateRegion,
        country,
        category,
        email,
        JSON.stringify(additionalEmails),
        emailVerStatus,
        emailSyntaxValid,
        emailDomain,
        emailMxChecked,
        emailMxValid,
        emailSourceUrl,
        contactPageUrl,
        JSON.stringify(sourceRefs),
        hasPhone,
        hasEmail,
        hasWebsite,
        extractionStatus,
        reviewTotalExamined,
        reviewNegativeCount,
        JSON.stringify(reviewThemes),
        JSON.stringify(reviewProblems),
        reviewSummary,
        reviewConfidence,
        reviewStatus,
        JSON.stringify(reviewEvidence),
        reviewSourceUrl,
        opportunityAnalysis,
        JSON.stringify(recommendedModules),
        personalizedSubject,
        personalizedBody,
        personalizationConfidence,
        hasReviewInsights,
        hasPersonalizedEmail,
        emailUniquenessHash,
        subjectUniquenessHash,
        subjectSimilarityScore,
        bodySimilarityScore,
        uniquenessStatus,
        generationAttempts,
        itemId,
        batchId,
        ownerId,
        listingRating,
        listingReviewCount,
        listingPhotoUrl,
      ]
    );

    await sql.query(
      `UPDATE enrichment_batches
       SET current_item_id = $2,
           current_business_name = $3,
           current_url = $4,
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $5`,
      [batchId, itemId, businessName || "", String(body.google_maps_url || ""), ownerId]
    );

    const recomputed = await recomputeEnrichmentBatchStats(sql, batchId);

    // Non-blocking automatic sync of newly enriched phone into WhatsApp Contacts Management Studio
    if (normPhone || phone) {
      void import("@/lib/whatsapp-contacts-sync")
        .then(({ triggerAutoSyncSingleContactSafe }) =>
          triggerAutoSyncSingleContactSafe(ownerId, Number(auth.ownerUser?.workspace_id || 5), {
            source_table: "enrichment_items",
            source_record_id: `enrich:${itemId}`,
            source_category: "GOOGLE_MAPS",
            primary_source: "BUSINESS_ENRICHMENT",
            business_name: businessName,
            raw_phone: String(normPhone || phone),
            country,
            city: [city, stateRegion].filter(Boolean).join(", ") || null,
            address,
            category,
            website,
            email,
            google_maps_url: body.google_maps_url ? String(body.google_maps_url) : null,
            enrichment_meta: { batch_id: batchId, rating: listingRating, review_count: listingReviewCount },
          })
        )
        .catch(() => {});
    }

    return NextResponse.json({
      saved: true,
      batch_status: recomputed.batch?.status || batch.status,
      batch: recomputed.batch,
    });
  }

  return NextResponse.json({ detail: `Unknown agent action "${action}"` }, { status: 400 });
}
