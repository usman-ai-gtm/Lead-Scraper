-- USMAN AI GTM — Final Master Implementation & Production Hardening (Additive Schema)
-- Reversible companion: migrations/20261212_final_master_hardening_rollback.sql

-- 1. Ensure Yearly Prices exist for all 4 official plans (USD exact figures)
INSERT INTO plan_prices (plan_key, currency, billing_interval, amount, display_price, is_starting_from, is_active, created_at, updated_at)
VALUES
  ('STARTER', 'USD', 'yearly', 80.00, '$80', FALSE, TRUE, NOW(), NOW()),
  ('PROFESSIONAL', 'USD', 'yearly', 177.00, '$177', FALSE, TRUE, NOW(), NOW()),
  ('BUSINESS', 'USD', 'yearly', 440.00, '$440', FALSE, TRUE, NOW(), NOW()),
  ('AGENCY', 'USD', 'yearly', 890.00, '$890+', TRUE, TRUE, NOW(), NOW())
ON CONFLICT (plan_key, currency, billing_interval) DO UPDATE SET
  amount = EXCLUDED.amount,
  display_price = EXCLUDED.display_price,
  is_starting_from = EXCLUDED.is_starting_from,
  is_active = TRUE,
  updated_at = NOW();

-- 2. Dynamic Feature Catalog entries for workspace + owner-only modules
INSERT INTO feature_catalog (feature_key, name, category, description, min_plan_key, is_owner_controlled_release, sort_order)
VALUES
  ('automation_center', 'Automation Control Center', 'Automation & AI', 'End-to-end persistent pipeline queue from keywords to approved outreach', 'STARTER', FALSE, 75),
  ('cold_email', 'Cold Email Workspace', 'Campaigns & Outreach', 'Direct CSV/XLSX cold email workspace with explicit opt-out & verification gating', 'PROFESSIONAL', FALSE, 62),
  ('google_sheets_mail_merge', 'Google Sheets Mail Merge Studio', 'Owner Controlled', 'Owner-controlled transactional CUT lead transfer into native Google Sheets for Gmail Mail Merge', 'BUSINESS', TRUE, 910),
  ('owner_live_research_studio', 'Owner Live Research Studio', 'Owner Controlled', 'Master Owner multi-country web & Google Maps live research studio', 'BUSINESS', TRUE, 905)
ON CONFLICT (feature_key) DO UPDATE SET
  name = EXCLUDED.name,
  category = EXCLUDED.category,
  description = EXCLUDED.description,
  min_plan_key = EXCLUDED.min_plan_key,
  is_owner_controlled_release = EXCLUDED.is_owner_controlled_release,
  sort_order = EXCLUDED.sort_order;

-- 3. Ensure google_sheets_mail_merge & google_maps_research_studio exist in private_features (default MASTER_OWNER_ONLY)
ALTER TABLE private_features
  ADD COLUMN IF NOT EXISTS category VARCHAR(80) DEFAULT 'Workspace Tools';

INSERT INTO private_features (feature_key, name, description, access_level, route_path, category, created_by_user_id)
VALUES
  ('google_maps_research_studio', 'Google Maps Research Studio', 'High-volume keyword CSV automation & full Maps URL extractor', 'MASTER_OWNER_ONLY', '/app/admin/maps-research', 'Owner Research', 2),
  ('google_sheets_mail_merge', 'Google Sheets Mail Merge Studio', 'Native Google Sheets transactional lead CUT & Mail Merge scheduler', 'MASTER_OWNER_ONLY', '/app/admin/mail-merge', 'Owner Research', 2)
ON CONFLICT (feature_key) DO NOTHING;

-- Keep legacy workspace tools enabled by default in client plans rather than locked ONLY to owner unless owner toggles them
UPDATE private_features
SET route_path = '/app/admin/enrichment', category = 'Workspace Tools'
WHERE feature_key = 'business_contact_enrichment_studio';

UPDATE private_features
SET route_path = '/app/admin/lead-distribution', category = 'Workspace Tools'
WHERE feature_key = 'lead_distribution_studio';

-- 4. Part 7: Owner API Health Monitoring tables
CREATE TABLE IF NOT EXISTS api_health_monitor_config (
  id SERIAL PRIMARY KEY,
  check_interval_minutes INTEGER NOT NULL DEFAULT 60,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  notify_on_failure BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_at TIMESTAMPTZ,
  next_run_at TIMESTAMPTZ,
  last_summary_json JSONB,
  updated_by_user_id INTEGER,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO api_health_monitor_config (id, check_interval_minutes, is_enabled, notify_on_failure)
VALUES (1, 60, TRUE, TRUE)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS api_health_logs (
  id SERIAL PRIMARY KEY,
  provider_key VARCHAR(80) NOT NULL,
  provider_name VARCHAR(160) NOT NULL,
  status VARCHAR(50) NOT NULL,
  http_status INTEGER,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  detail TEXT,
  checked_by VARCHAR(30) NOT NULL DEFAULT 'MANUAL',
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_api_health_logs_provider_time
  ON api_health_logs (provider_key, checked_at DESC);

-- 5. Part 9: Enrichment Email Uniqueness & Similarity Audit columns
ALTER TABLE enrichment_items
  ADD COLUMN IF NOT EXISTS email_uniqueness_hash VARCHAR(64),
  ADD COLUMN IF NOT EXISTS subject_uniqueness_hash VARCHAR(64),
  ADD COLUMN IF NOT EXISTS subject_similarity_score NUMERIC(5,4) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS body_similarity_score NUMERIC(5,4) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS uniqueness_status VARCHAR(40),
  ADD COLUMN IF NOT EXISTS generation_attempts INTEGER DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_enrich_items_uniqueness
  ON enrichment_items (batch_id, uniqueness_status);

-- 6. Part 12: Google Sheets Native Mail Merge Studio tables
CREATE TABLE IF NOT EXISTS google_sheets_mail_merge_configs (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  owner_user_id INTEGER NOT NULL,
  spreadsheet_id VARCHAR(200),
  spreadsheet_url TEXT,
  sheet_name VARCHAR(200) NOT NULL DEFAULT 'Sheet1',
  connected_google_email VARCHAR(255),
  chrome_profile_label VARCHAR(255),
  oauth_access_token_encrypted TEXT,
  oauth_refresh_token_encrypted TEXT,
  oauth_token_expires_at TIMESTAMPTZ,
  oauth_scopes TEXT,
  campaign_subject TEXT,
  sender_display_name VARCHAR(255),
  schedule_mode VARCHAR(30) NOT NULL DEFAULT 'MANUAL',
  daily_quota INTEGER NOT NULL DEFAULT 5,
  week1_daily_quota INTEGER NOT NULL DEFAULT 5,
  week2_daily_quota INTEGER NOT NULL DEFAULT 10,
  schedule_started_at TIMESTAMPTZ,
  last_transfer_at TIMESTAMPTZ,
  is_paused BOOLEAN NOT NULL DEFAULT FALSE,
  total_transferred INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mail_merge_ws_unique
  ON google_sheets_mail_merge_configs (workspace_id);

CREATE TABLE IF NOT EXISTS google_sheets_mail_merge_pool (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  config_id INTEGER NOT NULL REFERENCES google_sheets_mail_merge_configs(id) ON DELETE CASCADE,
  source_batch_name VARCHAR(255),
  recipient_email VARCHAR(255) NOT NULL,
  first_name VARCHAR(200),
  last_name VARCHAR(200),
  business_name VARCHAR(255),
  subject_line TEXT,
  email_body TEXT,
  website TEXT,
  phone VARCHAR(100),
  original_keyword VARCHAR(255),
  review_summary TEXT,
  pool_status VARCHAR(30) NOT NULL DEFAULT 'READY',
  target_spreadsheet_id VARCHAR(200),
  sheet_range VARCHAR(120),
  transfer_batch_id INTEGER,
  moved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mail_merge_pool_unique_email
  ON google_sheets_mail_merge_pool (workspace_id, LOWER(recipient_email));

CREATE INDEX IF NOT EXISTS idx_mail_merge_pool_status
  ON google_sheets_mail_merge_pool (workspace_id, pool_status, id);

CREATE TABLE IF NOT EXISTS google_sheets_mail_merge_transfers (
  id SERIAL PRIMARY KEY,
  config_id INTEGER NOT NULL REFERENCES google_sheets_mail_merge_configs(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL,
  actor_user_id INTEGER NOT NULL,
  idempotency_key VARCHAR(120) UNIQUE NOT NULL,
  requested_count INTEGER NOT NULL DEFAULT 0,
  transferred_count INTEGER NOT NULL DEFAULT 0,
  skipped_duplicate_count INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
  sheet_range VARCHAR(160),
  error_detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Track billing interval on payment_submissions if not present
ALTER TABLE payment_submissions
  ADD COLUMN IF NOT EXISTS billing_interval VARCHAR(20) DEFAULT 'monthly';
