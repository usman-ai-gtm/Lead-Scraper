-- Additive Migration: Google Sheets Daily Mail Merge Manager, Evidence Tracking & Distributor Enhancements
-- Preserves all existing tables, users, leads, enrichment batches (30,003 URLs), Maps sessions, and OAuth configs.

CREATE TABLE IF NOT EXISTS daily_mail_merge_schedules (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL UNIQUE,
  owner_user_id INTEGER NOT NULL,
  source_type VARCHAR(40) NOT NULL DEFAULT 'ENRICHMENT_BATCH',
  source_batch_id TEXT,
  source_name TEXT,
  schedule_status VARCHAR(24) NOT NULL DEFAULT 'PAUSED',
  schedule_mode VARCHAR(30) NOT NULL DEFAULT 'MANUAL_DAILY',
  manual_daily_limit INTEGER NOT NULL DEFAULT 5,
  today_override_limit INTEGER,
  today_override_date VARCHAR(16),
  today_override_reason TEXT,
  weekly_start_date VARCHAR(16),
  weekly_length_days INTEGER NOT NULL DEFAULT 7,
  weekly_rules_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  date_ranges_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  column_mapping_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  spreadsheet_id VARCHAR(200),
  spreadsheet_title TEXT,
  spreadsheet_url TEXT,
  sheet_name VARCHAR(200) NOT NULL DEFAULT 'Sheet1',
  detected_headers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_connection_status VARCHAR(40) DEFAULT 'NOT_TESTED',
  last_connection_verified_at TIMESTAMPTZ,
  last_connection_error TEXT,
  last_worker_run_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS daily_mail_merge_items (
  id SERIAL PRIMARY KEY,
  schedule_id INTEGER NOT NULL REFERENCES daily_mail_merge_schedules(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL,
  owner_user_id INTEGER NOT NULL,
  unique_record_id VARCHAR(80) NOT NULL UNIQUE,
  source_type VARCHAR(40) NOT NULL DEFAULT 'ENRICHMENT_BATCH',
  source_record_id TEXT,
  lead_id INTEGER,
  source_batch_name TEXT,
  business_name TEXT,
  contact_name TEXT,
  recipient_email VARCHAR(255) NOT NULL,
  normalized_email VARCHAR(255) NOT NULL,
  website TEXT,
  normalized_domain VARCHAR(255),
  phone VARCHAR(100),
  country VARCHAR(120),
  city VARCHAR(120),
  lead_source TEXT,
  google_maps_url TEXT,
  rating REAL,
  review_count INTEGER,
  review_total_examined INTEGER DEFAULT 0,
  review_negative_count INTEGER DEFAULT 0,
  review_summary TEXT,
  website_findings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  evidence_items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  explanation_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  primary_evidence_url TEXT,
  personalization_reason TEXT,
  evidence_status VARCHAR(40) NOT NULL DEFAULT 'PENDING',
  subject_line TEXT,
  email_body TEXT,
  email_fingerprint VARCHAR(64),
  subject_fingerprint VARCHAR(64),
  similarity_score NUMERIC(6,4) DEFAULT 0,
  uniqueness_status VARCHAR(40) NOT NULL DEFAULT 'PENDING',
  review_status VARCHAR(40) NOT NULL DEFAULT 'PENDING_EXTRACT',
  import_status VARCHAR(40) NOT NULL DEFAULT 'NOT_IMPORTED',
  duplicate_reason TEXT,
  assigned_account_id INTEGER,
  assigned_account_email VARCHAR(255),
  locked_by VARCHAR(100),
  locked_at TIMESTAMPTZ,
  reviewed_by_user_id INTEGER,
  reviewed_at TIMESTAMPTZ,
  approved_by_user_id INTEGER,
  approved_at TIMESTAMPTZ,
  edited_by_user_id INTEGER,
  edited_at TIMESTAMPTZ,
  target_spreadsheet_id VARCHAR(200),
  target_spreadsheet_title TEXT,
  target_worksheet_name VARCHAR(200),
  sheet_row_number INTEGER,
  sheet_range VARCHAR(160),
  import_idempotency_key VARCHAR(120) UNIQUE,
  imported_pkt_date VARCHAR(20),
  imported_pkt_time VARCHAR(20),
  imported_at TIMESTAMPTZ,
  import_error TEXT,
  import_retry_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_mm_ws_email ON daily_mail_merge_items (workspace_id, normalized_email);
CREATE INDEX IF NOT EXISTS idx_daily_mm_ws_status ON daily_mail_merge_items (workspace_id, review_status, import_status, id);
CREATE INDEX IF NOT EXISTS idx_daily_mm_pkt_date ON daily_mail_merge_items (workspace_id, imported_pkt_date, import_status);
CREATE INDEX IF NOT EXISTS idx_daily_mm_domain ON daily_mail_merge_items (workspace_id, normalized_domain);

CREATE TABLE IF NOT EXISTS daily_mail_merge_audit_logs (
  id SERIAL PRIMARY KEY,
  schedule_id INTEGER REFERENCES daily_mail_merge_schedules(id) ON DELETE CASCADE,
  item_id INTEGER,
  workspace_id INTEGER NOT NULL,
  actor_user_id INTEGER,
  actor_label TEXT,
  action VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'SUCCESS',
  detail TEXT,
  meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  pkt_date VARCHAR(20),
  pkt_time VARCHAR(20),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_daily_mm_audit_ws ON daily_mail_merge_audit_logs (workspace_id, created_at DESC);

ALTER TABLE lead_distributions ADD COLUMN IF NOT EXISTS requested_total_limit INTEGER;
ALTER TABLE lead_distributions ADD COLUMN IF NOT EXISTS allocation_mode VARCHAR(32) DEFAULT 'EQUAL';
ALTER TABLE lead_distributions ADD COLUMN IF NOT EXISTS unavailable_count INTEGER DEFAULT 0;

ALTER TABLE lead_distribution_items ADD COLUMN IF NOT EXISTS contact_name TEXT;
ALTER TABLE lead_distribution_items ADD COLUMN IF NOT EXISTS lead_id INTEGER;
ALTER TABLE lead_distribution_items ADD COLUMN IF NOT EXISTS personalization_reason TEXT;
ALTER TABLE lead_distribution_items ADD COLUMN IF NOT EXISTS evidence_url TEXT;
ALTER TABLE lead_distribution_items ADD COLUMN IF NOT EXISTS approval_status VARCHAR(40) DEFAULT 'READY';
ALTER TABLE lead_distribution_items ADD COLUMN IF NOT EXISTS email_fingerprint VARCHAR(64);
ALTER TABLE lead_distribution_items ADD COLUMN IF NOT EXISTS uniqueness_status VARCHAR(40);
ALTER TABLE lead_distribution_items ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ DEFAULT NOW();

INSERT INTO private_features (feature_key, name, description, access_level, route_path, category, created_by_user_id)
VALUES (
  'daily_mail_merge_manager',
  'Daily Mail Merge Manager',
  'Owner-controlled daily, date-range & weekly Google Sheets Mail Merge scheduler with one-by-one website/review evidence review and individual approval.',
  'MASTER_OWNER_ONLY',
  '/app/admin/daily-mail-merge',
  'Owner Research',
  2
)
ON CONFLICT (feature_key) DO NOTHING;
