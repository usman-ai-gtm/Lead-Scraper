import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { randomUUID } from "node:crypto";
import { verifyStrictOwnerModule, getOwnerModuleSql } from "@/lib/owner-only-auth";
import { getNeonSql } from "@/lib/neon-db";
import {
  BUYER_CRM_STAGES,
  buildBuyerSearchQueries,
  processBuyerDiscoveryJobStep,
} from "@/lib/buyer-discovery-core";
import { buildBuyerProspectFilterSql } from "@/lib/buyer-discovery-exports";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

export async function GET(req: Request) {
  noStore();
  const auth = await verifyStrictOwnerModule(req, "software_buyer_discovery");
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getOwnerModuleSql()!;
  const ownerId = auth.ownerUser.id;
  const url = new URL(req.url);
  const sp = url.searchParams;

  const page = Math.max(1, Number(sp.get("page") || 1));
  const limit = Math.max(10, Math.min(100, Number(sp.get("limit") || 40)));
  const offset = (page - 1) * limit;

  const { whereSql, values, nextIdx } = buildBuyerProspectFilterSql(ownerId, {
    search: sp.get("search"),
    geography_scope: sp.get("geography_scope"),
    country: sp.get("country"),
    qualification_type: sp.get("qualification_type"),
    crm_status: sp.get("crm_status"),
    has_phone: sp.get("has_phone"),
    has_email: sp.get("has_email"),
  });

  const [statsRows, jobs, providerRows, countRes, prospects, logs] = await Promise.all([
    sql.query(
      `SELECT
         COUNT(*)::int AS total_prospects,
         COUNT(*) FILTER (WHERE geography_scope = 'PAKISTAN' OR is_pakistan_phone = TRUE)::int AS pakistan_prospects,
         COUNT(*) FILTER (WHERE geography_scope = 'INTERNATIONAL')::int AS international_prospects,
         COUNT(*) FILTER (WHERE NULLIF(TRIM(COALESCE(primary_phone,'')),'') IS NOT NULL)::int AS with_phone,
         COUNT(*) FILTER (WHERE NULLIF(TRIM(COALESCE(primary_email,'')),'') IS NOT NULL)::int AS with_email,
         COUNT(*) FILTER (WHERE crm_status IN ('Interested','Meeting Scheduled','Negotiation','Offer Received'))::int AS interested_count,
         COUNT(*) FILTER (WHERE qualification_score >= 55)::int AS high_fit_count
       FROM owner_buyer_prospects
       WHERE owner_user_id = $1`,
      [ownerId]
    ),
    sql.query(
      "SELECT * FROM owner_buyer_search_jobs WHERE owner_user_id = $1 ORDER BY created_at DESC LIMIT 25",
      [ownerId]
    ),
    sql
      .query(
        `SELECT provider_key, provider_name, is_enabled, health_status, last_error_message, priority
         FROM owner_provider_credentials
         WHERE provider_key IN ('serper','serpapi','tavily','exa')
         ORDER BY priority ASC, id ASC`
      )
      .catch(() => []),
    sql.query(`SELECT COUNT(*)::int AS cnt FROM owner_buyer_prospects WHERE ${whereSql}`, values),
    sql.query(
      `SELECT * FROM owner_buyer_prospects
       WHERE ${whereSql}
       ORDER BY CASE WHEN geography_scope = 'PAKISTAN' AND is_pakistan_phone THEN 0 ELSE 1 END ASC, qualification_score DESC, id DESC
       LIMIT $${nextIdx} OFFSET $${nextIdx + 1}`,
      [...values, limit, offset]
    ),
    sql
      .query(
        "SELECT * FROM owner_buyer_activity_logs WHERE owner_user_id = $1 ORDER BY id DESC LIMIT 35",
        [ownerId]
      )
      .catch(() => []),
  ]);

  const activeJobId = sp.get("job_id") || jobs?.[0]?.id || null;
  const activeJob = activeJobId ? (jobs || []).find((j: any) => j.id === activeJobId) || null : null;

  return NextResponse.json({
    stats: statsRows?.[0] || {
      total_prospects: 0,
      pakistan_prospects: 0,
      international_prospects: 0,
      with_phone: 0,
      with_email: 0,
      interested_count: 0,
      high_fit_count: 0,
    },
    jobs: jobs || [],
    active_job: activeJob,
    providers: providerRows || [],
    prospects: prospects || [],
    pagination: {
      page,
      limit,
      total_matching: Number(countRes?.[0]?.cnt || 0),
      total_pages: Math.max(1, Math.ceil(Number(countRes?.[0]?.cnt || 0) / limit)),
    },
    logs: logs || [],
  });
}

export async function POST(req: Request) {
  const auth = await verifyStrictOwnerModule(req, "software_buyer_discovery");
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON body" }, { status: 400 });
  }

  const sql = getOwnerModuleSql()!;
  const ownerId = auth.ownerUser.id;
  const workspaceId = auth.workspaceId || 5;
  const action = String(body.action || "").trim();

  // 1. Create and run initial search query step cleanly
  if (action === "create_and_start") {
    const geographyMode = (String(body.geography_mode || "PAKISTAN").toUpperCase() || "PAKISTAN") as any;
    const targetCity = body.target_city ? String(body.target_city).trim() : null;
    const targetCountry = body.target_country ? String(body.target_country).trim() : null;
    const buyerCategory = String(body.buyer_category || "Software acquisition companies").trim();
    const customQuery = body.custom_query ? String(body.custom_query).trim() : null;
    const resultsLimit = Math.max(3, Math.min(50, Number(body.results_limit || 12)));

    if (geographyMode === "PAKISTAN_CITY" && !targetCity) {
      return NextResponse.json({ detail: "Select or enter a Pakistani city." }, { status: 400 });
    }
    if (geographyMode === "INTERNATIONAL" && !targetCountry) {
      return NextResponse.json({ detail: "Select an international target country." }, { status: 400 });
    }

    const builtQueries = buildBuyerSearchQueries({
      geography_mode: geographyMode,
      target_city: targetCity,
      target_country: targetCountry,
      buyer_category: buyerCategory,
      custom_query: customQuery,
    });

    const jobId = `BYR-${Date.now()}-${randomUUID().slice(0, 6)}`;
    const jobName =
      String(body.name || "").trim() ||
      `${customQuery || buyerCategory} — ${targetCity || targetCountry || geographyMode}`;

    const queriesPayload = builtQueries.map((q) => ({
      q: q.q,
      gl: q.gl,
      label: q.label,
      status: "PENDING",
      results_count: 0,
      provider: null,
      error: null,
    }));

    const isRecurring = Boolean(body.is_recurring);
    const intervalHours = Math.max(1, Math.min(720, Math.round(Number(body.schedule_interval_hours || 24)) || 24));
    const includeAllCategories = Boolean(body.buyer_category === "All Categories");

    try {
      const rawSql = getNeonSql();
      if (rawSql) {
        await rawSql.transaction((txn) => [
          txn.query(
            `INSERT INTO owner_buyer_search_jobs (
               id, owner_user_id, workspace_id, name, geography_mode, target_city, target_country,
               buyer_category, custom_query, results_limit, status, queries_json, queries_total, started_at,
               is_recurring, schedule_interval_hours, next_scheduled_run_at, include_all_categories
             ) VALUES (
               $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'RUNNING',$11::jsonb,$12,NOW(),
               $13::boolean,
               CASE WHEN $13::boolean THEN $14::int ELSE NULL END,
               CASE WHEN $13::boolean THEN NOW() + make_interval(hours => $14::int) ELSE NULL END,
               $15::boolean
             )`,
            [
              jobId,
              ownerId,
              workspaceId,
              jobName.slice(0, 200),
              geographyMode,
              targetCity,
              targetCountry,
              buyerCategory,
              customQuery,
              resultsLimit,
              JSON.stringify(queriesPayload),
              queriesPayload.length,
              isRecurring,
              intervalHours,
              includeAllCategories,
            ]
          ),
          txn.query(
            `INSERT INTO owner_buyer_activity_logs (owner_user_id, job_id, event_type, status, message)
             VALUES ($1, $2, 'JOB_CREATED', 'INFO', $3)`,
            [ownerId, jobId, `Started buyer search job: ${jobName}`]
          ),
        ]);
      } else {
        await sql.query(
          `INSERT INTO owner_buyer_search_jobs (
             id, owner_user_id, workspace_id, name, geography_mode, target_city, target_country,
             buyer_category, custom_query, results_limit, status, queries_json, queries_total, started_at,
             is_recurring, schedule_interval_hours, next_scheduled_run_at, include_all_categories
           ) VALUES (
             $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'RUNNING',$11::jsonb,$12,NOW(),
             $13::boolean,
             CASE WHEN $13::boolean THEN $14::int ELSE NULL END,
             CASE WHEN $13::boolean THEN NOW() + make_interval(hours => $14::int) ELSE NULL END,
             $15::boolean
           )`,
          [
            jobId,
            ownerId,
            workspaceId,
            jobName.slice(0, 200),
            geographyMode,
            targetCity,
            targetCountry,
            buyerCategory,
            customQuery,
            resultsLimit,
            JSON.stringify(queriesPayload),
            queriesPayload.length,
            isRecurring,
            intervalHours,
            includeAllCategories,
          ]
        );
      }
    } catch (insertErr: any) {
      return NextResponse.json(
        { detail: insertErr?.message || "Failed to create buyer discovery search job" },
        { status: 500 }
      );
    }

    try {
      const stepRes = await processBuyerDiscoveryJobStep(sql, jobId, ownerId, workspaceId);
      return NextResponse.json({
        created: true,
        job: stepRes.job,
        step_action: stepRes.stepAction,
        step_message: stepRes.stepMessage,
        has_more_steps: stepRes.hasMoreSteps,
      });
    } catch (stepErr: any) {
      await sql
        .query("DELETE FROM owner_buyer_activity_logs WHERE job_id = $1 AND owner_user_id = $2", [jobId, ownerId])
        .catch(() => {});
      await sql
        .query("DELETE FROM owner_buyer_search_jobs WHERE id = $1 AND owner_user_id = $2", [jobId, ownerId])
        .catch(() => {});
      return NextResponse.json(
        { detail: stepErr?.message || "Failed executing initial buyer discovery step" },
        { status: 500 }
      );
    }
  }

  // 2. Step runner (supports real UI Pause/Resume/Stop between checkpoints!)
  if (action === "process_step") {
    const jobId = String(body.job_id || "").trim();
    if (!jobId) return NextResponse.json({ detail: "job_id is required" }, { status: 400 });
    const stepRes = await processBuyerDiscoveryJobStep(sql, jobId, ownerId, workspaceId);
    return NextResponse.json({
      job: stepRes.job,
      step_action: stepRes.stepAction,
      step_message: stepRes.stepMessage,
      has_more_steps: stepRes.hasMoreSteps,
    });
  }

  // 3. Job controls
  if (["pause", "resume", "stop", "delete_job"].includes(action)) {
    const jobId = String(body.job_id || "").trim();
    if (!jobId) return NextResponse.json({ detail: "job_id is required" }, { status: 400 });

    if (action === "delete_job") {
      await sql.query("DELETE FROM owner_buyer_search_jobs WHERE id = $1 AND owner_user_id = $2", [jobId, ownerId]);
      return NextResponse.json({ deleted: true });
    }

    const nextStatus = action === "pause" ? "PAUSED" : action === "stop" ? "STOPPED" : "RUNNING";
    const upd = await sql.query(
      `UPDATE owner_buyer_search_jobs
       SET status = $2,
           paused_at = CASE WHEN $2 = 'PAUSED' THEN NOW() ELSE NULL END,
           completed_at = CASE WHEN $2 = 'STOPPED' THEN NOW() ELSE completed_at END,
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $3
       RETURNING *`,
      [jobId, nextStatus, ownerId]
    );
    if (!upd?.length) return NextResponse.json({ detail: "Search job not found" }, { status: 404 });

    await sql
      .query(
        `INSERT INTO owner_buyer_activity_logs (owner_user_id, job_id, event_type, status, message)
         VALUES ($1, $2, $3, 'INFO', $4)`,
        [ownerId, jobId, `JOB_${action.toUpperCase()}`, `Search job ${action}d by Master Owner.`]
      )
      .catch(() => {});

    return NextResponse.json({ job: upd[0] });
  }

  // 4. Prospect details (sources + CRM activity)
  if (action === "get_prospect_details") {
    const prospectId = Number(body.prospect_id || 0);
    if (!prospectId) return NextResponse.json({ detail: "prospect_id is required" }, { status: 400 });

    const [pRows, srcRows, actRows] = await Promise.all([
      sql.query("SELECT * FROM owner_buyer_prospects WHERE id = $1 AND owner_user_id = $2 LIMIT 1", [prospectId, ownerId]),
      sql.query("SELECT * FROM owner_buyer_sources WHERE prospect_id = $1 AND owner_user_id = $2 ORDER BY discovered_at DESC", [prospectId, ownerId]),
      sql.query("SELECT * FROM owner_buyer_activity_logs WHERE prospect_id = $1 AND owner_user_id = $2 ORDER BY id DESC LIMIT 30", [prospectId, ownerId]),
    ]);
    if (!pRows?.length) return NextResponse.json({ detail: "Prospect not found" }, { status: 404 });

    return NextResponse.json({
      prospect: pRows[0],
      sources: srcRows || [],
      activity_logs: actRows || [],
    });
  }

  // 5. Dedicated Buyer CRM Pipeline update
  if (action === "update_crm") {
    const prospectId = Number(body.prospect_id || 0);
    if (!prospectId) return NextResponse.json({ detail: "prospect_id is required" }, { status: 400 });

    const existing = await sql.query(
      "SELECT * FROM owner_buyer_prospects WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
      [prospectId, ownerId]
    );
    if (!existing?.length) return NextResponse.json({ detail: "Prospect not found" }, { status: 404 });

    const cur = existing[0];
    const requestedStatus = body.crm_status !== undefined ? String(body.crm_status).trim() : cur.crm_status;
    if (!(BUYER_CRM_STAGES as readonly string[]).includes(requestedStatus)) {
      return NextResponse.json({ detail: `Invalid Buyer CRM stage: ${requestedStatus}` }, { status: 400 });
    }

    const notes = body.notes !== undefined ? String(body.notes) : cur.notes;
    const contactPerson =
      body.contact_person_name !== undefined ? String(body.contact_person_name).trim() : cur.contact_person_name;
    const followUpDate = body.follow_up_date !== undefined ? body.follow_up_date || null : cur.follow_up_date;
    const followUpReminder =
      body.follow_up_reminder !== undefined ? String(body.follow_up_reminder).trim() : cur.follow_up_reminder;
    const lastContactedAt =
      body.last_contacted_at !== undefined
        ? body.last_contacted_at || null
        : ["Contacted", "Email Sent", "Meeting Scheduled", "Negotiation"].includes(requestedStatus) && cur.crm_status !== requestedStatus
        ? new Date().toISOString()
        : cur.last_contacted_at;

    const upd = await sql.query(
      `UPDATE owner_buyer_prospects
       SET crm_status = $2,
           notes = $3,
           contact_person_name = $4,
           follow_up_date = $5::date,
           follow_up_reminder = $6,
           last_contacted_at = $7::timestamptz,
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $8
       RETURNING *`,
      [prospectId, requestedStatus, notes, contactPerson, followUpDate, followUpReminder, lastContactedAt, ownerId]
    );

    await sql
      .query(
        `INSERT INTO owner_buyer_activity_logs (owner_user_id, prospect_id, event_type, status, message)
         VALUES ($1, $2, 'CRM_UPDATED', 'SUCCESS', $3)`,
        [
          ownerId,
          prospectId,
          `Buyer CRM updated (${cur.company_name}): stage=${requestedStatus}${followUpDate ? `, follow-up=${String(followUpDate).slice(0, 10)}` : ""}.`,
        ]
      )
      .catch(() => {});

    return NextResponse.json({ updated: true, prospect: upd[0] });
  }

  if (action === "toggle_schedule") {
    const jobId = String(body.job_id || "").trim();
    if (!jobId) return NextResponse.json({ detail: "job_id is required" }, { status: 400 });
    const isRecurring = Boolean(body.is_recurring);
    const intervalHours = Math.max(1, Math.min(720, Math.round(Number(body.schedule_interval_hours || 24)) || 24));
    try {
      const upd = await sql.query(
        `UPDATE owner_buyer_search_jobs
         SET is_recurring = $2::boolean,
             schedule_interval_hours = CASE WHEN $2::boolean THEN $3::int ELSE NULL END,
             next_scheduled_run_at = CASE WHEN $2::boolean THEN NOW() + make_interval(hours => $3::int) ELSE NULL END,
             updated_at = NOW()
         WHERE id = $1 AND owner_user_id = $4
         RETURNING *`,
        [jobId, isRecurring, intervalHours, ownerId]
      );
      if (!upd?.length) return NextResponse.json({ detail: "Search job not found" }, { status: 404 });
      return NextResponse.json({ job: upd[0] });
    } catch (schedErr: any) {
      return NextResponse.json(
        { detail: schedErr?.message || "Failed to update buyer discovery schedule" },
        { status: 500 }
      );
    }
  }

  if (action === "run_scheduled_due") {
    const dueJobs = await sql.query(
      `SELECT * FROM owner_buyer_search_jobs
       WHERE owner_user_id = $1
         AND is_recurring = TRUE
         AND status IN ('COMPLETED', 'COMPLETED_WITH_ERRORS')
         AND (next_scheduled_run_at IS NULL OR next_scheduled_run_at <= NOW())
       ORDER BY COALESCE(next_scheduled_run_at, updated_at) ASC
       LIMIT 1`,
      [ownerId]
    );
    if (!dueJobs?.length) {
      return NextResponse.json({ triggered_job: null, message: "No repeatable buyer search jobs are currently due." });
    }
    const tpl = dueJobs[0];
    const newJobId = `buyer_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const queries = buildBuyerSearchQueries({
      geography_mode: tpl.geography_mode,
      target_city: tpl.target_city,
      target_country: tpl.target_country,
      buyer_category: tpl.buyer_category || "All Categories",
      custom_query: tpl.custom_query,
    });
    const queriesPayload = queries.map((q) => ({ ...q, status: "PENDING", resultCount: 0 }));
    await sql.query(
      `INSERT INTO owner_buyer_search_jobs (
         id, owner_user_id, workspace_id, name, geography_mode, target_city, target_country,
         buyer_category, custom_query, results_limit, status, queries_json, queries_total,
         is_recurring, schedule_interval_hours, include_all_categories
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'RUNNING',$11::jsonb,$12,TRUE,$13,$14)`,
      [
        newJobId,
        ownerId,
        workspaceId,
        `${tpl.name} (Scheduled Run)`,
        tpl.geography_mode,
        tpl.target_city,
        tpl.target_country,
        tpl.buyer_category,
        tpl.custom_query,
        tpl.results_limit || 15,
        JSON.stringify(queriesPayload),
        queriesPayload.length,
        tpl.schedule_interval_hours || 24,
        Boolean(tpl.include_all_categories || tpl.buyer_category === "All Categories"),
      ]
    );
    await sql.query(
      `UPDATE owner_buyer_search_jobs
       SET last_scheduled_run_at = NOW(),
           next_scheduled_run_at = NOW() + make_interval(hours => COALESCE(schedule_interval_hours, 24)),
           updated_at = NOW()
       WHERE id = $1`,
      [tpl.id]
    );
    const stepRes = await processBuyerDiscoveryJobStep(sql, newJobId, ownerId, workspaceId);
    return NextResponse.json({
      triggered_job: stepRes.job,
      step_action: stepRes.stepAction,
      step_message: stepRes.stepMessage,
      has_more_steps: stepRes.hasMoreSteps,
    });
  }

  if (action === "delete_prospect") {
    const prospectId = Number(body.prospect_id || 0);
    if (!prospectId) return NextResponse.json({ detail: "prospect_id is required" }, { status: 400 });
    await sql.query("DELETE FROM owner_buyer_prospects WHERE id = $1 AND owner_user_id = $2", [prospectId, ownerId]);
    return NextResponse.json({ deleted: true });
  }

  return NextResponse.json({ detail: `Unsupported action: ${action}` }, { status: 400 });
}
