-- Reversible Rollback Companion for migrations/20261214_whatsapp_contacts_and_buyer_discovery.sql

DELETE FROM private_features
WHERE feature_key IN ('whatsapp_contacts_management', 'software_buyer_discovery');

DROP TABLE IF EXISTS owner_buyer_activity_logs;
DROP TABLE IF EXISTS owner_buyer_sources;
DROP TABLE IF EXISTS owner_buyer_prospects;
DROP TABLE IF EXISTS owner_buyer_search_jobs;

DROP TABLE IF EXISTS owner_contact_sync_logs;
DROP TABLE IF EXISTS owner_contact_import_jobs;
DROP TABLE IF EXISTS owner_contact_sources;
DROP TABLE IF EXISTS owner_contact_business_relations;
DROP TABLE IF EXISTS owner_contacts;
DROP SEQUENCE IF EXISTS owner_contacts_gtm_seq;
