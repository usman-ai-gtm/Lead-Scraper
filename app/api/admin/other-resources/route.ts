import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { randomUUID } from "node:crypto";
import { verifyStrictOwnerModule, getOwnerModuleSql } from "@/lib/owner-only-auth";
import {
  OTHER_RESOURCE_PLATFORMS,
  buildOtherResourceQueries,
  processOtherResourceJobStep,
} from "@/lib/other-resources-core";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

export async function GET(req: Request) {
  noStore();
  const auth = await verifyStrictOwnerModule(req, "all_other_resources_research");
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const sql = getOwnerModuleSql()!;
  const ownerId = auth.ownerUser.id;
  const url = new URL(req.url);
  const sp = url.searchParams;

  const page = Math.max(1, Number(sp.get("page") || 1));
  const limit = Math.max(10, Math.min(100, Number(sp.get("limit") || 40)));
  const offset = (page - 1) * limit;

  const clauses: string[] = ["owner_user_id = $1"];
  const values: any[] = [ownerId];
  let idx = 2;

  const search = String(sp.get("search") || "").trim();
  if (search) {
    clauses.push(
      `(business_name ILIKE $${idx} OR COALESCE(website,'') ILIKE $${idx} OR COALESCE(public_email,'') ILIKE $${idx} OR COALESCE(public_phone,'') ILIKE $${idx} OR COALESCE(keyword,'') ILIKE $${idx})`
    );
    values.push(`%${search}%`);
    idx++;
  }
  const sourcePlatform = String(sp.get("source_platform") || "").trim();
  if (sourcePlatform && sourcePlatform !== "ALL") {
    clauses.push(`LOWER(source_platform) = LOWER($${idx})`);
    values.push(sourcePlatform);
    idx++;
  }
  const jobIdFilter = String(sp.get("job_id") || "").trim();
  if (jobIdFilter) {
    clauses.push(`job_id = $${idx}`);
    values.push(jobIdFilter);
    idx++;
  }
  if (sp.get("has_email") === "true") {
    clauses.push(`email_status = 'PUBLIC_FOUND'`);
  }
  if (sp.get("has_phone") === "true") {
    clauses.push(`phone_status != 'MISSING'`);
  }

  const whereSql = clauses.join(" AND ");

  const [statsRows, jobs, countRows, results] = await Promise.all([
    sql.query(
      `SELECT
         COUNT(*)::int AS total_results,
         COUNT(*) FILTER (WHERE email_status = 'PUBLIC_FOUND')::int AS with_email,
         COUNT(*) FILTER (WHERE phone_status != 'MISSING')::int AS with_phone,
         COUNT(*) FILTER (WHERE COALESCE(social_profile_url,'') != '')::int AS with_social,
         COUNT(DISTINCT source_platform)::int AS platforms_count
       FROM owner_other_research_results
       WHERE owner_user_id = $1`,
      [ownerId]
    ),
    sql.query(
      "SELECT * FROM owner_other_research_jobs WHERE owner_user_id = $1 ORDER BY created_at DESC LIMIT 25",
      [ownerId]
    ),
    sql.query(`SELECT COUNT(*)::int AS cnt FROM owner_other_research_results WHERE ${whereSql}`, values),
    sql.query(
      `SELECT * FROM owner_other_research_results WHERE ${whereSql} ORDER BY id DESC LIMIT $${idx} OFFSET $${idx + 1}`,
      [...values, limit, offset]
    ),
  ]);

  return NextResponse.json({
    platforms: OTHER_RESOURCE_PLATFORMS,
    stats: statsRows?.[0] || {
      total_results: 0,
      with_email: 0,
      with_phone: 0,
      with_social: 0,
      platforms_count: 0,
    },
    jobs: jobs || [],
    results: results || [],
    pagination: {
      page,
      limit,
      total_matching: Number(countRows?.[0]?.cnt || 0),
      total_pages: Math.max(1, Math.ceil(Number(countRows?.[0]?.cnt || 0) / limit)),
    },
  });
}

export async function POST(req: Request) {
  const auth = await verifyStrictOwnerModule(req, "all_other_resources_research");
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").trim();
  const sql = getOwnerModuleSql()!;
  const ownerId = auth.ownerUser.id;
  const workspaceId = auth.workspaceId || 5;

  if (action === "create_and_start") {
    const keyword = String(body.keyword || "").trim();
    const customQuery = body.custom_query ? String(body.custom_query).trim() : null;
    if (!keyword && !customQuery) {
      return NextResponse.json({ detail: "Enter a keyword or custom search query." }, { status: 400 });
    }
    const category = body.business_category ? String(body.business_category).trim() : null;
    const industry = body.industry ? String(body.industry).trim() : null;
    const country = body.country ? String(body.country).trim() : null;
    const city = body.city ? String(body.city).trim() : null;
    const platforms = Array.isArray(body.platforms) && body.platforms.length > 0 ? body.platforms : ["ALL"];
    const resultsLimit = Math.max(5, Math.min(50, Number(body.results_limit || 20)));

    const built = buildOtherResourceQueries({
      keyword: keyword || customQuery || "",
      business_category: category,
      industry,
      country,
      city,
      platforms,
      custom_query: customQuery,
    });

    const jobId = `OTR-${Date.now()}-${randomUUID().slice(0, 6)}`;
    const jobName = `${keyword || customQuery}${city ? ` — ${city}` : country ? ` — ${country}` : ""}`;
    const qPayload = built.map((q) => ({ ...q, status: "PENDING", results_count: 0, provider: null, error: null }));

    await sql.query(
      `INSERT INTO owner_other_research_jobs (
         id, owner_user_id, workspace_id, name, keyword, business_category, industry, country, city,
         target_platforms_json, custom_query, results_limit, status, queries_json, queries_total, started_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,'RUNNING',$13::jsonb,$14,NOW())`,
      [
        jobId,
        ownerId,
        workspaceId,
        jobName.slice(0, 200),
        keyword || customQuery || "",
        category,
        industry,
        country,
        city,
        JSON.stringify(platforms),
        customQuery,
        resultsLimit,
        JSON.stringify(qPayload),
        qPayload.length,
      ]
    );

    const step = await processOtherResourceJobStep(sql, jobId, ownerId, workspaceId);
    return NextResponse.json({ job: step.job, step_action: step.stepAction, step_message: step.stepMessage, has_more_steps: step.hasMoreSteps });
  }

  if (action === "process_step") {
    const jobId = String(body.job_id || "").trim();
    if (!jobId) return NextResponse.json({ detail: "job_id required" }, { status: 400 });
    const step = await processOtherResourceJobStep(sql, jobId, ownerId, workspaceId);
    return NextResponse.json({ job: step.job, step_action: step.stepAction, step_message: step.stepMessage, has_more_steps: step.hasMoreSteps });
  }

  if (action === "pause" || action === "resume" || action === "stop") {
    const jobId = String(body.job_id || "").trim();
    const nextStatus = action === "pause" ? "PAUSED" : action === "resume" ? "RUNNING" : "STOPPED";
    const rows = await sql.query(
      `UPDATE owner_other_research_jobs SET status = $3, updated_at = NOW() WHERE id = $1 AND owner_user_id = $2 RETURNING *`,
      [jobId, ownerId, nextStatus]
    );
    return NextResponse.json({ job: rows?.[0] || null });
  }

  if (action === "delete_result") {
    await sql.query("DELETE FROM owner_other_research_results WHERE id = $1 AND owner_user_id = $2", [Number(body.result_id), ownerId]);
    return NextResponse.json({ deleted: true });
  }

  return NextResponse.json({ detail: `Unsupported action: ${action}` }, { status: 400 });
}
