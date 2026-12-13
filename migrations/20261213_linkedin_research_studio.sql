-- USMAN AI GTM — Master Owner-Only LinkedIn Public Profile Research & Enrichment System (Additive Migration)
-- Reversible rollback companion: migrations/20261213_linkedin_research_studio_rollback.sql
-- Preserves all existing users, leads, workspaces, Google Maps sessions, and enrichment records untouched.

-- 1. MODULE A: LinkedIn Profile URL Research Studio tables
CREATE TABLE IF NOT EXISTS linkedin_research_sessions (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT', -- DRAFT | QUEUED | RUNNING | PAUSED | STOPPED | COMPLETED | COMPLETED_WITH_ERRORS | FAILED
  automation_run_id TEXT,
  preferred_provider TEXT DEFAULT 'AUTO', -- AUTO | serpapi | serper | tavily | exa
  include_variations BOOLEAN NOT NULL DEFAULT TRUE,
  default_max_results INTEGER NOT NULL DEFAULT 15,
  total_keywords INTEGER NOT NULL DEFAULT 0,
  processed_keywords INTEGER NOT NULL DEFAULT 0,
  pending_keywords INTEGER NOT NULL DEFAULT 0,
  failed_keywords INTEGER NOT NULL DEFAULT 0,
  queries_executed INTEGER NOT NULL DEFAULT 0,
  total_urls_discovered INTEGER NOT NULL DEFAULT 0,
  unique_profiles INTEGER NOT NULL DEFAULT 0,
  duplicate_urls INTEGER NOT NULL DEFAULT 0,
  current_keyword_id BIGINT,
  current_keyword_text TEXT,
  last_error TEXT,
  checkpoint_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_li_res_sessions_owner
  ON linkedin_research_sessions (owner_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS linkedin_keyword_items (
  id BIGSERIAL PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES linkedin_research_sessions(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 1,
  keyword TEXT NOT NULL,
  max_results INTEGER NOT NULL DEFAULT 15,
  status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING | QUEUED | PROCESSING | COMPLETED | FAILED | PAUSED | STOPPED
  queries_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  queries_executed INTEGER NOT NULL DEFAULT 0,
  profiles_found INTEGER NOT NULL DEFAULT 0,
  duplicates_skipped INTEGER NOT NULL DEFAULT 0,
  provider_used TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  last_processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_li_kw_items_session
  ON linkedin_keyword_items (session_id, sort_order ASC);

CREATE TABLE IF NOT EXISTS linkedin_profile_urls (
  id BIGSERIAL PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES linkedin_research_sessions(id) ON DELETE CASCADE,
  keyword_item_id BIGINT REFERENCES linkedin_keyword_items(id) ON DELETE SET NULL,
  owner_user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  keyword TEXT NOT NULL,
  search_query TEXT,
  search_provider TEXT,
  raw_url TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  normalized_profile_key TEXT NOT NULL,
  search_title TEXT,
  search_snippet TEXT,
  parsed_name TEXT,
  parsed_headline TEXT,
  parsed_company TEXT,
  parsed_location TEXT,
  import_source TEXT NOT NULL DEFAULT 'SEARCH_INDEX', -- SEARCH_INDEX | CSV_IMPORT
  status TEXT NOT NULL DEFAULT 'SAVED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(session_id, normalized_profile_key)
);

CREATE INDEX IF NOT EXISTS idx_li_profile_urls_session
  ON linkedin_profile_urls (session_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_li_profile_urls_owner_key
  ON linkedin_profile_urls (owner_user_id, normalized_profile_key);

CREATE TABLE IF NOT EXISTS linkedin_search_logs (
  id BIGSERIAL PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES linkedin_research_sessions(id) ON DELETE CASCADE,
  keyword_item_id BIGINT,
  event_type TEXT NOT NULL,
  provider TEXT,
  query_text TEXT,
  results_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'INFO', -- INFO | SUCCESS | WARN | ERROR
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_li_search_logs_session
  ON linkedin_search_logs (session_id, id DESC);

-- 2. MODULE B: LinkedIn Profile Data Enrichment tables
CREATE TABLE IF NOT EXISTS linkedin_enrichment_batches (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  source_research_session_id TEXT REFERENCES linkedin_research_sessions(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'RESEARCH_SESSION', -- RESEARCH_SESSION | CSV_UPLOAD | AUTOPILOT
  status TEXT NOT NULL DEFAULT 'READY', -- IMPORTING | READY | RUNNING | PAUSED | STOPPED | COMPLETED | COMPLETED_WITH_ERRORS | ERROR
  batch_size INTEGER NOT NULL DEFAULT 5,
  concurrency_limit INTEGER NOT NULL DEFAULT 2,
  rate_limit_ms INTEGER NOT NULL DEFAULT 800,
  total_profiles INTEGER NOT NULL DEFAULT 0,
  duplicate_profiles INTEGER NOT NULL DEFAULT 0,
  invalid_rows INTEGER NOT NULL DEFAULT 0,
  processed_profiles INTEGER NOT NULL DEFAULT 0,
  fully_enriched INTEGER NOT NULL DEFAULT 0,
  partially_enriched INTEGER NOT NULL DEFAULT 0,
  failed_profiles INTEGER NOT NULL DEFAULT 0,
  pending_profiles INTEGER NOT NULL DEFAULT 0,
  with_email INTEGER NOT NULL DEFAULT 0,
  with_verified_email INTEGER NOT NULL DEFAULT 0,
  with_website INTEGER NOT NULL DEFAULT 0,
  with_company INTEGER NOT NULL DEFAULT 0,
  with_title INTEGER NOT NULL DEFAULT 0,
  with_location INTEGER NOT NULL DEFAULT 0,
  current_item_id BIGINT,
  current_profile_url TEXT,
  last_error TEXT,
  checkpoint_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_li_enrich_batches_owner
  ON linkedin_enrichment_batches (owner_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS linkedin_enrichment_items (
  id BIGSERIAL PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES linkedin_enrichment_batches(id) ON DELETE CASCADE,
  source_profile_url_id BIGINT REFERENCES linkedin_profile_urls(id) ON DELETE SET NULL,
  owner_user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  original_keyword TEXT,
  linkedin_url TEXT NOT NULL,
  normalized_profile_key TEXT NOT NULL,
  job_status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING | PROCESSING | COMPLETED | FAILED | SKIPPED
  enrichment_level TEXT NOT NULL DEFAULT 'PENDING', -- PENDING | FULL | PARTIAL | FAILED
  is_duplicate BOOLEAN NOT NULL DEFAULT FALSE,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  worker_lock_id TEXT,
  locked_at TIMESTAMPTZ,
  full_name TEXT,
  headline TEXT,
  job_title TEXT,
  company_name TEXT,
  industry TEXT,
  location TEXT,
  about_summary TEXT,
  company_website TEXT,
  company_domain TEXT,
  email TEXT,
  email_type TEXT NOT NULL DEFAULT 'UNKNOWN', -- BUSINESS | PERSONAL | UNKNOWN
  email_verification_status TEXT NOT NULL DEFAULT 'Not Found', -- Valid | Invalid | Risky | Unknown | Not Found
  email_syntax_valid BOOLEAN NOT NULL DEFAULT FALSE,
  email_mx_valid BOOLEAN NOT NULL DEFAULT FALSE,
  email_mx_checked BOOLEAN NOT NULL DEFAULT FALSE,
  email_provider_checked TEXT,
  email_is_linkedin_public BOOLEAN NOT NULL DEFAULT FALSE,
  profile_source TEXT,
  profile_source_url TEXT,
  email_source_url TEXT,
  provider_used TEXT,
  confidence_level TEXT NOT NULL DEFAULT 'LOW', -- HIGH | MEDIUM | LOW
  enrichment_sources_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  has_email BOOLEAN NOT NULL DEFAULT FALSE,
  has_job_title BOOLEAN NOT NULL DEFAULT FALSE,
  has_company BOOLEAN NOT NULL DEFAULT FALSE,
  has_location BOOLEAN NOT NULL DEFAULT FALSE,
  has_website BOOLEAN NOT NULL DEFAULT FALSE,
  collected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(batch_id, normalized_profile_key)
);

CREATE INDEX IF NOT EXISTS idx_li_enrich_items_batch_status
  ON linkedin_enrichment_items (batch_id, job_status, id ASC);
CREATE INDEX IF NOT EXISTS idx_li_enrich_items_flags
  ON linkedin_enrichment_items (batch_id, has_email, has_company, has_job_title, has_location, has_website, enrichment_level);

CREATE TABLE IF NOT EXISTS linkedin_enrichment_logs (
  id BIGSERIAL PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES linkedin_enrichment_batches(id) ON DELETE CASCADE,
  item_id BIGINT,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'INFO',
  provider TEXT,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_li_enrich_logs_batch
  ON linkedin_enrichment_logs (batch_id, id DESC);

-- 3. Autopilot optional LinkedIn source column
ALTER TABLE autopilot_campaigns
  ADD COLUMN IF NOT EXISTS include_linkedin_source BOOLEAN NOT NULL DEFAULT FALSE;

-- 4. Private Features registry entries (Strictly MASTER_OWNER_ONLY by default)
INSERT INTO private_features (feature_key, name, category, description, access_level, route_path)
VALUES
  (
    'linkedin_research_studio',
    'LinkedIn Research Studio',
    'Owner Research',
    'Master Owner-only Module A: Discover publicly indexed linkedin.com/in/ URLs via authorized search providers with checkpoints and exports.',
    'MASTER_OWNER_ONLY',
    '/app/admin/linkedin-research'
  ),
  (
    'linkedin_profile_enrichment',
    'LinkedIn Profile Data Enrichment',
    'Owner Research',
    'Master Owner-only Module B: Authorized profile metadata enrichment, official company email discovery & verification, filtering, and exports.',
    'MASTER_OWNER_ONLY',
    '/app/admin/linkedin-enrichment'
  )
ON CONFLICT (feature_key) DO UPDATE SET
  name = EXCLUDED.name,
  category = EXCLUDED.category,
  description = EXCLUDED.description,
  route_path = EXCLUDED.route_path;
