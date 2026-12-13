-- Reversible Rollback Companion for migrations/20261213_linkedin_research_studio.sql
-- Only removes LinkedIn Research Studio & Profile Enrichment objects added by that migration.

DROP TABLE IF EXISTS linkedin_enrichment_logs;
DROP TABLE IF EXISTS linkedin_enrichment_items;
DROP TABLE IF EXISTS linkedin_enrichment_batches;
DROP TABLE IF EXISTS linkedin_search_logs;
DROP TABLE IF EXISTS linkedin_profile_urls;
DROP TABLE IF EXISTS linkedin_keyword_items;
DROP TABLE IF EXISTS linkedin_research_sessions;

ALTER TABLE autopilot_campaigns DROP COLUMN IF EXISTS include_linkedin_source;

DELETE FROM private_features WHERE feature_key IN ('linkedin_research_studio', 'linkedin_profile_enrichment');
