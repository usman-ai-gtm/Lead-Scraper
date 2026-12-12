-- Reversible Rollback for migrations/20261212_ultimate_master_autopilot.sql
-- Preserves all legacy leads, users, customers, maps_keyword_urls, and enrichment_items rows.

DELETE FROM plan_features WHERE feature_key IN ('ai_gtm_autopilot', 'inbound_growth_studio');
DELETE FROM feature_catalog WHERE feature_key IN ('ai_gtm_autopilot', 'inbound_growth_studio');

DROP TABLE IF EXISTS public_inbound_settings;
DROP TABLE IF EXISTS lead_magnet_audits;
DROP TABLE IF EXISTS content_studio_posts;
DROP TABLE IF EXISTS proposal_meeting_briefs;
DROP TABLE IF EXISTS email_replies;
DROP TABLE IF EXISTS website_audit_reports;
DROP TABLE IF EXISTS autopilot_campaigns;

ALTER TABLE workflow_executions
  DROP COLUMN IF EXISTS checkpoint_json,
  DROP COLUMN IF EXISTS last_failed_node_id;

ALTER TABLE workflow_definitions
  DROP COLUMN IF EXISTS status;

ALTER TABLE automation_runs
  DROP COLUMN IF EXISTS waiting_reason;

ALTER TABLE enrichment_items
  DROP COLUMN IF EXISTS rating,
  DROP COLUMN IF EXISTS review_count,
  DROP COLUMN IF EXISTS photo_url;
