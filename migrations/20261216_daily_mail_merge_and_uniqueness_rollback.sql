-- Reversible rollback for 20261216_daily_mail_merge_and_uniqueness.sql
DROP TABLE IF EXISTS daily_mail_merge_audit_logs;
DROP TABLE IF EXISTS daily_mail_merge_items;
DROP TABLE IF EXISTS daily_mail_merge_schedules;

ALTER TABLE lead_distributions DROP COLUMN IF EXISTS unavailable_count;
ALTER TABLE lead_distributions DROP COLUMN IF EXISTS allocation_mode;
ALTER TABLE lead_distributions DROP COLUMN IF EXISTS requested_total_limit;

ALTER TABLE lead_distribution_items DROP COLUMN IF EXISTS assigned_at;
ALTER TABLE lead_distribution_items DROP COLUMN IF EXISTS uniqueness_status;
ALTER TABLE lead_distribution_items DROP COLUMN IF EXISTS email_fingerprint;
ALTER TABLE lead_distribution_items DROP COLUMN IF EXISTS approval_status;
ALTER TABLE lead_distribution_items DROP COLUMN IF EXISTS evidence_url;
ALTER TABLE lead_distribution_items DROP COLUMN IF EXISTS personalization_reason;
ALTER TABLE lead_distribution_items DROP COLUMN IF EXISTS lead_id;
ALTER TABLE lead_distribution_items DROP COLUMN IF EXISTS contact_name;

DELETE FROM private_features WHERE feature_key = 'daily_mail_merge_manager';
