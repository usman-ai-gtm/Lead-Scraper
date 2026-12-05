-- USMAN AI GTM — Safe Additive Master Upgrade Migration (2026-12-03)
-- Preserves all existing tables, users, workspaces, leads, search_records, email_accounts, and subscriptions.

-- 1. MASTER OWNER PRIVATE FEATURE SYSTEM
CREATE TABLE IF NOT EXISTS private_features (
  id SERIAL PRIMARY KEY,
  feature_key TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  route_path TEXT,
  access_level TEXT NOT NULL DEFAULT 'MASTER_OWNER_ONLY',
  created_by_user_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS private_feature_access (
  id SERIAL PRIMARY KEY,
  feature_key TEXT NOT NULL REFERENCES private_features(feature_key) ON DELETE CASCADE,
  user_id INTEGER NOT NULL,
  workspace_id INTEGER,
  granted_by_user_id INTEGER,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(feature_key, user_id)
);

CREATE TABLE IF NOT EXISTS private_feature_audit_logs (
  id SERIAL PRIMARY KEY,
  feature_key TEXT NOT NULL,
  actor_user_id INTEGER NOT NULL,
  target_user_id INTEGER,
  action TEXT NOT NULL,
  previous_state JSONB,
  new_state JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_private_feature_access_user ON private_feature_access(user_id, feature_key);
CREATE INDEX IF NOT EXISTS idx_private_feature_audit_key ON private_feature_audit_logs(feature_key, created_at DESC);

INSERT INTO private_features (feature_key, name, description, route_path, access_level)
VALUES
  ('owner_live_research_studio', 'Owner Live Research Studio', 'Master Owner live business research, Google Maps discovery, Excel export, edit, and safe re-import studio.', '/app/owner-research', 'MASTER_OWNER_ONLY')
ON CONFLICT (feature_key) DO NOTHING;

-- 2. OWNER LIVE RESEARCH STUDIO
CREATE TABLE IF NOT EXISTS live_research_sessions (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  keyword TEXT NOT NULL,
  countries JSONB NOT NULL DEFAULT '[]'::jsonb,
  cities JSONB NOT NULL DEFAULT '[]'::jsonb,
  requested_quantity INTEGER NOT NULL DEFAULT 25,
  sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING',
  results_count INTEGER NOT NULL DEFAULT 0,
  errors_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS live_research_results (
  id SERIAL PRIMARY KEY,
  record_uid TEXT UNIQUE NOT NULL,
  session_id TEXT NOT NULL REFERENCES live_research_sessions(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL,
  category TEXT,
  phone TEXT,
  email TEXT,
  website TEXT,
  domain TEXT,
  address TEXT,
  city TEXT,
  country TEXT,
  maps_url TEXT,
  source_url TEXT,
  source_provider TEXT,
  verification_status TEXT NOT NULL DEFAULT 'Unknown',
  verification_checks JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_source_data JSONB,
  edited_fields JSONB,
  is_user_edited BOOLEAN NOT NULL DEFAULT false,
  researched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS live_research_imports (
  id SERIAL PRIMARY KEY,
  session_id TEXT,
  imported_by_user_id INTEGER NOT NULL,
  filename TEXT NOT NULL,
  total_rows INTEGER NOT NULL DEFAULT 0,
  updated_rows INTEGER NOT NULL DEFAULT 0,
  inserted_rows INTEGER NOT NULL DEFAULT 0,
  error_rows INTEGER NOT NULL DEFAULT 0,
  errors_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_live_research_results_session ON live_research_results(session_id);
CREATE INDEX IF NOT EXISTS idx_live_research_results_uid ON live_research_results(record_uid);

-- 3. INDEPENDENT COLD EMAIL CAMPAIGN STUDIO
CREATE TABLE IF NOT EXISTS cold_campaigns (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  sender_account_id INTEGER,
  signature_id INTEGER,
  timing_mode TEXT NOT NULL DEFAULT 'FIXED',
  fixed_delay_minutes INTEGER NOT NULL DEFAULT 4,
  random_min_minutes INTEGER NOT NULL DEFAULT 6,
  random_max_minutes INTEGER NOT NULL DEFAULT 8,
  next_send_at TIMESTAMPTZ,
  total_recipients INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cold_campaign_recipients (
  id SERIAL PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES cold_campaigns(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL,
  email TEXT NOT NULL,
  name TEXT,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  signature_id INTEGER,
  status TEXT NOT NULL DEFAULT 'Ready',
  selected BOOLEAN NOT NULL DEFAULT true,
  retry_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  idempotency_key TEXT UNIQUE,
  gmail_message_id TEXT,
  scheduled_for TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cold_campaign_send_logs (
  id SERIAL PRIMARY KEY,
  campaign_id INTEGER NOT NULL,
  recipient_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  sender_account_id INTEGER,
  status TEXT NOT NULL,
  gmail_message_id TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cold_campaigns_ws ON cold_campaigns(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_cold_recipients_campaign ON cold_campaign_recipients(campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_cold_recipients_ws ON cold_campaign_recipients(workspace_id);

-- 4. EMAIL SIGNATURE STUDIO
CREATE TABLE IF NOT EXISTS email_signatures (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT false,
  full_name TEXT,
  job_title TEXT,
  company TEXT,
  contact_email TEXT,
  whatsapp_url TEXT,
  linkedin_url TEXT,
  website_url TEXT,
  portfolio_url TEXT,
  calendly_url TEXT,
  custom_links JSONB NOT NULL DEFAULT '[]'::jsonb,
  cta_line TEXT,
  logo_url TEXT,
  layout TEXT NOT NULL DEFAULT 'classic',
  alignment TEXT NOT NULL DEFAULT 'left',
  font_size TEXT NOT NULL DEFAULT '14px',
  html_body TEXT,
  text_body TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_signatures_ws ON email_signatures(workspace_id);

-- 5. SPECIAL PLAN: 48 HOURS PER DAY 10 LEAD
CREATE TABLE IF NOT EXISTS free_48h_entitlements (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  activated_by_user_id INTEGER NOT NULL,
  activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  window1_used INTEGER NOT NULL DEFAULT 0,
  window2_used INTEGER NOT NULL DEFAULT 0,
  gemini_calls INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS free_48h_usage_logs (
  id SERIAL PRIMARY KEY,
  entitlement_id INTEGER NOT NULL REFERENCES free_48h_entitlements(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  window_number INTEGER NOT NULL,
  leads_generated INTEGER NOT NULL DEFAULT 0,
  keyword TEXT,
  provider_used TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_free_48h_user ON free_48h_entitlements(user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_free_48h_ws ON free_48h_entitlements(workspace_id, is_active);
