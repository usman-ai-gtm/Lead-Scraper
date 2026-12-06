-- USMAN AI GTM — Master Owner-Only Business Contact Enrichment Studio (2026-12-06)
-- Purely additive migration. Preserves all existing users, leads, workspaces, and Maps Research Studio data.

CREATE TABLE IF NOT EXISTS enrichment_batches (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  file_format TEXT NOT NULL DEFAULT 'xlsx',
  status TEXT NOT NULL DEFAULT 'IMPORTING', -- IMPORTING | READY | RUNNING | PAUSED | STOPPED | COMPLETED | ERROR
  concurrency_limit INTEGER NOT NULL DEFAULT 2,
  delay_ms INTEGER NOT NULL DEFAULT 1500,
  max_retries INTEGER NOT NULL DEFAULT 2,
  total_uploaded_rows INTEGER NOT NULL DEFAULT 0,
  total_valid_urls INTEGER NOT NULL DEFAULT 0,
  total_duplicate_urls INTEGER NOT NULL DEFAULT 0,
  total_invalid_urls INTEGER NOT NULL DEFAULT 0,
  total_processed INTEGER NOT NULL DEFAULT 0,
  total_succeeded INTEGER NOT NULL DEFAULT 0,
  total_failed INTEGER NOT NULL DEFAULT 0,
  total_pending INTEGER NOT NULL DEFAULT 0,
  with_email INTEGER NOT NULL DEFAULT 0,
  with_phone INTEGER NOT NULL DEFAULT 0,
  with_website INTEGER NOT NULL DEFAULT 0,
  with_email_and_phone INTEGER NOT NULL DEFAULT 0,
  with_all_three INTEGER NOT NULL DEFAULT 0,
  current_item_id BIGINT,
  current_business_name TEXT,
  current_url TEXT,
  last_error TEXT,
  started_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS enrichment_import_errors (
  id BIGSERIAL PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES enrichment_batches(id) ON DELETE CASCADE,
  owner_user_id INTEGER NOT NULL,
  source_sheet TEXT,
  source_row_number INTEGER NOT NULL DEFAULT 0,
  raw_url TEXT,
  raw_business_name TEXT,
  original_keyword TEXT,
  error_type TEXT NOT NULL DEFAULT 'INVALID_URL', -- INVALID_URL | UNSUPPORTED_URL | DUPLICATE_URL | EMPTY_ROW
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS enrichment_items (
  id BIGSERIAL PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES enrichment_batches(id) ON DELETE CASCADE,
  owner_user_id INTEGER NOT NULL,
  source_row_number INTEGER NOT NULL DEFAULT 0,
  source_sheet TEXT,
  original_keyword TEXT,
  source_business_name TEXT,
  source_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  google_maps_url TEXT NOT NULL,
  normalized_url_key TEXT NOT NULL,
  job_status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING | PROCESSING | COMPLETED | FAILED | BLOCKED_CAPTCHA | SKIPPED
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  worker_lock_id TEXT,
  locked_at TIMESTAMPTZ,
  maps_stage_status TEXT NOT NULL DEFAULT 'PENDING',
  website_stage_status TEXT NOT NULL DEFAULT 'PENDING',
  business_name TEXT,
  phone TEXT,
  normalized_phone TEXT,
  phone_status TEXT NOT NULL DEFAULT 'Missing',
  phone_source_url TEXT,
  all_phones JSONB NOT NULL DEFAULT '[]'::jsonb,
  website TEXT,
  website_domain TEXT,
  website_source_url TEXT,
  address TEXT,
  city TEXT,
  state_region TEXT,
  country TEXT,
  business_category TEXT,
  email TEXT,
  additional_emails JSONB NOT NULL DEFAULT '[]'::jsonb,
  email_verification_status TEXT NOT NULL DEFAULT 'Missing',
  email_syntax_valid BOOLEAN NOT NULL DEFAULT FALSE,
  email_domain TEXT,
  email_mx_checked BOOLEAN NOT NULL DEFAULT FALSE,
  email_mx_valid BOOLEAN NOT NULL DEFAULT FALSE,
  email_source_url TEXT,
  contact_page_url TEXT,
  source_references JSONB NOT NULL DEFAULT '{}'::jsonb,
  has_phone BOOLEAN NOT NULL DEFAULT FALSE,
  has_email BOOLEAN NOT NULL DEFAULT FALSE,
  has_website BOOLEAN NOT NULL DEFAULT FALSE,
  extraction_status TEXT NOT NULL DEFAULT 'Pending',
  extracted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(batch_id, normalized_url_key)
);

CREATE TABLE IF NOT EXISTS enrichment_agent_status (
  owner_user_id INTEGER PRIMARY KEY,
  token_version INTEGER NOT NULL DEFAULT 1,
  worker_status TEXT NOT NULL DEFAULT 'DISCONNECTED', -- DISCONNECTED | CONNECTED | RUNNING | PAUSED | CAPTCHA_PAUSED | ERROR
  active_batch_id TEXT,
  browser_ready BOOLEAN NOT NULL DEFAULT FALSE,
  active_workers INTEGER NOT NULL DEFAULT 0,
  last_heartbeat_at TIMESTAMPTZ,
  last_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_enrich_batches_owner ON enrichment_batches(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_enrich_errors_batch ON enrichment_import_errors(batch_id, id ASC);
CREATE INDEX IF NOT EXISTS idx_enrich_items_batch_id ON enrichment_items(batch_id, id ASC);
CREATE INDEX IF NOT EXISTS idx_enrich_items_queue ON enrichment_items(batch_id, job_status, id ASC);
CREATE INDEX IF NOT EXISTS idx_enrich_items_flags ON enrichment_items(batch_id, has_phone, has_email, has_website, id ASC);
CREATE INDEX IF NOT EXISTS idx_enrich_items_owner ON enrichment_items(owner_user_id, batch_id);

-- Also ensure private_features registry registers Business Contact Enrichment Studio as strictly MASTER_OWNER_ONLY
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'private_features') THEN
    INSERT INTO private_features (feature_key, name, description, route_path, access_level, created_by_user_id)
    VALUES (
      'business_contact_enrichment_studio',
      'Business Contact Enrichment Studio',
      'Master Owner-only large-batch Google Maps listing and official website contact enrichment studio.',
      '/app/admin/business-enrichment',
      'MASTER_OWNER_ONLY',
      2
    )
    ON CONFLICT (feature_key) DO NOTHING;
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;
