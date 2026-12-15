-- Reversible rollback companion for migrations/20261215_master_hardening_completion.sql
-- Reverts newly added additive tables/columns without touching customer data.

UPDATE crm_deals
SET is_legacy_unverified = FALSE
WHERE is_legacy_unverified = TRUE;

DROP INDEX IF EXISTS idx_crm_deals_truthfulness;
ALTER TABLE crm_deals
  DROP COLUMN IF EXISTS payment_status,
  DROP COLUMN IF EXISTS payment_method,
  DROP COLUMN IF EXISTS deal_date,
  DROP COLUMN IF EXISTS notes,
  DROP COLUMN IF EXISTS client_user_id,
  DROP COLUMN IF EXISTS is_manual,
  DROP COLUMN IF EXISTS is_legacy_unverified;

DELETE FROM plan_prices
WHERE currency = 'PKR' AND billing_interval = 'yearly';

ALTER TABLE plans DROP COLUMN IF EXISTS max_private_addons;
ALTER TABLE payment_submissions DROP COLUMN IF EXISTS selected_private_features_json;
ALTER TABLE private_feature_access DROP COLUMN IF EXISTS is_agency_addon;

UPDATE private_features
SET access_level = 'MASTER_OWNER_ONLY'
WHERE feature_key IN ('whatsapp_verification_studio', 'owner_live_research_studio')
  AND access_level = 'DISABLED';

DELETE FROM private_features WHERE feature_key = 'all_other_resources_research';

DROP TABLE IF EXISTS owner_other_research_results;
DROP TABLE IF EXISTS owner_other_research_jobs;

ALTER TABLE owner_buyer_search_jobs
  DROP COLUMN IF EXISTS is_recurring,
  DROP COLUMN IF EXISTS schedule_interval_hours,
  DROP COLUMN IF EXISTS last_scheduled_run_at,
  DROP COLUMN IF EXISTS next_scheduled_run_at,
  DROP COLUMN IF EXISTS include_all_categories;
