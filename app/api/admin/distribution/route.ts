import { NextResponse } from "next/server";
import crypto from "crypto";
import { verifyWorkspaceToolOrOwnerAccess, getEnrichmentSql } from "@/lib/enrichment-auth";
import { buildEnrichmentWhereSql, normalizeEnrichmentFilterKey } from "@/lib/enrichment-filters";
import {
  distributeLeadsAcrossSenders,
  DistributionLeadInput,
  SenderSlotSpec,
} from "@/lib/lead-distribution";
import { getNeonEmailsSentTodayUtc } from "@/lib/neon-db";

export const dynamic = "force-dynamic";

async function loadOwnerExclusionEmails(
  sql: any,
  workspaceId: number,
  options: { excludeSuppressed: boolean; excludePriorCampaigns: boolean }
): Promise<Set<string>> {
  const excluded = new Set<string>();
  if (options.excludeSuppressed) {
    const supRows = await sql
      .query("SELECT LOWER(TRIM(email)) AS e FROM email_suppressions WHERE workspace_id = $1 AND email IS NOT NULL", [workspaceId])
      .catch(() => []);
    for (const r of supRows) {
      if (r.e) excluded.add(String(r.e));
    }
  }
  if (options.excludePriorCampaigns) {
    const campRows = await sql
      .query(
        `SELECT LOWER(TRIM(email)) AS e
         FROM cold_campaign_recipients
         WHERE workspace_id = $1 AND status IN ('Sent', 'Queued', 'OptedOut')`,
        [workspaceId]
      )
      .catch(() => []);
    for (const r of campRows) {
      if (r.e) excluded.add(String(r.e));
    }
  }
  return excluded;
}

function buildSenderSlotsFromInput(rawSenders: any[], fallbackCount: number): SenderSlotSpec[] {
  if (Array.isArray(rawSenders) && rawSenders.length > 0) {
    return rawSenders.map((s, idx) => ({
      slot: idx + 1,
      label: `Gmail_${idx + 1}`,
      accountId: s.account_id ? Number(s.account_id) : s.id ? Number(s.id) : null,
      senderEmail: s.sender_email ? String(s.sender_email).trim().toLowerCase() : null,
    }));
  }
  const n = Math.max(1, Math.min(500, Math.floor(Number(fallbackCount) || 1)));
  return Array.from({ length: n }, (_, idx) => ({
    slot: idx + 1,
    label: `Gmail_${idx + 1}`,
    accountId: null,
    senderEmail: null,
  }));
}

async function persistDistributedItemsChunked(sql: any, distributionId: string, ownerId: number, assigned: any[]) {
  const CHUNK = 1500;
  for (let i = 0; i < assigned.length; i += CHUNK) {
    const slice = assigned.slice(i, i + CHUNK);
    await sql.query(
      `INSERT INTO lead_distribution_items (
         distribution_id, owner_user_id, sender_slot, sender_label, sender_account_id, sender_email,
         business_name, email, normalized_email, phone, website, original_keyword,
         personalized_subject, personalized_body, review_summary, opportunity_analysis,
         source_urls_json, meta_json
       )
       SELECT
         $1::text, $2::int4,
         r.sender_slot, r.sender_label, r.sender_account_id, r.sender_email,
         r.business_name, r.email, r.normalized_email, r.phone, r.website, r.original_keyword,
         r.personalized_subject, r.personalized_body, r.review_summary, r.opportunity_analysis,
         COALESCE(r.source_urls_json, '{}'::jsonb), COALESCE(r.meta_json, '{}'::jsonb)
       FROM jsonb_to_recordset($3::jsonb) AS r(
         sender_slot INTEGER,
         sender_label TEXT,
         sender_account_id INTEGER,
         sender_email TEXT,
         business_name TEXT,
         email TEXT,
         normalized_email TEXT,
         phone TEXT,
         website TEXT,
         original_keyword TEXT,
         personalized_subject TEXT,
         personalized_body TEXT,
         review_summary TEXT,
         opportunity_analysis TEXT,
         source_urls_json JSONB,
         meta_json JSONB
       )
       ON CONFLICT (distribution_id, normalized_email) DO NOTHING`,
      [distributionId, ownerId, JSON.stringify(slice)]
    );
  }
}

export async function GET(req: Request) {
  try {
    const auth = await verifyWorkspaceToolOrOwnerAccess(req, "lead_distribution", "lead_distribution_studio");
    if (!auth.ok || !auth.ownerUser) {
      return NextResponse.json({ detail: auth.detail || "Forbidden" }, { status: auth.status });
    }

    const sql = getEnrichmentSql();
    const ownerId = Number(auth.ownerUser.id);
    const workspaceId = Number(auth.ownerUser.workspace_id || 1);
    const url = new URL(req.url);
    const distributionId = String(url.searchParams.get("distribution_id") || "").trim();
    const slotFilter = url.searchParams.get("slot") ? Number(url.searchParams.get("slot")) : null;
    const page = Math.max(1, Number(url.searchParams.get("page") || 1));
    const pageSize = Math.max(10, Math.min(200, Number(url.searchParams.get("page_size") || 50)));
    const offset = (page - 1) * pageSize;

    const [gmailAccountsRaw, batches, distributions, signatures] = await Promise.all([
      sql
        .query(
          `SELECT id, sender_email, sender_name, account_name, health_status, daily_limit, is_active, created_at
           FROM email_accounts
           WHERE workspace_id = $1
           ORDER BY is_active DESC, id ASC`,
          [workspaceId]
        )
        .catch(() => []),
      sql
        .query(
          `SELECT id, name, original_filename, status, total_valid_urls, with_email, with_phone, with_website, created_at
           FROM enrichment_batches
           WHERE owner_user_id = $1 AND with_email > 0
           ORDER BY created_at DESC LIMIT 30`,
          [ownerId]
        )
        .catch(() => []),
      sql
        .query(
          `SELECT * FROM lead_distributions
           WHERE owner_user_id = $1
           ORDER BY created_at DESC LIMIT 30`,
          [ownerId]
        )
        .catch(() => []),
      sql
        .query(
          `SELECT id, name, is_default FROM email_signatures WHERE workspace_id = $1 ORDER BY is_default DESC, id DESC`,
          [workspaceId]
        )
        .catch(() => []),
    ]);

    const gmailAccounts = [];
    for (const acc of gmailAccountsRaw) {
      const sentTodayUtc = await getNeonEmailsSentTodayUtc(workspaceId, acc.sender_email);
      const rawHealth = String(acc.health_status || "").toUpperCase();
      const senderHealthLabel =
        rawHealth.includes("REVOKED") || rawHealth.includes("EXPIRED")
          ? "Revoked"
          : acc.is_active === 1 && (rawHealth === "CONNECTED" || rawHealth === "ACTIVE" || !rawHealth)
          ? "Active"
          : "Inactive";
      gmailAccounts.push({
        ...acc,
        sender_health_label: senderHealthLabel,
        sent_today_utc: sentTodayUtc,
      });
    }

    const activeDistId = distributionId || distributions[0]?.id || null;
    let activeDistribution = activeDistId
      ? distributions.find((d: any) => d.id === activeDistId) || null
      : null;
    let previewItems: any[] = [];
    let totalMatching = 0;

    if (activeDistribution) {
      const whereParts = ["distribution_id = $1", "owner_user_id = $2"];
      const vals: any[] = [activeDistribution.id, ownerId];
      if (slotFilter && Number.isFinite(slotFilter)) {
        vals.push(slotFilter);
        whereParts.push(`sender_slot = $${vals.length}`);
      }
      const whereSql = whereParts.join(" AND ");
      const [cntRows, rows] = await Promise.all([
        sql.query(`SELECT COUNT(*)::int AS cnt FROM lead_distribution_items WHERE ${whereSql}`, vals),
        sql.query(
          `SELECT * FROM lead_distribution_items WHERE ${whereSql} ORDER BY sender_slot ASC, id ASC LIMIT $${vals.length + 1} OFFSET $${vals.length + 2}`,
          [...vals, pageSize, offset]
        ),
      ]);
      totalMatching = Number(cntRows[0]?.cnt || 0);
      previewItems = rows;
    }

    return NextResponse.json({
      gmail_accounts: gmailAccounts,
      enrichment_batches: batches,
      distributions,
      signatures,
      active_distribution: activeDistribution,
      items: previewItems,
      pagination: {
        page,
        page_size: pageSize,
        total_matching: totalMatching,
        total_pages: Math.max(1, Math.ceil(totalMatching / pageSize)),
      },
    });
  } catch (err: any) {
    console.error("[Lead Distribution GET]", err);
    return NextResponse.json({ detail: err?.message || "Failed loading Lead Distribution Studio" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const auth = await verifyWorkspaceToolOrOwnerAccess(req, "lead_distribution", "lead_distribution_studio");
    if (!auth.ok || !auth.ownerUser) {
      return NextResponse.json({ detail: auth.detail || "Forbidden" }, { status: auth.status });
    }

    const body = await req.json().catch(() => ({}));
    const sql = getEnrichmentSql();
    const ownerId = Number(auth.ownerUser.id);
    const workspaceId = Number(auth.ownerUser.workspace_id || 1);
    const action = String(body.action || "").trim();

    // 1. Distribute directly from an Enrichment Studio Batch (supports up to 30,000+ rows server-side)
    if (action === "create_from_batch") {
      const batchId = String(body.batch_id || "").trim();
      if (!batchId) return NextResponse.json({ detail: "batch_id is required" }, { status: 400 });

      const batchRows = await sql.query(
        "SELECT * FROM enrichment_batches WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
        [batchId, ownerId]
      );
      if (!batchRows || batchRows.length === 0) {
        return NextResponse.json({ detail: "Enrichment batch not found" }, { status: 404 });
      }
      const batch = batchRows[0];

      const filterKey = normalizeEnrichmentFilterKey(body.filter || "only_email");
      const whereClause = buildEnrichmentWhereSql({
        batchId,
        filterKey: filterKey === "all" ? "only_email" : filterKey,
        statusFilter: "ALL",
      });

      const dbLeads = await sql.query(
        `SELECT business_name, source_business_name, email, normalized_phone, phone, website,
                original_keyword, personalized_subject, personalized_body, review_summary,
                opportunity_analysis, google_maps_url, email_source_url
         FROM enrichment_items
         WHERE ${whereClause.sql} AND has_email = TRUE AND email IS NOT NULL
         ORDER BY id ASC`,
        whereClause.values
      );

      if (!dbLeads || dbLeads.length === 0) {
        return NextResponse.json(
          { detail: "No enriched records with valid emails match the selected filter in this batch." },
          { status: 400 }
        );
      }

      const senders = buildSenderSlotsFromInput(body.senders, body.sender_count || 1);
      const excluded = await loadOwnerExclusionEmails(sql, workspaceId, {
        excludeSuppressed: body.exclude_suppressed !== false,
        excludePriorCampaigns: Boolean(body.exclude_prior_campaigns),
      });

      const formattedInput: DistributionLeadInput[] = dbLeads.map((r: any) => ({
        business_name: r.business_name || r.source_business_name || "",
        email: r.email,
        phone: r.normalized_phone || r.phone || "",
        website: r.website || "",
        original_keyword: r.original_keyword || "",
        personalized_subject: r.personalized_subject || "",
        personalized_body: r.personalized_body || "",
        review_summary: r.review_summary || "",
        opportunity_analysis: r.opportunity_analysis || "",
        google_maps_url: r.google_maps_url || "",
        email_source_url: r.email_source_url || "",
        source_urls_json: {
          ...(r.google_maps_url ? { google_maps_url: r.google_maps_url } : {}),
          ...(r.email_source_url ? { email_source_url: r.email_source_url } : {}),
        },
        meta_json: { batch_id: batchId, filter_key: filterKey },
      }));

      const result = distributeLeadsAcrossSenders(formattedInput, senders, {
        excludedNormalizedEmails: excluded,
        autoFillColdEmailIfMissing: true,
      });

      if (result.assigned.length === 0) {
        return NextResponse.json(
          { detail: "After deduplication and suppression checks, 0 unique deliverable leads remained." },
          { status: 400 }
        );
      }

      const distId = `DST-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
      const distName = String(body.name || `${batch.name} (${senders.length} Gmails)`).trim().slice(0, 180);

      const headerRows = await sql.query(
        `INSERT INTO lead_distributions (
           id, owner_user_id, name, source_batch_id, source_filename,
           total_valid_leads, duplicates_removed, suppressed_skipped,
           sender_count, distribution_strategy, status, sender_assignments_json
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'EQUAL_ROUND_ROBIN','READY',$10::jsonb)
         RETURNING *`,
        [
          distId,
          ownerId,
          distName,
          batchId,
          batch.original_filename || batch.name,
          result.totalValidUnique,
          result.duplicatesRemoved,
          result.suppressedSkipped + result.invalidRemoved,
          senders.length,
          JSON.stringify(result.senderCounts),
        ]
      );

      await persistDistributedItemsChunked(sql, distId, ownerId, result.assigned);

      return NextResponse.json(
        {
          distribution: headerRows[0],
          summary: {
            total_input: result.totalInput,
            total_valid_unique: result.totalValidUnique,
            duplicates_removed: result.duplicatesRemoved,
            invalid_removed: result.invalidRemoved,
            suppressed_skipped: result.suppressedSkipped,
            sender_assignments: result.senderCounts,
          },
        },
        { status: 201 }
      );
    }

    // 2. Direct Uploaded File Distribution (supports single request up to ~5,000 rows OR multi-chunk upload flow)
    if (action === "create_from_rows") {
      const rawRows: DistributionLeadInput[] = Array.isArray(body.rows) ? body.rows : [];
      if (rawRows.length === 0) {
        return NextResponse.json({ detail: "At least one lead row with an email is required." }, { status: 400 });
      }
      const senders = buildSenderSlotsFromInput(body.senders, body.sender_count || 1);
      const excluded = await loadOwnerExclusionEmails(sql, workspaceId, {
        excludeSuppressed: body.exclude_suppressed !== false,
        excludePriorCampaigns: Boolean(body.exclude_prior_campaigns),
      });

      const result = distributeLeadsAcrossSenders(rawRows, senders, {
        excludedNormalizedEmails: excluded,
        autoFillColdEmailIfMissing: true,
      });

      if (result.assigned.length === 0) {
        return NextResponse.json(
          { detail: "No valid unique email leads found after deduplication & suppression checks." },
          { status: 400 }
        );
      }

      const distId = `DST-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
      const distName = String(body.name || `Lead Distribution (${senders.length} Gmails)`).trim().slice(0, 180);
      const sourceFilename = String(body.source_filename || "uploaded_leads.xlsx").trim().slice(0, 240);

      const headerRows = await sql.query(
        `INSERT INTO lead_distributions (
           id, owner_user_id, name, source_batch_id, source_filename,
           total_valid_leads, duplicates_removed, suppressed_skipped,
           sender_count, distribution_strategy, status, sender_assignments_json
         ) VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,$8,'EQUAL_ROUND_ROBIN','READY',$9::jsonb)
         RETURNING *`,
        [
          distId,
          ownerId,
          distName,
          sourceFilename,
          result.totalValidUnique,
          result.duplicatesRemoved,
          result.suppressedSkipped + result.invalidRemoved,
          senders.length,
          JSON.stringify(result.senderCounts),
        ]
      );

      await persistDistributedItemsChunked(sql, distId, ownerId, result.assigned);

      return NextResponse.json(
        {
          distribution: headerRows[0],
          summary: {
            total_input: result.totalInput,
            total_valid_unique: result.totalValidUnique,
            duplicates_removed: result.duplicatesRemoved,
            invalid_removed: result.invalidRemoved,
            suppressed_skipped: result.suppressedSkipped,
            sender_assignments: result.senderCounts,
          },
        },
        { status: 201 }
      );
    }

    // 3. Hand off Distributed Buckets into Cold Email Campaign Studio (DRAFT state ONLY — never auto-sends!)
    if (action === "handoff_to_cold_email") {
      const distId = String(body.distribution_id || "").trim();
      if (!distId) return NextResponse.json({ detail: "distribution_id is required" }, { status: 400 });

      const distRows = await sql.query(
        "SELECT * FROM lead_distributions WHERE id = $1 AND owner_user_id = $2 LIMIT 1",
        [distId, ownerId]
      );
      if (!distRows || distRows.length === 0) {
        return NextResponse.json({ detail: "Distribution batch not found" }, { status: 404 });
      }
      const dist = distRows[0];
      const signatureId = body.signature_id ? Number(body.signature_id) : null;
      const dailyLimit = Math.max(1, Math.min(500, Math.floor(Number(body.daily_limit) || 10)));
      const targetSlot = body.slot ? Number(body.slot) : null;

      const assignments: any[] = Array.isArray(dist.sender_assignments_json) ? dist.sender_assignments_json : [];
      const slotsToCreate = targetSlot
        ? assignments.filter((a) => Number(a.slot) === targetSlot)
        : assignments;

      if (slotsToCreate.length === 0) {
        return NextResponse.json({ detail: "No sender assignments found in this distribution" }, { status: 400 });
      }

      const createdCampaigns: any[] = [];
      for (const assign of slotsToCreate) {
        const items = await sql.query(
          `SELECT * FROM lead_distribution_items
           WHERE distribution_id = $1 AND owner_user_id = $2 AND sender_slot = $3
           ORDER BY id ASC`,
          [distId, ownerId, Number(assign.slot)]
        );
        if (!items || items.length === 0) continue;

        const campName = `${dist.name} — ${assign.label}${assign.senderEmail ? ` (${assign.senderEmail})` : ""}`.slice(0, 180);
        const created = await sql.query(
          `INSERT INTO cold_campaigns (
             workspace_id, user_id, name, status, sender_account_id, signature_id,
             timing_mode, fixed_delay_minutes, random_min_minutes, random_max_minutes,
             total_recipients, daily_limit, source_distribution_id, source_sender_slot
           ) VALUES ($1,$2,$3,'DRAFT',$4,$5,'RANDOM',4,6,8,$6,$7,$8,$9)
           RETURNING *`,
          [
            workspaceId,
            ownerId,
            campName,
            assign.accountId ? Number(assign.accountId) : null,
            signatureId,
            items.length,
            dailyLimit,
            distId,
            Number(assign.slot),
          ]
        );
        const campaign = created[0];

        const CHUNK = 1000;
        for (let i = 0; i < items.length; i += CHUNK) {
          const slice = items.slice(i, i + CHUNK).map((it: any) => ({
            email: it.email,
            name: it.business_name || null,
            subject: it.personalized_subject || `Quick question for ${it.business_name || "your team"}`,
            message: it.personalized_body || "",
            signature_id: signatureId,
            status: "Ready",
            selected: true,
            idempotency_key: `cold-${campaign.id}-${crypto.randomBytes(6).toString("hex")}`,
            business_name: it.business_name || null,
            phone: it.phone || null,
            website: it.website || null,
            original_keyword: it.original_keyword || null,
            review_summary: it.review_summary || null,
            opportunity_analysis: it.opportunity_analysis || null,
            source_urls_json: it.source_urls_json || {},
          }));

          await sql.query(
            `INSERT INTO cold_campaign_recipients (
               campaign_id, workspace_id, email, name, subject, message, signature_id,
               status, selected, idempotency_key, business_name, phone, website,
               original_keyword, review_summary, opportunity_analysis, source_urls_json
             )
             SELECT
               $1::int4, $2::int4, r.email, r.name, r.subject, r.message, r.signature_id,
               r.status, r.selected, r.idempotency_key, r.business_name, r.phone, r.website,
               r.original_keyword, r.review_summary, r.opportunity_analysis, COALESCE(r.source_urls_json, '{}'::jsonb)
             FROM jsonb_to_recordset($3::jsonb) AS r(
               email TEXT, name TEXT, subject TEXT, message TEXT, signature_id INTEGER,
               status TEXT, selected BOOLEAN, idempotency_key TEXT,
               business_name TEXT, phone TEXT, website TEXT, original_keyword TEXT,
               review_summary TEXT, opportunity_analysis TEXT, source_urls_json JSONB
             )`,
            [campaign.id, workspaceId, JSON.stringify(slice)]
          );
        }

        createdCampaigns.push({
          ...campaign,
          sender_label: assign.label,
          sender_email: assign.senderEmail || null,
        });
      }

      return NextResponse.json({
        created_count: createdCampaigns.length,
        campaigns: createdCampaigns,
        message: `Created ${createdCampaigns.length} DRAFT Cold Email campaign(s). Review messages, signatures & daily caps inside Cold Email Studio before sending.`,
      });
    }

    // 4. Delete Distribution
    if (action === "delete_distribution") {
      const distId = String(body.distribution_id || "").trim();
      if (!distId) return NextResponse.json({ detail: "distribution_id required" }, { status: 400 });
      await sql.query(
        "DELETE FROM lead_distributions WHERE id = $1 AND owner_user_id = $2",
        [distId, ownerId]
      );
      return NextResponse.json({ deleted: true, distribution_id: distId });
    }

    return NextResponse.json({ detail: `Unsupported action "${action}"` }, { status: 400 });
  } catch (err: any) {
    console.error("[Lead Distribution POST]", err);
    return NextResponse.json({ detail: err?.message || "Failed distribution operation" }, { status: 500 });
  }
}
