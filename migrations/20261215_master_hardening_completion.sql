-- USMAN AI GTM — Master Bug Fix, Feature Completion & Production Hardening Migration
-- Rollback companion: migrations/20261215_master_hardening_completion_rollback.sql
-- Preserves all customer accounts, workspaces, leads, Maps/Enrichment/LinkedIn/Contacts history untouched.

-- ============================================================
-- 1. CRM DEAL TRUTHFULNESS & RECONCILIATION COLUMNS
-- ============================================================
ALTER TABLE crm_deals
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'UNPAID',
  ADD COLUMN IF NOT EXISTS payment_method TEXT,
  ADD COLUMN IF NOT EXISTS deal_date DATE,
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS client_user_id INTEGER,
  ADD COLUMN IF NOT EXISTS is_manual BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_legacy_unverified BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_crm_deals_truthfulness
  ON crm_deals (workspace_id, is_legacy_unverified, payment_status, stage);

-- Reconcile previously seeded sample rows (2026-10-03 Apex Global etc.) and auto-fabricated
-- $1,500 Visual Workflow deals without deleting any historical row.
UPDATE crm_deals
SET is_legacy_unverified = TRUE
WHERE is_legacy_unverified = FALSE
  AND (
    (workspace_id = 5 AND id BETWEEN 8 AND 14 AND created_at LIKE '2026-10-03%')
    OR (source = 'Visual Workflow' AND amount = 1500 AND is_manual = FALSE)
  );

-- ============================================================
-- 2. OFFICIAL YEARLY PKR PRICING & AGENCY ADD-ON SCHEMA
-- ============================================================
-- Computed from verified plan discount ratios (yearly USD / (monthly USD * 12)):
--   STARTER:      1499 * 12 * (80 / 108)  = PKR 13,324
--   PROFESSIONAL: 3999 * 12 * (177 / 228) = PKR 37,254
--   BUSINESS:     8999 * 12 * (440 / 588) = PKR 80,807
--   AGENCY:       19999 * 12 * (890 / 1188) = PKR 179,789+
INSERT INTO plan_prices (plan_key, currency, billing_interval, amount, display_price, is_starting_from, is_active, created_at, updated_at)
VALUES
  ('STARTER', 'PKR', 'yearly', 13324.00, 'PKR 13,324', FALSE, TRUE, NOW(), NOW()),
  ('PROFESSIONAL', 'PKR', 'yearly', 37254.00, 'PKR 37,254', FALSE, TRUE, NOW(), NOW()),
  ('BUSINESS', 'PKR', 'yearly', 80807.00, 'PKR 80,807', FALSE, TRUE, NOW(), NOW()),
  ('AGENCY', 'PKR', 'yearly', 179789.00, 'PKR 179,789+', TRUE, TRUE, NOW(), NOW())
ON CONFLICT (plan_key, currency, billing_interval) DO UPDATE SET
  amount = EXCLUDED.amount,
  display_price = EXCLUDED.display_price,
  is_starting_from = EXCLUDED.is_starting_from,
  is_active = TRUE,
  updated_at = NOW();

ALTER TABLE plans
  ADD COLUMN IF NOT EXISTS max_private_addons INTEGER NOT NULL DEFAULT 0;

UPDATE plans
SET max_private_addons = 2
WHERE plan_key = 'AGENCY';

ALTER TABLE payment_submissions
  ADD COLUMN IF NOT EXISTS selected_private_features_json JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE private_feature_access
  ADD COLUMN IF NOT EXISTS is_agency_addon BOOLEAN NOT NULL DEFAULT FALSE;

-- ============================================================
-- 3. PRIVATE FEATURES CLEANUP & ALL OTHER RESOURCES REGISTRATION
-- ============================================================
UPDATE private_features
SET route_path = '/app/admin/business-enrichment',
    category = 'Owner Research',
    updated_at = NOW()
WHERE feature_key = 'business_contact_enrichment_studio';

UPDATE private_features
SET name = 'Google Contacts Management Studio',
    description = 'Master Owner-only Google Contacts CSV/XLSX organizer, source sync directory, sequential GTM ID registry, and deduplicated business link manager.',
    updated_at = NOW()
WHERE feature_key = 'whatsapp_contacts_management';

UPDATE private_features
SET access_level = 'DISABLED',
    description = COALESCE(description, '') || ' [Retired from navigation — historical records preserved]',
    updated_at = NOW()
WHERE feature_key IN ('whatsapp_verification_studio', 'owner_live_research_studio')
  AND access_level != 'DISABLED';

INSERT INTO private_features (feature_key, name, category, description, access_level, route_path, created_by_user_id)
VALUES (
  'all_other_resources_research',
  'All Other Resources',
  'Owner Research',
  'Master Owner-only multi-source public web, social profile, and business directory research studio.',
  'MASTER_OWNER_ONLY',
  '/app/admin/other-resources',
  2
)
ON CONFLICT (feature_key) DO UPDATE SET
  name = EXCLUDED.name,
  category = EXCLUDED.category,
  description = EXCLUDED.description,
  route_path = EXCLUDED.route_path,
  updated_at = NOW();

-- ============================================================
-- 4. OWNER MODULE: ALL OTHER RESOURCES RESEARCH TABLES
-- ============================================================
CREATE TABLE IF NOT EXISTS owner_other_research_jobs (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  keyword TEXT NOT NULL,
  business_category TEXT,
  industry TEXT,
  country TEXT,
  city TEXT,
  target_platforms_json JSONB NOT NULL DEFAULT '["ALL"]'::jsonb,
  custom_query TEXT,
  results_limit INTEGER NOT NULL DEFAULT 25,
  status TEXT NOT NULL DEFAULT 'READY',
  queries_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  candidate_items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  current_step_index INTEGER NOT NULL DEFAULT 0,
  queries_total INTEGER NOT NULL DEFAULT 0,
  queries_completed INTEGER NOT NULL DEFAULT 0,
  candidates_total INTEGER NOT NULL DEFAULT 0,
  candidates_processed INTEGER NOT NULL DEFAULT 0,
  results_saved INTEGER NOT NULL DEFAULT 0,
  duplicates_merged INTEGER NOT NULL DEFAULT 0,
  provider_used TEXT,
  last_error TEXT,
  started_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_owner_other_jobs_owner
  ON owner_other_research_jobs (owner_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS owner_other_research_results (
  id BIGSERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  job_id TEXT REFERENCES owner_other_research_jobs(id) ON DELETE SET NULL,
  business_name TEXT NOT NULL,
  source_platform TEXT NOT NULL DEFAULT 'Web Search',
  source_url TEXT NOT NULL,
  normalized_source_url TEXT NOT NULL,
  website TEXT,
  normalized_domain TEXT,
  public_email TEXT,
  email_status TEXT NOT NULL DEFAULT 'MISSING',
  public_phone TEXT,
  normalized_phone TEXT,
  phone_status TEXT NOT NULL DEFAULT 'MISSING',
  social_profile_url TEXT,
  description TEXT,
  location_text TEXT,
  country TEXT,
  city TEXT,
  keyword TEXT,
  business_category TEXT,
  industry TEXT,
  search_query TEXT,
  discovery_provider TEXT,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_other_res_uniq
  ON owner_other_research_results (owner_user_id, normalized_source_url);

CREATE INDEX IF NOT EXISTS idx_owner_other_res_filters
  ON owner_other_research_results (owner_user_id, source_platform, country, discovered_at DESC);

-- ============================================================
-- 5. SOFTWARE BUYER DISCOVERY REPEATABLE SCHEDULE SUPPORT
-- ============================================================
ALTER TABLE owner_buyer_search_jobs
  ADD COLUMN IF NOT EXISTS is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS schedule_interval_hours INTEGER,
  ADD COLUMN IF NOT EXISTS last_scheduled_run_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS next_scheduled_run_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS include_all_categories BOOLEAN NOT NULL DEFAULT FALSE;

-- ============================================================
-- 6. SUPPORT EMAIL CONFIG CONSISTENCY
-- ============================================================
UPDATE owner_platform_settings
SET support_email = COALESCE(NULLIF(TRIM(support_email), ''), 'telegramtiktokn1@gmail.com'),
    updated_at = NOW()
WHERE id = 1;
