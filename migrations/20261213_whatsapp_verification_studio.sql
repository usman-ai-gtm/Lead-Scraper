-- USMAN AI GTM — Master Owner WhatsApp Number Verification & Business Contact Intelligence Studio (Additive Migration)
-- Reversible rollback companion: migrations/20261213_whatsapp_verification_studio_rollback.sql
-- Preserves all existing customers, workspaces, leads, Maps Research, LinkedIn, and Enrichment tables untouched.

-- 1. Master Owner local verification worker status & revocable token version
CREATE TABLE IF NOT EXISTS wa_verify_worker_status (
  owner_user_id INTEGER PRIMARY KEY,
  token_version INTEGER NOT NULL DEFAULT 1,
  worker_status TEXT NOT NULL DEFAULT 'DISCONNECTED', -- DISCONNECTED | CONNECTED | IDLE | PROCESSING | PAUSED | ERROR
  active_batch_id TEXT,
  active_worker_id TEXT,
  active_concurrency INTEGER NOT NULL DEFAULT 0,
  last_heartbeat_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Verification batches / processing jobs
CREATE TABLE IF NOT EXISTS wa_verification_batches (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'MANUAL', -- MAPS_RESEARCH | ENRICHMENT_BATCH | FILE_UPLOAD | MANUAL | LEADS_DB | MIXED
  source_ref_id TEXT,
  status TEXT NOT NULL DEFAULT 'READY', -- READY | RUNNING | PAUSED | STOPPED | COMPLETED | COMPLETED_WITH_ERRORS | FAILED
  verification_provider TEXT NOT NULL DEFAULT 'e164_numbering_intel', -- e164_numbering_intel | meta_cloud_api | twilio_lookup | meta_custom_bsp
  batch_size INTEGER NOT NULL DEFAULT 10,
  concurrency_limit INTEGER NOT NULL DEFAULT 2,
  request_delay_ms INTEGER NOT NULL DEFAULT 600,
  total_records INTEGER NOT NULL DEFAULT 0,
  duplicate_records INTEGER NOT NULL DEFAULT 0,
  whatsapp_available_count INTEGER NOT NULL DEFAULT 0,
  whatsapp_not_available_count INTEGER NOT NULL DEFAULT 0,
  invalid_number_count INTEGER NOT NULL DEFAULT 0,
  unknown_count INTEGER NOT NULL DEFAULT 0,
  verification_failed_count INTEGER NOT NULL DEFAULT 0,
  pending_count INTEGER NOT NULL DEFAULT 0,
  processed_count INTEGER NOT NULL DEFAULT 0,
  current_record_id BIGINT,
  current_phone TEXT,
  last_successful_at TIMESTAMPTZ,
  last_error TEXT,
  run_started_at TIMESTAMPTZ,
  run_processed_count INTEGER NOT NULL DEFAULT 0,
  checkpoint_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  paused_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wa_verify_batches_owner
  ON wa_verification_batches (owner_user_id, created_at DESC);

-- 3. Verification records preserving every associated business/source row & evidence
CREATE TABLE IF NOT EXISTS wa_verification_records (
  id BIGSERIAL PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES wa_verification_batches(id) ON DELETE CASCADE,
  owner_user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'MANUAL', -- MAPS_RESEARCH | ENRICHMENT_BATCH | FILE_UPLOAD | MANUAL | LEADS_DB
  source_session_id TEXT,
  source_batch_id TEXT,
  source_filename TEXT,
  source_record_id TEXT,
  source_row_number INTEGER,
  business_name TEXT,
  business_category TEXT,
  country TEXT,
  country_iso TEXT,
  location TEXT,
  google_maps_url TEXT,
  linkedin_profile_url TEXT,
  website TEXT,
  business_email TEXT,
  original_phone TEXT NOT NULL,
  normalized_phone TEXT,
  phone_digits TEXT,
  wa_me_link TEXT,
  numbering_valid BOOLEAN NOT NULL DEFAULT FALSE,
  number_validation_error TEXT,
  is_duplicate BOOLEAN NOT NULL DEFAULT FALSE,
  duplicate_of_record_id BIGINT REFERENCES wa_verification_records(id) ON DELETE SET NULL,
  duplicate_group_key TEXT,
  whatsapp_status TEXT NOT NULL DEFAULT 'PENDING', -- WHATSAPP_AVAILABLE | WHATSAPP_NOT_AVAILABLE | INVALID_NUMBER | UNKNOWN | VERIFICATION_FAILED | PENDING
  job_status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING | QUEUED | PROCESSING | COMPLETED | FAILED | SKIPPED
  verification_method TEXT,
  verification_provider TEXT,
  verified_at TIMESTAMPTZ,
  provider_reference TEXT,
  confidence_classification TEXT,
  error_details TEXT,
  last_attempt_at TIMESTAMPTZ,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  worker_lock_id TEXT,
  locked_at TIMESTAMPTZ,
  wa_business_display_name TEXT,
  wa_business_description TEXT,
  wa_business_category TEXT,
  wa_business_website TEXT,
  wa_business_email TEXT,
  wa_business_address TEXT,
  wa_profile_picture_url TEXT,
  wa_profile_picture_status TEXT NOT NULL DEFAULT 'Profile Picture Not Available Through Authorized Sources.',
  wa_profile_source TEXT,
  wa_profile_retrieved_at TIMESTAMPTZ,
  verification_evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wa_rec_batch_job
  ON wa_verification_records (batch_id, job_status, id ASC);
CREATE INDEX IF NOT EXISTS idx_wa_rec_batch_wa_status
  ON wa_verification_records (batch_id, whatsapp_status, id ASC);
CREATE INDEX IF NOT EXISTS idx_wa_rec_owner_norm_phone
  ON wa_verification_records (owner_user_id, normalized_phone);
CREATE INDEX IF NOT EXISTS idx_wa_rec_owner_source_dedup
  ON wa_verification_records (batch_id, source_type, source_record_id)
  WHERE source_record_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_rec_country_cat
  ON wa_verification_records (batch_id, country, business_category);

-- 4. Execution, error, and audit logs
CREATE TABLE IF NOT EXISTS wa_verification_logs (
  id BIGSERIAL PRIMARY KEY,
  batch_id TEXT REFERENCES wa_verification_batches(id) ON DELETE CASCADE,
  record_id BIGINT,
  owner_user_id INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'INFO', -- INFO | SUCCESS | WARN | ERROR
  provider TEXT,
  message TEXT NOT NULL,
  meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wa_verify_logs_batch
  ON wa_verification_logs (batch_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_wa_verify_logs_owner
  ON wa_verification_logs (owner_user_id, id DESC);

-- 5. Single-number Owner Testing Mode log (tests single numbers cleanly without bulk batches)
CREATE TABLE IF NOT EXISTS wa_single_number_tests (
  id BIGSERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  original_phone TEXT NOT NULL,
  selected_country TEXT,
  normalized_phone TEXT,
  wa_me_link TEXT,
  whatsapp_status TEXT NOT NULL,
  verification_provider TEXT NOT NULL,
  verification_method TEXT,
  confidence_classification TEXT,
  error_details TEXT,
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  business_profile_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  tested_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wa_single_tests_owner
  ON wa_single_number_tests (owner_user_id, tested_at DESC);

-- 6. Private Features Registry entry (strictly MASTER_OWNER_ONLY by default)
INSERT INTO private_features (feature_key, name, category, description, access_level, route_path)
VALUES (
  'whatsapp_verification_studio',
  'WhatsApp Number Verification Studio',
  'Owner Research',
  'Master Owner-only WhatsApp number normalization, E.164 validation, authorized provider verification, business contact intelligence, click-to-chat links, and verified exports.',
  'MASTER_OWNER_ONLY',
  '/app/admin/whatsapp-verification'
)
ON CONFLICT (feature_key) DO UPDATE SET
  name = EXCLUDED.name,
  category = EXCLUDED.category,
  description = EXCLUDED.description,
  route_path = EXCLUDED.route_path;
