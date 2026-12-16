import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { verifyWorkspaceToolOrOwnerAccess } from "@/lib/enrichment-auth";
import { parseSpreadsheetIdFromUrl, loadOrCreateMailMergeConfig } from "@/lib/google-sheets-mail-merge";
import {
  computeBigramJaccard,
  sha256Text,
} from "@/lib/evidence-personalization";
import {
  MAPPABLE_MAIL_MERGE_FIELDS,
  approveAndImportSingleDailyItem,
  buildDailyMailMergeWorkspacePayload,
  extractSourceRecordsToDailyQueue,
  getDefaultColumnMapping,
  getImportedTodayPktCount,
  getKarachiDateParts,
  inspectAndVerifySheetConnection,
  loadOrCreateDailySchedule,
  logDailyAudit,
  prepareNextOneByOneItem,
  resolveDailyQuotaForPktDate,
} from "@/lib/daily-mail-merge";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

export async function GET(req: Request) {
  noStore();
  const auth = await verifyWorkspaceToolOrOwnerAccess(
    req,
    "daily_mail_merge_manager",
    "daily_mail_merge_manager"
  );
  if (!auth.ok || !auth.ownerUser) {
    return NextResponse.json({ detail: auth.detail || "Forbidden" }, { status: auth.status });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Neon PostgreSQL is not configured" }, { status: 500 });
  }

  const sql = getNeonSql()!;
  const workspaceId = Number(auth.ownerUser.workspace_id || 5);
  const ownerId = Number(auth.ownerUser.id);
  const url = new URL(req.url);
  const inspectItemId = Number(url.searchParams.get("item_id") || 0);

  const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
  let inspectedItem = null;
  if (inspectItemId > 0) {
    const rows = await sql.query(
      "SELECT * FROM daily_mail_merge_items WHERE id = $1 AND workspace_id = $2 LIMIT 1",
      [inspectItemId, workspaceId]
    );
    inspectedItem = rows?.[0] || null;
  }

  return NextResponse.json({
    ...payload,
    inspected_item: inspectedItem,
    is_master_owner: auth.isMasterOwner,
  });
}

export async function POST(req: Request) {
  noStore();
  const auth = await verifyWorkspaceToolOrOwnerAccess(
    req,
    "daily_mail_merge_manager",
    "daily_mail_merge_manager"
  );
  if (!auth.ok || !auth.ownerUser) {
    return NextResponse.json({ detail: auth.detail || "Forbidden" }, { status: auth.status });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Neon PostgreSQL is not configured" }, { status: 500 });
  }

  const sql = getNeonSql()!;
  const workspaceId = Number(auth.ownerUser.workspace_id || 5);
  const ownerId = Number(auth.ownerUser.id);
  const actorLabel = String(auth.ownerUser.email || auth.ownerUser.username || `user_${ownerId}`);

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").trim().toLowerCase();
  if (!action) {
    return NextResponse.json({ detail: "action is required" }, { status: 400 });
  }

  let schedule = await loadOrCreateDailySchedule(sql, workspaceId, ownerId);
  let cfgRow = await loadOrCreateMailMergeConfig(sql, workspaceId, ownerId);

  try {
    if (action === "save_config") {
      const spreadsheetUrl =
        body.spreadsheet_url !== undefined
          ? String(body.spreadsheet_url || "").trim()
          : schedule.spreadsheet_url || "";
      const spreadsheetId = spreadsheetUrl
        ? parseSpreadsheetIdFromUrl(spreadsheetUrl) || schedule.spreadsheet_id || null
        : body.spreadsheet_id !== undefined
        ? String(body.spreadsheet_id || "").trim() || null
        : schedule.spreadsheet_id || null;
      const sheetName =
        body.sheet_name !== undefined
          ? String(body.sheet_name || "Sheet1").trim() || "Sheet1"
          : schedule.sheet_name || "Sheet1";

      const mode = String(body.schedule_mode || schedule.schedule_mode || "MANUAL_DAILY").toUpperCase();
      const validMode = ["MANUAL_DAILY", "DATE_RANGE", "WEEKLY_SCHEDULE"].includes(mode)
        ? mode
        : "MANUAL_DAILY";
      const manualDailyLimit = Math.max(
        1,
        Math.min(2000, Number(body.manual_daily_limit ?? schedule.manual_daily_limit ?? 5))
      );
      const weeklyStartDate = String(
        body.weekly_start_date ?? schedule.weekly_start_date ?? getKarachiDateParts().pktDate
      ).slice(0, 16);
      const weeklyLengthDays = Math.max(
        1,
        Math.min(31, Number(body.weekly_length_days ?? schedule.weekly_length_days ?? 7))
      );

      const rawWeeks = Array.isArray(body.weekly_rules)
        ? body.weekly_rules
        : Array.isArray(schedule.weekly_rules_json)
        ? schedule.weekly_rules_json
        : [];
      const cleanWeeks = rawWeeks
        .map((w: any, idx: number) => ({
          week: Math.max(1, Number(w.week || idx + 1)),
          daily_limit: Math.max(0, Math.min(2000, Number(w.daily_limit ?? 5))),
        }))
        .sort((a: any, b: any) => a.week - b.week);

      const rawRanges = Array.isArray(body.date_ranges)
        ? body.date_ranges
        : Array.isArray(schedule.date_ranges_json)
        ? schedule.date_ranges_json
        : [];
      const cleanRanges = rawRanges
        .filter((r: any) => r && r.start_date && r.end_date)
        .map((r: any, idx: number) => ({
          id: String(r.id || `range-${idx + 1}`),
          label: String(r.label || `${r.start_date} to ${r.end_date}`),
          start_date: String(r.start_date).slice(0, 10),
          end_date: String(r.end_date).slice(0, 10),
          daily_limit: Math.max(0, Math.min(2000, Number(r.daily_limit ?? 5))),
        }));

      const nextSourceType = body.source_type
        ? String(body.source_type).toUpperCase()
        : schedule.source_type || "ENRICHMENT_BATCH";
      const nextSourceBatchId =
        body.source_batch_id !== undefined
          ? body.source_batch_id
            ? String(body.source_batch_id)
            : null
          : schedule.source_batch_id;
      const nextSourceName =
        body.source_name !== undefined
          ? body.source_name
            ? String(body.source_name)
            : null
          : schedule.source_name;

      const columnMapping =
        body.column_mapping && typeof body.column_mapping === "object"
          ? { ...getDefaultColumnMapping(), ...schedule.column_mapping_json, ...body.column_mapping }
          : schedule.column_mapping_json || getDefaultColumnMapping();

      await sql.query(
        `UPDATE daily_mail_merge_schedules
         SET source_type = $2,
             source_batch_id = $3,
             source_name = $4,
             spreadsheet_url = $5,
             spreadsheet_id = $6,
             sheet_name = $7,
             schedule_mode = $8,
             manual_daily_limit = $9,
             weekly_start_date = $10,
             weekly_length_days = $11,
             weekly_rules_json = $12::jsonb,
             date_ranges_json = $13::jsonb,
             column_mapping_json = $14::jsonb,
             updated_at = NOW()
         WHERE id = $1`,
        [
          schedule.id,
          nextSourceType,
          nextSourceBatchId,
          nextSourceName,
          spreadsheetUrl || null,
          spreadsheetId,
          sheetName,
          validMode,
          manualDailyLimit,
          weeklyStartDate,
          weeklyLengthDays,
          JSON.stringify(cleanWeeks),
          JSON.stringify(cleanRanges),
          JSON.stringify(columnMapping),
        ]
      );

      // Sync shared sheet fields with existing Main Google Sheets Mail Merge config safely
      if (cfgRow?.id && (spreadsheetUrl || body.chrome_profile_label !== undefined || sheetName)) {
        await sql
          .query(
            `UPDATE google_sheets_mail_merge_configs
             SET spreadsheet_url = COALESCE(NULLIF($2::text, ''), spreadsheet_url),
                 spreadsheet_id = COALESCE(NULLIF($3::text, ''), spreadsheet_id),
                 sheet_name = COALESCE(NULLIF($4::text, ''), sheet_name),
                 chrome_profile_label = CASE WHEN $5::text IS NOT NULL THEN $5::text ELSE chrome_profile_label END,
                 daily_limit = $6,
                 schedule_mode = CASE WHEN $7::text = 'WEEKLY_SCHEDULE' THEN 'WEEKLY_RAMP' ELSE 'MANUAL' END,
                 updated_at = NOW()
             WHERE id = $1`,
            [
              cfgRow.id,
              spreadsheetUrl,
              spreadsheetId || "",
              sheetName,
              body.chrome_profile_label !== undefined ? String(body.chrome_profile_label || "") : null,
              manualDailyLimit,
              validMode,
            ]
          )
          .catch(() => {});
      }

      await logDailyAudit(sql, {
        scheduleId: schedule.id,
        workspaceId,
        actorUserId: ownerId,
        actorLabel,
        action: "CONFIG_UPDATED",
        detail: `Mode=${validMode}, manual=${manualDailyLimit}/day, sheet="${sheetName}"`,
      });

      const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
      return NextResponse.json({ ok: true, payload });
    }

    if (action === "inspect_sheet" || action === "test_sheet_write") {
      const inspection = await inspectAndVerifySheetConnection(sql, schedule, cfgRow, {
        spreadsheetUrlOrId: body.spreadsheet_url || body.spreadsheet_id,
        sheetName: body.sheet_name,
        testWrite: action === "test_sheet_write" || Boolean(body.test_write),
      });

      await logDailyAudit(sql, {
        scheduleId: schedule.id,
        workspaceId,
        actorUserId: ownerId,
        actorLabel,
        action: action === "test_sheet_write" ? "SHEET_WRITE_VERIFIED" : "SHEET_CONNECTED_VERIFIED",
        detail: inspection.message,
        meta: {
          spreadsheet_id: inspection.spreadsheet_id,
          sheet_name: inspection.selected_worksheet,
          existing_rows: inspection.existing_row_count,
          write_verified: inspection.write_verified,
        },
      });

      const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
      return NextResponse.json({ ok: true, inspection, payload });
    }

    if (action === "save_column_mapping") {
      const incoming = body.column_mapping && typeof body.column_mapping === "object" ? body.column_mapping : {};
      const merged = { ...getDefaultColumnMapping(), ...incoming };
      for (const reqField of MAPPABLE_MAIL_MERGE_FIELDS.filter((f) => f.required)) {
        if (!String(merged[reqField.key] || "").trim()) {
          return NextResponse.json(
            { detail: `Column mapping for required field "${reqField.label}" cannot be empty.` },
            { status: 400 }
          );
        }
      }
      await sql.query(
        `UPDATE daily_mail_merge_schedules SET column_mapping_json = $2::jsonb, updated_at = NOW() WHERE id = $1`,
        [schedule.id, JSON.stringify(merged)]
      );
      await logDailyAudit(sql, {
        scheduleId: schedule.id,
        workspaceId,
        actorUserId: ownerId,
        actorLabel,
        action: "COLUMN_MAPPING_UPDATED",
        detail: "Saved Google Sheets column mapping configuration.",
      });
      const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
      return NextResponse.json({ ok: true, payload });
    }

    if (action === "import_source") {
      const sourceType = String(body.source_type || "ENRICHMENT_BATCH").toUpperCase() as any;
      if (!["ENRICHMENT_BATCH", "DISTRIBUTOR", "SAVED_LEADS", "MAIN_POOL", "FILE_ROWS"].includes(sourceType)) {
        return NextResponse.json({ detail: "Invalid source_type" }, { status: 400 });
      }
      const res = await extractSourceRecordsToDailyQueue(sql, {
        schedule,
        workspaceId,
        ownerId,
        sourceType,
        sourceBatchId: body.source_batch_id ? String(body.source_batch_id) : undefined,
        sourceName: body.source_name ? String(body.source_name) : undefined,
        rows: Array.isArray(body.rows) ? body.rows : undefined,
        limit: Number(body.limit || 250),
      });

      await logDailyAudit(sql, {
        scheduleId: schedule.id,
        workspaceId,
        actorUserId: ownerId,
        actorLabel,
        action: "SOURCE_IMPORTED",
        detail: `Source ${sourceType} (${res.source_label}): inserted ${res.extracted_eligible}, duplicates skipped ${res.duplicates_detected}, suppressed ${res.suppressed_skipped}, invalid skipped ${res.invalid_skipped}`,
        meta: res,
      });

      // Automatically prepare the very first record if no item is waiting in READY_FOR_REVIEW
      let prepared: any = null;
      if (body.prepare_first !== false && res.extracted_eligible > 0) {
        const readyCheck = await sql.query(
          `SELECT COUNT(*)::int AS cnt FROM daily_mail_merge_items WHERE workspace_id = $1 AND review_status = 'READY_FOR_REVIEW'`,
          [workspaceId]
        );
        if (Number(readyCheck?.[0]?.cnt || 0) === 0) {
          schedule = await loadOrCreateDailySchedule(sql, workspaceId, ownerId);
          prepared = await prepareNextOneByOneItem(sql, {
            schedule,
            workspaceId,
            skipLiveHttp: Boolean(body.skip_live_http),
            allowAiPolish: body.allow_ai_polish !== false,
          }).catch(() => null);
        }
      }

      const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
      return NextResponse.json({ ok: true, import_summary: res, prepared, payload });
    }

    if (action === "prepare_next") {
      const prepared = await prepareNextOneByOneItem(sql, {
        schedule,
        workspaceId,
        targetItemId: body.item_id ? Number(body.item_id) : undefined,
        skipLiveHttp: Boolean(body.skip_live_http),
        allowAiPolish: body.allow_ai_polish !== false,
        regenerationCount: Number(body.regeneration_count || 0),
      });
      if (prepared?.item) {
        await logDailyAudit(sql, {
          scheduleId: schedule.id,
          itemId: prepared.item.id,
          workspaceId,
          actorUserId: ownerId,
          actorLabel,
          action: "ITEM_PREPARED_FOR_REVIEW",
          status: prepared.item.review_status === "READY_FOR_REVIEW" ? "SUCCESS" : "WARNING",
          detail: `${prepared.item.business_name || prepared.item.recipient_email} -> ${prepared.item.review_status}`,
        });
      }
      const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
      return NextResponse.json({ ok: true, prepared, payload });
    }

    if (action === "prepare_quota_batch") {
      const importedToday = await getImportedTodayPktCount(sql, workspaceId, schedule);
      const { pktDate } = getKarachiDateParts();
      const quotaInfo = resolveDailyQuotaForPktDate(schedule, pktDate);
      const remaining = Math.max(0, quotaInfo.target_limit - importedToday);
      const maxToPrepare = Math.max(
        1,
        Math.min(15, Number(body.count || remaining || 5))
      );

      const preparedItems: any[] = [];
      for (let i = 0; i < maxToPrepare; i++) {
        const res = await prepareNextOneByOneItem(sql, {
          schedule,
          workspaceId,
          skipLiveHttp: Boolean(body.skip_live_http),
          allowAiPolish: body.allow_ai_polish !== false,
        });
        if (!res.item) break;
        preparedItems.push({
          id: res.item.id,
          business_name: res.item.business_name,
          review_status: res.item.review_status,
        });
      }

      await logDailyAudit(sql, {
        scheduleId: schedule.id,
        workspaceId,
        actorUserId: ownerId,
        actorLabel,
        action: "QUOTA_BATCH_PREPARED",
        detail: `Prepared ${preparedItems.length} item(s) for manual Owner review (never auto-imported without approval).`,
      });

      const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
      return NextResponse.json({ ok: true, prepared_count: preparedItems.length, prepared_items: preparedItems, payload });
    }

    if (action === "approve_and_import" || action === "retry_import") {
      const itemId = Number(body.item_id || 0);
      if (!itemId) {
        return NextResponse.json({ detail: "item_id is required" }, { status: 400 });
      }
      const allowQuotaOverride =
        Boolean(body.allow_quota_override) ||
        (schedule.today_override_date === getKarachiDateParts().pktDate && schedule.today_override_limit != null);

      const importResult = await approveAndImportSingleDailyItem(sql, {
        schedule,
        cfgRow,
        workspaceId,
        actorUserId: ownerId,
        itemId,
        allowQuotaOverride,
        retryOnly: action === "retry_import",
      });

      // Optionally pre-stage next record into READY_FOR_REVIEW if quota remains
      let nextPrepared: any = null;
      if (body.prepare_next !== false) {
        const readyCheck = await sql.query(
          `SELECT COUNT(*)::int AS cnt FROM daily_mail_merge_items WHERE workspace_id = $1 AND review_status = 'READY_FOR_REVIEW'`,
          [workspaceId]
        );
        if (Number(readyCheck?.[0]?.cnt || 0) === 0) {
          const importedNow = await getImportedTodayPktCount(sql, workspaceId, schedule);
          const quotaToday = resolveDailyQuotaForPktDate(schedule, getKarachiDateParts().pktDate);
          if (importedNow < quotaToday.target_limit || allowQuotaOverride) {
            nextPrepared = await prepareNextOneByOneItem(sql, {
              schedule,
              workspaceId,
              skipLiveHttp: Boolean(body.skip_live_http),
              allowAiPolish: body.allow_ai_polish !== false,
            }).catch(() => null);
          }
        }
      }

      const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
      return NextResponse.json({ ok: true, import_result: importResult, next_prepared: nextPrepared, payload });
    }

    if (action === "edit_item") {
      const itemId = Number(body.item_id || 0);
      const subject = String(body.subject_line || "").trim();
      const emailBody = String(body.email_body || "").trim();
      if (!itemId || !subject || !emailBody) {
        return NextResponse.json({ detail: "item_id, subject_line, and email_body are required." }, { status: 400 });
      }

      const existingRows = await sql.query(
        "SELECT * FROM daily_mail_merge_items WHERE id = $1 AND workspace_id = $2 LIMIT 1",
        [itemId, workspaceId]
      );
      const item = existingRows?.[0];
      if (!item) return NextResponse.json({ detail: "Record not found" }, { status: 404 });
      if (item.import_status === "IMPORTED") {
        return NextResponse.json(
          { detail: "Imported Google Sheet rows are locked and cannot be modified." },
          { status: 409 }
        );
      }

      const bodyFp = sha256Text(emailBody);
      const subjFp = sha256Text(subject);
      const otherRows = await sql.query(
        `SELECT id, subject_line, email_body, email_fingerprint
         FROM daily_mail_merge_items
         WHERE workspace_id = $1 AND id != $2 AND email_body IS NOT NULL
         ORDER BY id DESC LIMIT 120`,
        [workspaceId, itemId]
      );

      let maxSim = 0;
      for (const other of otherRows || []) {
        if (other.email_fingerprint === bodyFp) {
          return NextResponse.json(
            {
              detail:
                "Exact duplicate email text already exists for another recipient in this workspace. Customize the draft further.",
            },
            { status: 409 }
          );
        }
        const sim = computeBigramJaccard(emailBody, String(other.email_body || ""));
        if (sim > maxSim) maxSim = sim;
      }

      const uniquenessStatus = maxSim >= 0.72 ? "NEAR_DUPLICATE_WARNING" : maxSim >= 0.3 ? "LOW_SIMILARITY" : "UNIQUE";
      const prevExpl = item.explanation_json && typeof item.explanation_json === "object" ? item.explanation_json : {};
      const nextExpl = {
        ...prevExpl,
        personalization_quality:
          uniquenessStatus === "NEAR_DUPLICATE_WARNING"
            ? `Manual Owner edit saved, lekin similarity ${(maxSim * 100).toFixed(0)}% hai — mazeed customize karna behtar hoga.`
            : `Manual Owner edit verified: unique draft (max similarity ${(maxSim * 100).toFixed(0)}%).`,
      };

      await sql.query(
        `UPDATE daily_mail_merge_items
         SET subject_line = $2,
             email_body = $3,
             subject_fingerprint = $4,
             email_fingerprint = $5,
             similarity_score = $6,
             uniqueness_status = $7,
             explanation_json = $8::jsonb,
             review_status = CASE WHEN review_status IN ('NEEDS_EVIDENCE', 'DUPLICATE_DETECTED', 'SKIPPED') THEN 'READY_FOR_REVIEW' ELSE review_status END,
             edited_by_user_id = $9,
             edited_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [
          itemId,
          subject,
          emailBody,
          subjFp,
          bodyFp,
          maxSim,
          uniquenessStatus,
          JSON.stringify(nextExpl),
          ownerId,
        ]
      );

      await logDailyAudit(sql, {
        scheduleId: schedule.id,
        itemId,
        workspaceId,
        actorUserId: ownerId,
        actorLabel,
        action: "ITEM_EDITED",
        detail: `Updated subject & email body for ${item.business_name || item.recipient_email} (similarity=${(maxSim * 100).toFixed(1)}%).`,
      });

      const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
      return NextResponse.json({ ok: true, payload });
    }

    if (action === "regenerate_item") {
      const itemId = Number(body.item_id || 0);
      if (!itemId) return NextResponse.json({ detail: "item_id is required" }, { status: 400 });

      const rows = await sql.query(
        "SELECT id, explanation_json, regeneration_count FROM daily_mail_merge_items WHERE id = $1 AND workspace_id = $2 LIMIT 1",
        [itemId, workspaceId]
      ).catch(() =>
        sql.query(
          "SELECT id, explanation_json FROM daily_mail_merge_items WHERE id = $1 AND workspace_id = $2 LIMIT 1",
          [itemId, workspaceId]
        )
      );
      if (!rows?.length) return NextResponse.json({ detail: "Record not found" }, { status: 404 });

      const prevCount = Number(
        rows[0].regeneration_count ??
          rows[0].explanation_json?.regeneration_count ??
          body.regeneration_count ??
          0
      );
      const nextRegen = prevCount + 1;

      const prepared = await prepareNextOneByOneItem(sql, {
        schedule,
        workspaceId,
        targetItemId: itemId,
        regenerationCount: nextRegen,
        skipLiveHttp: Boolean(body.skip_live_http),
        allowAiPolish: body.allow_ai_polish !== false,
      });

      if (prepared?.item) {
        const mergedExpl = {
          ...(prepared.item.explanation_json || {}),
          regeneration_count: nextRegen,
        };
        await sql
          .query(
            `UPDATE daily_mail_merge_items SET explanation_json = $2::jsonb, updated_at = NOW() WHERE id = $1`,
            [itemId, JSON.stringify(mergedExpl)]
          )
          .catch(() => {});
      }

      await logDailyAudit(sql, {
        scheduleId: schedule.id,
        itemId,
        workspaceId,
        actorUserId: ownerId,
        actorLabel,
        action: "ITEM_REGENERATED",
        detail: `Regenerated fresh unique email draft (attempt #${nextRegen}).`,
      });

      const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
      return NextResponse.json({ ok: true, prepared, payload });
    }

    if (action === "reject_item" || action === "skip_item" || action === "requeue_item") {
      const itemId = Number(body.item_id || 0);
      if (!itemId) return NextResponse.json({ detail: "item_id is required" }, { status: 400 });

      const rows = await sql.query(
        "SELECT id, business_name, recipient_email, import_status FROM daily_mail_merge_items WHERE id = $1 AND workspace_id = $2 LIMIT 1",
        [itemId, workspaceId]
      );
      const item = rows?.[0];
      if (!item) return NextResponse.json({ detail: "Record not found" }, { status: 404 });
      if (item.import_status === "IMPORTED") {
        return NextResponse.json({ detail: "Cannot reject or skip an already imported Sheet record." }, { status: 409 });
      }

      const nextStatus =
        action === "reject_item"
          ? "REJECTED"
          : action === "skip_item"
          ? "SKIPPED"
          : "PENDING_EXTRACT";

      await sql.query(
        `UPDATE daily_mail_merge_items
         SET review_status = $2,
             duplicate_reason = COALESCE(NULLIF($3, ''), duplicate_reason),
             reviewed_by_user_id = $4,
             reviewed_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [itemId, nextStatus, String(body.reason || "").trim(), ownerId]
      );

      await logDailyAudit(sql, {
        scheduleId: schedule.id,
        itemId,
        workspaceId,
        actorUserId: ownerId,
        actorLabel,
        action:
          action === "reject_item"
            ? "ITEM_REJECTED"
            : action === "skip_item"
            ? "ITEM_SKIPPED"
            : "ITEM_REQUEUED",
        detail: `${item.business_name || item.recipient_email} marked ${nextStatus}${body.reason ? `: ${body.reason}` : ""}`,
      });

      if ((action === "reject_item" || action === "skip_item") && body.prepare_next !== false) {
        const readyCheck = await sql.query(
          `SELECT COUNT(*)::int AS cnt FROM daily_mail_merge_items WHERE workspace_id = $1 AND review_status = 'READY_FOR_REVIEW'`,
          [workspaceId]
        );
        if (Number(readyCheck?.[0]?.cnt || 0) === 0) {
          await prepareNextOneByOneItem(sql, {
            schedule,
            workspaceId,
            skipLiveHttp: Boolean(body.skip_live_http),
            allowAiPolish: body.allow_ai_polish !== false,
          }).catch(() => null);
        }
      }

      const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
      return NextResponse.json({ ok: true, payload });
    }

    if (action === "schedule_control") {
      const cmd = String(body.command || "").toUpperCase();
      const statusMap: Record<string, string> = {
        START: "ACTIVE",
        RESUME: "ACTIVE",
        PAUSE: "PAUSED",
        STOP: "STOPPED",
      };
      const nextState = statusMap[cmd];
      if (!nextState) {
        return NextResponse.json({ detail: "Invalid command (expected START, PAUSE, RESUME, STOP)" }, { status: 400 });
      }

      await sql.query(
        `UPDATE daily_mail_merge_schedules SET schedule_status = $2, updated_at = NOW() WHERE id = $1`,
        [schedule.id, nextState]
      );
      await logDailyAudit(sql, {
        scheduleId: schedule.id,
        workspaceId,
        actorUserId: ownerId,
        actorLabel,
        action: `SCHEDULE_${nextState}`,
        detail: `Schedule status changed to ${nextState}.`,
      });

      if (nextState === "ACTIVE") {
        const readyCheck = await sql.query(
          `SELECT COUNT(*)::int AS cnt FROM daily_mail_merge_items WHERE workspace_id = $1 AND review_status = 'READY_FOR_REVIEW'`,
          [workspaceId]
        );
        if (Number(readyCheck?.[0]?.cnt || 0) === 0) {
          schedule = await loadOrCreateDailySchedule(sql, workspaceId, ownerId);
          await prepareNextOneByOneItem(sql, {
            schedule,
            workspaceId,
            skipLiveHttp: Boolean(body.skip_live_http),
            allowAiPolish: body.allow_ai_polish !== false,
          }).catch(() => null);
        }
      }

      const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
      return NextResponse.json({ ok: true, payload });
    }

    if (action === "override_today_quota") {
      const { pktDate } = getKarachiDateParts();
      if (body.clear) {
        await sql.query(
          `UPDATE daily_mail_merge_schedules
           SET today_override_limit = NULL, today_override_date = NULL, today_override_reason = NULL, updated_at = NOW()
           WHERE id = $1`,
          [schedule.id]
        );
        await logDailyAudit(sql, {
          scheduleId: schedule.id,
          workspaceId,
          actorUserId: ownerId,
          actorLabel,
          action: "TODAY_OVERRIDE_CLEARED",
          detail: `Cleared manual today quota override for PKT ${pktDate}.`,
        });
      } else {
        const limitVal = Math.max(0, Math.min(2000, Number(body.limit ?? 5)));
        const reason = String(body.reason || "Owner manual today override").trim();
        await sql.query(
          `UPDATE daily_mail_merge_schedules
           SET today_override_limit = $2, today_override_date = $3, today_override_reason = $4, updated_at = NOW()
           WHERE id = $1`,
          [schedule.id, limitVal, pktDate, reason]
        );
        await logDailyAudit(sql, {
          scheduleId: schedule.id,
          workspaceId,
          actorUserId: ownerId,
          actorLabel,
          action: "TODAY_OVERRIDE_SET",
          detail: `Set today's PKT (${pktDate}) quota override to ${limitVal}: ${reason}`,
        });
      }
      const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
      return NextResponse.json({ ok: true, payload });
    }

    if (action === "reset_today_counters") {
      const { pktDate } = getKarachiDateParts();
      await sql.query(
        `UPDATE daily_mail_merge_schedules
         SET today_counter_reset_date = $2,
             today_counter_reset_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [schedule.id, pktDate]
      );
      await logDailyAudit(sql, {
        scheduleId: schedule.id,
        workspaceId,
        actorUserId: ownerId,
        actorLabel,
        action: "TODAY_COUNTERS_RESET",
        detail: `Reset today's PKT quota counter baseline only (${pktDate}); all imported Sheet records and historical logs preserved.`,
      });
      const payload = await buildDailyMailMergeWorkspacePayload(sql, workspaceId, ownerId);
      return NextResponse.json({ ok: true, payload });
    }

    return NextResponse.json({ detail: `Unsupported action: ${action}` }, { status: 400 });
  } catch (err: any) {
    console.error("[Daily Mail Merge API POST Error]", err);
    return NextResponse.json({ detail: err?.message || "Operation failed" }, { status: 400 });
  }
}
