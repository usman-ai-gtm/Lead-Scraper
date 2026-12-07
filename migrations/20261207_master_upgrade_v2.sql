-- USMAN AI GTM — Master Product Upgrade v2 Safe Additive Migration (2026-12-07)
-- Preserves 100% of existing users, leads, workspaces, Google Maps Studio URLs, and current enrichment batches.

-- 1. Safe Chunked Backup Storage for Enrichment Batch Cleanup/Reset (Phase 1)
CREATE TABLE IF NOT EXISTS enrichment_batch_backups (
  id BIGSERIAL PRIMARY KEY,
  batch_id TEXT NOT NULL,
  backup_type TEXT NOT NULL DEFAULT 'PRE_RESET_OR_DELETE',
  batch_snapshot JSONB NOT NULL,
  items_count INTEGER NOT NULL DEFAULT 0,
  completed_count INTEGER NOT NULL DEFAULT 0,
  errors_count INTEGER NOT NULL DEFAULT 0,
  created_by_user_id INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS enrichment_backup_rows (
  id BIGSERIAL PRIMARY KEY,
  backup_id BIGINT NOT NULL REFERENCES enrichment_batch_backups(id) ON DELETE CASCADE,
  row_kind TEXT NOT NULL DEFAULT 'item', -- item | import_error
  payload JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_enrich_backup_rows_bid ON enrichment_backup_rows(backup_id, row_kind, id ASC);

-- 2. Plan Migration Snapshot Table for Phase 11 ($100 Lifetime -> $100/Year Review & Confirmation)
CREATE TABLE IF NOT EXISTS plan_migration_snapshots (
  id SERIAL PRIMARY KEY,
  target_user_id INTEGER NOT NULL,
  previous_record JSONB NOT NULL,
  new_plan TEXT,
  migrated_by_user_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Configurable Windows Worker Directory on owner_platform_settings (Phase 2)
ALTER TABLE owner_platform_settings
  ADD COLUMN IF NOT EXISTS local_worker_dir TEXT DEFAULT 'F:\LUXURY DASHBOARD\LUXURY DASHBOARD\local-maps-agent';

UPDATE owner_platform_settings
SET local_worker_dir = 'F:\LUXURY DASHBOARD\LUXURY DASHBOARD\local-maps-agent'
WHERE local_worker_dir IS NULL OR TRIM(local_worker_dir) = '';

-- 4. Processing Speed Modes (Slow=1, Balanced=3 Default, Fast=5) on enrichment_batches (Phase 3)
ALTER TABLE enrichment_batches
  ALTER COLUMN concurrency_limit SET DEFAULT 3;

ALTER TABLE enrichment_batches
  ADD COLUMN IF NOT EXISTS speed_mode TEXT NOT NULL DEFAULT 'BALANCED',
  ADD COLUMN IF NOT EXISTS effective_concurrency INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS auto_throttle_events INTEGER NOT NULL DEFAULT 0;

-- 5. Negative Review Intelligence & Personalized Cold Email Columns on enrichment_items (Phases 5 & 6)
ALTER TABLE enrichment_items
  ADD COLUMN IF NOT EXISTS review_total_examined INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS review_negative_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS review_themes JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS review_problems JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS review_summary TEXT,
  ADD COLUMN IF NOT EXISTS review_confidence TEXT NOT NULL DEFAULT 'Unavailable',
  ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'Unavailable',
  ADD COLUMN IF NOT EXISTS review_evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS review_source_url TEXT,
  ADD COLUMN IF NOT EXISTS opportunity_analysis TEXT,
  ADD COLUMN IF NOT EXISTS recommended_modules JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS personalized_subject TEXT,
  ADD COLUMN IF NOT EXISTS personalized_body TEXT,
  ADD COLUMN IF NOT EXISTS personalization_confidence TEXT DEFAULT 'Pending',
  ADD COLUMN IF NOT EXISTS has_review_insights BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS has_personalized_email BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_enrich_items_reviews ON enrichment_items(batch_id, has_review_insights, has_personalized_email);

-- 6. Master Owner-Only Lead Distribution Studio (Phase 8)
CREATE TABLE IF NOT EXISTS lead_distributions (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  source_batch_id TEXT,
  source_filename TEXT NOT NULL,
  total_valid_leads INTEGER NOT NULL DEFAULT 0,
  duplicates_removed INTEGER NOT NULL DEFAULT 0,
  suppressed_skipped INTEGER NOT NULL DEFAULT 0,
  sender_count INTEGER NOT NULL DEFAULT 1,
  distribution_strategy TEXT NOT NULL DEFAULT 'EQUAL_ROUND_ROBIN',
  status TEXT NOT NULL DEFAULT 'READY',
  sender_assignments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lead_distribution_items (
  id BIGSERIAL PRIMARY KEY,
  distribution_id TEXT NOT NULL REFERENCES lead_distributions(id) ON DELETE CASCADE,
  owner_user_id INTEGER NOT NULL,
  sender_slot INTEGER NOT NULL,
  sender_label TEXT NOT NULL,
  sender_account_id INTEGER,
  sender_email TEXT,
  business_name TEXT,
  email TEXT NOT NULL,
  normalized_email TEXT NOT NULL,
  phone TEXT,
  website TEXT,
  original_keyword TEXT,
  personalized_subject TEXT,
  personalized_body TEXT,
  review_summary TEXT,
  opportunity_analysis TEXT,
  source_urls_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(distribution_id, normalized_email)
);

CREATE INDEX IF NOT EXISTS idx_lead_dist_owner ON lead_distributions(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_dist_items_slot ON lead_distribution_items(distribution_id, sender_slot, id ASC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'private_features') THEN
    INSERT INTO private_features (feature_key, name, description, route_path, access_level, created_by_user_id)
    VALUES (
      'lead_distribution_studio',
      'Lead Distribution Studio',
      'Master Owner-only duplicate-free multi-sender lead distribution and Gmail XLSX exporter.',
      '/app/admin/lead-distribution',
      'MASTER_OWNER_ONLY',
      2
    )
    ON CONFLICT (feature_key) DO NOTHING;
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 7. Cold Email Campaign Studio Daily Limits & Review/Source Attribution (Phase 9)
ALTER TABLE cold_campaigns
  ADD COLUMN IF NOT EXISTS daily_limit INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS sent_today_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sent_today_date TEXT,
  ADD COLUMN IF NOT EXISTS source_distribution_id TEXT,
  ADD COLUMN IF NOT EXISTS source_sender_slot INTEGER,
  ADD COLUMN IF NOT EXISTS compliance_notes TEXT,
  ADD COLUMN IF NOT EXISTS reply_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS opt_out_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_approved_send_at TIMESTAMPTZ;

ALTER TABLE cold_campaign_recipients
  ADD COLUMN IF NOT EXISTS business_name TEXT,
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS website TEXT,
  ADD COLUMN IF NOT EXISTS original_keyword TEXT,
  ADD COLUMN IF NOT EXISTS review_summary TEXT,
  ADD COLUMN IF NOT EXISTS opportunity_analysis TEXT,
  ADD COLUMN IF NOT EXISTS source_urls_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS replied BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS opted_out BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS approved_for_date TEXT;

CREATE INDEX IF NOT EXISTS idx_cold_recipients_daily ON cold_campaign_recipients(campaign_id, status, selected, id ASC);

-- 8. 48-Hour Trial Separate Per-Feature Day 1 / Day 2 Quotas (Phase 10)
ALTER TABLE free_48h_entitlements
  ADD COLUMN IF NOT EXISTS day1_maps_used INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS day1_find_used INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS day2_maps_used INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS day2_find_used INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS auto_locked_on_expiry BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE free_48h_usage_logs
  ADD COLUMN IF NOT EXISTS source_feature TEXT DEFAULT 'find_leads';
