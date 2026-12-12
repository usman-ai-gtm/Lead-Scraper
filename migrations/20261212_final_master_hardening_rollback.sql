-- Rollback companion for 20261212_final_master_hardening.sql
-- Removes only newly added tables/columns without touching core customer, lead, campaign, or subscription records.

DROP TABLE IF EXISTS google_sheets_mail_merge_transfers;
DROP TABLE IF EXISTS google_sheets_mail_merge_pool;
DROP TABLE IF EXISTS google_sheets_mail_merge_configs;
DROP TABLE IF EXISTS api_health_logs;
DROP TABLE IF EXISTS api_health_monitor_config;

DELETE FROM plan_prices WHERE billing_interval = 'yearly';
DELETE FROM private_features WHERE feature_key = 'google_sheets_mail_merge';
DELETE FROM feature_catalog WHERE feature_key IN ('automation_center', 'cold_email', 'google_sheets_mail_merge', 'owner_live_research_studio');

ALTER TABLE enrichment_items
  DROP COLUMN IF EXISTS email_uniqueness_hash,
  DROP COLUMN IF EXISTS subject_uniqueness_hash,
  DROP COLUMN IF EXISTS subject_similarity_score,
  DROP COLUMN IF EXISTS body_similarity_score,
  DROP COLUMN IF EXISTS uniqueness_status,
  DROP COLUMN IF EXISTS generation_attempts;

ALTER TABLE payment_submissions
  DROP COLUMN IF EXISTS billing_interval;
