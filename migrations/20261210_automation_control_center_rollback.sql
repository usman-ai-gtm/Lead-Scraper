-- ============================================================================
-- USMAN AI GTM — Rollback for 20261210_automation_control_center.sql
-- Safe rollback: removes ONLY newly added tables & additive columns without
-- touching pre-existing users, leads, subscriptions, workspaces, or campaigns.
-- ============================================================================

DROP TABLE IF EXISTS campaign_circuit_breaker_events CASCADE;
DROP TABLE IF EXISTS domain_suppressions CASCADE;
DROP TABLE IF EXISTS email_personalization_evidences CASCADE;
DROP TABLE IF EXISTS personalized_email_drafts CASCADE;
DROP TABLE IF EXISTS email_evidences CASCADE;
DROP TABLE IF EXISTS automation_settings CASCADE;
DROP TABLE IF EXISTS automation_worker_heartbeats CASCADE;
DROP TABLE IF EXISTS automation_job_events CASCADE;
DROP TABLE IF EXISTS automation_jobs CASCADE;
DROP TABLE IF EXISTS automation_runs CASCADE;

ALTER TABLE email_accounts
  DROP COLUMN IF EXISTS domain_name,
  DROP COLUMN IF EXISTS warmup_started_at,
  DROP COLUMN IF EXISTS warmup_completed,
  DROP COLUMN IF EXISTS esp_provider,
  DROP COLUMN IF EXISTS consecutive_bounces,
  DROP COLUMN IF EXISTS hard_bounces_total,
  DROP COLUMN IF EXISTS sent_total,
  DROP COLUMN IF EXISTS pause_reason;

ALTER TABLE cold_campaign_recipients
  DROP COLUMN IF EXISTS step_number,
  DROP COLUMN IF EXISTS parent_message_id,
  DROP COLUMN IF EXISTS gmail_thread_id,
  DROP COLUMN IF EXISTS in_reply_to_header,
  DROP COLUMN IF EXISTS references_header,
  DROP COLUMN IF EXISTS recipient_mx_provider,
  DROP COLUMN IF EXISTS bounced,
  DROP COLUMN IF EXISTS bounce_type,
  DROP COLUMN IF EXISTS bounce_reason,
  DROP COLUMN IF EXISTS email_verification_status,
  DROP COLUMN IF EXISTS sending_eligible,
  DROP COLUMN IF EXISTS personalized_draft_id;

ALTER TABLE cold_campaigns
  DROP COLUMN IF EXISTS approval_status,
  DROP COLUMN IF EXISTS approved_by_user_id,
  DROP COLUMN IF EXISTS approved_at,
  DROP COLUMN IF EXISTS dry_run_only,
  DROP COLUMN IF EXISTS plain_text_first_touch,
  DROP COLUMN IF EXISTS disable_open_tracking,
  DROP COLUMN IF EXISTS disable_click_tracking,
  DROP COLUMN IF EXISTS esp_matching_enabled,
  DROP COLUMN IF EXISTS min_jitter_seconds,
  DROP COLUMN IF EXISTS max_jitter_seconds,
  DROP COLUMN IF EXISTS send_window_start_hour,
  DROP COLUMN IF EXISTS send_window_end_hour,
  DROP COLUMN IF EXISTS send_weekdays_only,
  DROP COLUMN IF EXISTS bounce_count,
  DROP COLUMN IF EXISTS consecutive_bounces,
  DROP COLUMN IF EXISTS hard_bounce_rate_pct,
  DROP COLUMN IF EXISTS pause_reason;

ALTER TABLE leads
  DROP COLUMN IF EXISTS email_status_v2,
  DROP COLUMN IF EXISTS email_evidence_id,
  DROP COLUMN IF EXISTS personalization_status_v2,
  DROP COLUMN IF EXISTS automation_run_id;

ALTER TABLE workspace_profiles
  DROP COLUMN IF EXISTS is_owner_profile,
  DROP COLUMN IF EXISTS autofill_sources_json,
  DROP COLUMN IF EXISTS autofill_last_previewed_at,
  DROP COLUMN IF EXISTS autofill_confirmed_at,
  DROP COLUMN IF EXISTS offer_summary,
  DROP COLUMN IF EXISTS ideal_customer_profile,
  DROP COLUMN IF EXISTS pain_points_solved,
  DROP COLUMN IF EXISTS case_studies_proof,
  DROP COLUMN IF EXISTS cta_preference,
  DROP COLUMN IF EXISTS sender_name,
  DROP COLUMN IF EXISTS sender_role;
