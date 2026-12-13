-- Reversible Rollback Companion for migrations/20261213_whatsapp_verification_studio.sql
-- Removes ONLY WhatsApp Number Verification Studio schema tables and private_features registry row.

DELETE FROM private_features WHERE feature_key = 'whatsapp_verification_studio';

DROP TABLE IF EXISTS wa_single_number_tests;
DROP TABLE IF EXISTS wa_verification_logs;
DROP TABLE IF EXISTS wa_verification_records;
DROP TABLE IF EXISTS wa_verification_batches;
DROP TABLE IF EXISTS wa_verify_worker_status;
