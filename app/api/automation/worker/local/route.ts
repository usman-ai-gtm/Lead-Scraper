import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { verifyStrictMasterOwner } from "@/lib/maps-research-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import {
  DEFAULT_PIPELINE_STAGES,
  logAutomationEvent,
  recomputeAutomationRunCounters,
} from "@/lib/automation-queue";
import { cleanDomain } from "@/lib/enrichment-website-researcher";
import crypto from "node:crypto";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

/**
 * Local Windows Chrome Agent endpoint for Automation Center `MAPS_LOCAL_CAPTURE` jobs.
 * Authenticated strictly via Master Owner or issued Maps Agent token.
 */
export async function POST(req: Request) {
  noStore();
  const auth = await verifyStrictMasterOwner(req, { isAgentRequest: true });
  if (!auth.ok || !auth.ownerUser) {
    return NextResponse.json({ detail: auth.detail || "Forbidden" }, { status: auth.status });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const sql = getNeonSql()!;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "heartbeat_and_claim").toLowerCase();
  const workerId = String(body.worker_id || "local-chrome-agent").slice(0, 80);
  const wsId = Number(auth.ownerUser.workspace_id || 5);

  await sql
    .query(
      `INSERT INTO automation_worker_heartbeats (
        worker_id, worker_kind, workspace_id, status, concurrency, capabilities_json, last_heartbeat_at, updated_at
      ) VALUES ($1,'LOCAL_CHROME',$2,$3,1,'{"local_chrome":true,"cloud_stages":false}'::jsonb,NOW(),NOW())
      ON CONFLICT (worker_id) DO UPDATE SET
        status = EXCLUDED.status,
        last_heartbeat_at = NOW(),
        updated_at = NOW()`,
      [workerId, wsId, action === "complete_capture" ? "PROCESSING" : "ONLINE"]
    )
    .catch(() => {});

  if (action === "heartbeat_and_claim") {
    const claimedRows = await sql.query(
      `WITH candidate AS (
         SELECT j.id
         FROM automation_jobs j
         JOIN automation_runs r ON r.id = j.run_id
         WHERE j.workspace_id = $1
           AND j.job_type = 'MAPS_LOCAL_CAPTURE'
           AND j.status IN ('QUEUED', 'RETRYING')
           AND r.status IN ('QUEUED', 'PROCESSING', 'WAITING_FOR_WORKER')
         ORDER BY j.priority ASC, j.created_at ASC
         LIMIT 1
         FOR UPDATE OF j SKIP LOCKED
       )
       UPDATE automation_jobs aj
       SET status = 'PROCESSING',
           locked_by = $2,
           locked_at = NOW(),
           heartbeat_at = NOW(),
           started_at = COALESCE(aj.started_at, NOW()),
           updated_at = NOW()
       FROM candidate
       WHERE aj.id = candidate.id
       RETURNING aj.*`,
      [wsId, workerId]
    );
    const job = claimedRows?.[0] || null;
    if (job) {
      await logAutomationEvent(sql, {
        workspaceId: wsId,
        runId: job.run_id,
        jobId: job.id,
        eventType: "CLAIMED",
        status: "PROCESSING",
        message: `Local Chrome Worker ${workerId} claimed MAPS_LOCAL_CAPTURE (${job.keyword}).`,
      });
      await recomputeAutomationRunCounters(sql, job.run_id);
    }
    return NextResponse.json({ ok: true, job });
  }

  if (action === "complete_capture") {
    const jobId = String(body.job_id || "").trim();
    const listings: any[] = Array.isArray(body.listings) ? body.listings : [];
    const jobRows = await sql.query(
      "SELECT * FROM automation_jobs WHERE id = $1 AND workspace_id = $2 LIMIT 1",
      [jobId, wsId]
    );
    const job = jobRows?.[0];
    if (!job) {
      return NextResponse.json({ detail: "Job not found in workspace" }, { status: 404 });
    }

    const runRows = await sql.query("SELECT * FROM automation_runs WHERE id = $1 LIMIT 1", [job.run_id]);
    const stages: string[] = Array.isArray(runRows?.[0]?.target_stages)
      ? runRows[0].target_stages
      : DEFAULT_PIPELINE_STAGES;

    const savedLeadIds: number[] = [];
    for (const l of listings.slice(0, 100)) {
      const name = String(l.business_name || l.name || "").trim().slice(0, 180);
      const website = l.website ? String(l.website).trim().slice(0, 240) : null;
      const dom = website ? cleanDomain(website) : null;
      const phone = l.phone ? String(l.phone).trim().slice(0, 80) : null;
      const mapsUrl = l.google_maps_url ? String(l.google_maps_url).trim().slice(0, 800) : null;
      if (!name && !mapsUrl) continue;

      const existing = dom
        ? await sql.query("SELECT id FROM leads WHERE workspace_id = $1 AND domain = $2 LIMIT 1", [wsId, dom]).catch(() => [])
        : [];
      let leadId: number;
      if (existing?.[0]?.id) {
        leadId = Number(existing[0].id);
      } else {
        const ins = await sql.query(
          `INSERT INTO leads (
             workspace_id, business_name, website, domain, phone, search_keyword,
             source, source_url, rating, review_count, automation_run_id, created_at, updated_at
           ) VALUES ($1,$2,$3,$4,$5,$6,'Local Chrome Maps Agent',$7,$8,$9,$10,NOW()::text,NOW()::text)
           RETURNING id`,
          [
            wsId,
            name || dom || "Google Maps Business",
            website,
            dom || null,
            phone,
            job.keyword || "",
            mapsUrl || website,
            l.rating != null ? Number(l.rating) : null,
            l.review_count != null ? Math.round(Number(l.review_count)) : null,
            job.run_id,
          ]
        );
        leadId = Number(ins[0].id);
      }
      savedLeadIds.push(leadId);

      if (stages.includes("CONTACT_ENRICHMENT") || stages.includes("WEBSITE_ANALYSIS")) {
        const nextJobId = `job_${crypto.randomBytes(8).toString("hex")}`;
        await sql
          .query(
            `INSERT INTO automation_jobs (
              id, run_id, workspace_id, user_id, job_type, stage, status, priority,
              max_retries, idempotency_key, lead_id, keyword, requires_local_chrome, payload_json
            ) VALUES ($1,$2,$3,$4,'CONTACT_ENRICHMENT','CONTACT_ENRICHMENT','QUEUED',200,3,$5,$6,$7,FALSE,$8::jsonb)
            ON CONFLICT (workspace_id, idempotency_key) DO NOTHING`,
            [
              nextJobId,
              job.run_id,
              wsId,
              job.user_id,
              `run:${job.run_id}:stage:CONTACT_ENRICHMENT:lead:${leadId}`,
              leadId,
              job.keyword,
              JSON.stringify({ leadId, website, businessName: name, reviews_text: l.reviews_text || "" }),
            ]
          )
          .catch(() => {});
      }
    }

    await sql.query(
      `UPDATE automation_jobs
       SET status = 'COMPLETED',
           result_json = $2::jsonb,
           locked_by = NULL,
           locked_at = NULL,
           completed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [job.id, JSON.stringify({ captured_count: savedLeadIds.length, lead_ids: savedLeadIds })]
    );
    await logAutomationEvent(sql, {
      workspaceId: wsId,
      runId: job.run_id,
      jobId: job.id,
      eventType: "COMPLETED",
      status: "COMPLETED",
      message: `Local Chrome capture saved ${savedLeadIds.length} listing(s) for keyword "${job.keyword}".`,
    });
    const run = await recomputeAutomationRunCounters(sql, job.run_id);
    return NextResponse.json({ ok: true, saved_leads: savedLeadIds.length, run });
  }

  return NextResponse.json({ detail: `Unsupported action "${action}"` }, { status: 400 });
}
