-- ============================================================================
-- USMAN AI GTM — Automation Control Center, Strict Email Verification,
-- 3-Layer Personalized Email Engine, Owner Business Profile & Campaign Safety
-- Purely Additive & Reversible Migration (2026-12-10)
-- ============================================================================

-- 1. Automation Runs & Persistent Queue Tables
CREATE TABLE IF NOT EXISTS automation_runs (
  id TEXT PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'QUEUED', -- QUEUED | PROCESSING | COMPLETED | FAILED | PAUSED | CANCELLED
  trigger_source TEXT NOT NULL DEFAULT 'MANUAL', -- MANUAL | CSV_UPLOAD | MANUAL_KEYWORDS | API
  target_stages JSONB NOT NULL DEFAULT '["KEYWORDS","LEAD_DISCOVERY","CONTACT_ENRICHMENT","WEBSITE_ANALYSIS","REVIEW_INTELLIGENCE","AI_PERSONALIZATION","CRM","CAMPAIGN_QUEUE"]'::jsonb,
  execution_mode TEXT NOT NULL DEFAULT 'CLOUD', -- CLOUD | LOCAL_CHROME | HYBRID
  source_filename TEXT,
  total_keywords INTEGER NOT NULL DEFAULT 0,
  unique_keywords INTEGER NOT NULL DEFAULT 0,
  duplicate_keywords_removed INTEGER NOT NULL DEFAULT 0,
  invalid_rows_rejected INTEGER NOT NULL DEFAULT 0,
  total_jobs INTEGER NOT NULL DEFAULT 0,
  queued_jobs INTEGER NOT NULL DEFAULT 0,
  processing_jobs INTEGER NOT NULL DEFAULT 0,
  completed_jobs INTEGER NOT NULL DEFAULT 0,
  failed_jobs INTEGER NOT NULL DEFAULT 0,
  skipped_jobs INTEGER NOT NULL DEFAULT 0,
  cancelled_jobs INTEGER NOT NULL DEFAULT 0,
  retrying_jobs INTEGER NOT NULL DEFAULT 0,
  concurrency_limit INTEGER NOT NULL DEFAULT 2,
  batch_size INTEGER NOT NULL DEFAULT 10,
  pause_reason TEXT,
  last_error TEXT,
  checkpoint_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_auto_runs_ws_status ON automation_runs(workspace_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS automation_jobs (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES automation_runs(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  job_type TEXT NOT NULL, -- KEYWORD_DISCOVERY | MAPS_LOCAL_CAPTURE | CONTACT_ENRICHMENT | WEBSITE_ANALYSIS | REVIEW_INTELLIGENCE | AI_PERSONALIZATION | CRM_SYNC | CAMPAIGN_STAGE | EMAIL_FOLLOWUP
  stage TEXT NOT NULL, -- KEYWORDS | LEAD_DISCOVERY | CONTACT_ENRICHMENT | WEBSITE_ANALYSIS | REVIEW_INTELLIGENCE | AI_PERSONALIZATION | CRM | CAMPAIGN_QUEUE | EMAIL_SENDING | PERFORMANCE_TRACKING
  status TEXT NOT NULL DEFAULT 'QUEUED', -- QUEUED | PROCESSING | COMPLETED | FAILED | PAUSED | CANCELLED | RETRYING
  priority INTEGER NOT NULL DEFAULT 100,
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  next_run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  idempotency_key TEXT NOT NULL,
  lead_id INTEGER,
  enrichment_item_id BIGINT,
  campaign_id INTEGER,
  keyword TEXT,
  requires_local_chrome BOOLEAN NOT NULL DEFAULT FALSE,
  checkpoint_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  result_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  locked_by TEXT,
  locked_at TIMESTAMPTZ,
  heartbeat_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(workspace_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_auto_jobs_claim ON automation_jobs(status, next_run_at, priority, created_at);
CREATE INDEX IF NOT EXISTS idx_auto_jobs_run ON automation_jobs(run_id, stage, status);
CREATE INDEX IF NOT EXISTS idx_auto_jobs_ws ON automation_jobs(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS automation_job_events (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT,
  job_id TEXT,
  workspace_id INTEGER NOT NULL,
  actor_user_id INTEGER,
  event_type TEXT NOT NULL,
  status TEXT,
  message TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_auto_job_events_ws ON automation_job_events(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_auto_job_events_run ON automation_job_events(run_id, created_at DESC);

CREATE TABLE IF NOT EXISTS automation_worker_heartbeats (
  worker_id TEXT PRIMARY KEY,
  worker_kind TEXT NOT NULL DEFAULT 'CLOUD_WORKER', -- CLOUD_WORKER | LOCAL_CHROME_AGENT | SERVERLESS_TICK
  workspace_id INTEGER,
  owner_user_id INTEGER,
  hostname TEXT,
  status TEXT NOT NULL DEFAULT 'ONLINE', -- ONLINE | IDLE | PROCESSING | DRAINING | OFFLINE
  current_job_id TEXT,
  concurrency INTEGER NOT NULL DEFAULT 2,
  processed_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  capabilities_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_error TEXT,
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS automation_settings (
  workspace_id INTEGER PRIMARY KEY,
  max_concurrency INTEGER NOT NULL DEFAULT 2,
  default_batch_size INTEGER NOT NULL DEFAULT 10,
  allow_role_based_emails BOOLEAN NOT NULL DEFAULT FALSE,
  role_email_policy_note TEXT,
  role_email_policy_updated_by INTEGER,
  role_email_policy_updated_at TIMESTAMPTZ,
  require_campaign_approval BOOLEAN NOT NULL DEFAULT TRUE,
  auto_stop_domain_on_reply BOOLEAN NOT NULL DEFAULT FALSE,
  default_jitter_min_seconds INTEGER NOT NULL DEFAULT 180,
  default_jitter_max_seconds INTEGER NOT NULL DEFAULT 540,
  hard_bounce_pause_pct NUMERIC(5,2) NOT NULL DEFAULT 2.00,
  max_consecutive_bounces INTEGER NOT NULL DEFAULT 3,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Strict Source-Backed Email Extraction & 10-State Verification
CREATE TABLE IF NOT EXISTS email_evidences (
  id BIGSERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  lead_id INTEGER,
  enrichment_item_id BIGINT,
  business_name TEXT,
  business_domain TEXT,
  email TEXT,
  email_domain TEXT,
  source_url TEXT,
  source_page_type TEXT NOT NULL DEFAULT 'NONE', -- GOOGLE_MAPS_LISTING | HOMEPAGE | CONTACT_PAGE | ABOUT_PAGE | COMPANY_PAGE | NONE
  evidence_text TEXT,
  extracted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verification_status TEXT NOT NULL DEFAULT 'NOT_FOUND', -- SOURCE_CONFIRMED | SYNTAX_VALID | DOMAIN_MX_VALID | MAILBOX_UNCONFIRMED | CATCH_ALL_OR_UNKNOWN | INVALID | DISPOSABLE | ROLE_BASED | NOT_FOUND | MANUAL_REVIEW
  syntax_valid BOOLEAN NOT NULL DEFAULT FALSE,
  mx_valid BOOLEAN NOT NULL DEFAULT FALSE,
  is_disposable BOOLEAN NOT NULL DEFAULT FALSE,
  is_role_based BOOLEAN NOT NULL DEFAULT FALSE,
  is_catch_all BOOLEAN NOT NULL DEFAULT FALSE,
  is_guessed_rejected BOOLEAN NOT NULL DEFAULT FALSE,
  sending_eligible BOOLEAN NOT NULL DEFAULT FALSE,
  eligibility_status TEXT NOT NULL DEFAULT 'EMAIL_NOT_ELIGIBLE', -- ELIGIBLE | EMAIL_NOT_ELIGIBLE
  eligibility_reason TEXT,
  last_verified_at TIMESTAMPTZ,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_evidences_ws_lead ON email_evidences(workspace_id, lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_evidences_ws_status ON email_evidences(workspace_id, verification_status, sending_eligible);

-- 3. 3-Layer Personalized Email Engine & Internal Evidence Audit Records
CREATE TABLE IF NOT EXISTS personalized_email_drafts (
  id TEXT PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER,
  run_id TEXT,
  lead_id INTEGER,
  enrichment_item_id BIGINT,
  campaign_id INTEGER,
  business_name TEXT NOT NULL,
  recipient_email TEXT,
  step_number INTEGER NOT NULL DEFAULT 1,
  step_day INTEGER NOT NULL DEFAULT 1,
  thread_mode TEXT NOT NULL DEFAULT 'NEW_THREAD', -- NEW_THREAD | SAME_THREAD_REPLY
  subject TEXT,
  plain_text_body TEXT,
  word_count INTEGER NOT NULL DEFAULT 0,
  flesch_kincaid_grade NUMERIC(5,2),
  generation_status TEXT NOT NULL DEFAULT 'READY', -- READY | GENERATION_NEEDS_EVIDENCE | BLOCKED_SPAM_RULES | APPROVED | REJECTED
  approval_status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL', -- PENDING_APPROVAL | APPROVED | EDITED_AND_APPROVED | REJECTED
  approved_by_user_id INTEGER,
  approved_at TIMESTAMPTZ,
  layer1_observation TEXT,
  layer2_problem_interpretation TEXT,
  layer3_proposed_value TEXT,
  layer3_soft_cta TEXT,
  confidence_level TEXT NOT NULL DEFAULT 'Low',
  spintax_variant_index INTEGER NOT NULL DEFAULT 0,
  fingerprint_hash TEXT,
  validation_flags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  evidence_summary_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pers_drafts_ws_run ON personalized_email_drafts(workspace_id, run_id, step_number);
CREATE INDEX IF NOT EXISTS idx_pers_drafts_ws_lead ON personalized_email_drafts(workspace_id, lead_id, step_number);

CREATE TABLE IF NOT EXISTS email_personalization_evidences (
  id BIGSERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  draft_id TEXT NOT NULL REFERENCES personalized_email_drafts(id) ON DELETE CASCADE,
  lead_id INTEGER,
  business_name TEXT NOT NULL,
  source_url TEXT,
  source_type TEXT NOT NULL,
  observation TEXT NOT NULL,
  evidence_text TEXT NOT NULL,
  problem_interpretation TEXT,
  proposed_value TEXT,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pers_evid_draft ON email_personalization_evidences(draft_id);

-- 4. Domain-Level Suppressions & Campaign Circuit Breaker Audit
CREATE TABLE IF NOT EXISTS domain_suppressions (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  domain TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'UNSUBSCRIBED_DOMAIN',
  source_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(workspace_id, domain)
);

CREATE TABLE IF NOT EXISTS campaign_circuit_breaker_events (
  id BIGSERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  campaign_id INTEGER,
  sender_account_id INTEGER,
  trigger_type TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  action_taken TEXT NOT NULL DEFAULT 'AUTO_PAUSED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cb_events_ws ON campaign_circuit_breaker_events(workspace_id, created_at DESC);

-- 5. Safe Additive Columns on Existing Tables (Preserving 100% of Live Data)
ALTER TABLE workspace_profiles
  ADD COLUMN IF NOT EXISTS is_owner_profile BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS autofill_sources_json JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS autofill_last_previewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS autofill_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS offer_summary TEXT,
  ADD COLUMN IF NOT EXISTS ideal_customer_profile TEXT,
  ADD COLUMN IF NOT EXISTS pain_points_solved TEXT,
  ADD COLUMN IF NOT EXISTS case_studies_proof TEXT,
  ADD COLUMN IF NOT EXISTS cta_preference TEXT,
  ADD COLUMN IF NOT EXISTS sender_name TEXT,
  ADD COLUMN IF NOT EXISTS sender_role TEXT;

ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS email_status_v2 TEXT,
  ADD COLUMN IF NOT EXISTS email_evidence_id BIGINT,
  ADD COLUMN IF NOT EXISTS personalization_status_v2 TEXT,
  ADD COLUMN IF NOT EXISTS automation_run_id TEXT;

ALTER TABLE cold_campaigns
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
  ADD COLUMN IF NOT EXISTS approved_by_user_id INTEGER,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dry_run_only BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS plain_text_first_touch BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS disable_open_tracking BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS disable_click_tracking BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS esp_matching_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS min_jitter_seconds INTEGER NOT NULL DEFAULT 180,
  ADD COLUMN IF NOT EXISTS max_jitter_seconds INTEGER NOT NULL DEFAULT 540,
  ADD COLUMN IF NOT EXISTS send_window_start_hour INTEGER NOT NULL DEFAULT 8,
  ADD COLUMN IF NOT EXISTS send_window_end_hour INTEGER NOT NULL DEFAULT 17,
  ADD COLUMN IF NOT EXISTS send_weekdays_only BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS bounce_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS consecutive_bounces INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hard_bounce_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pause_reason TEXT;

ALTER TABLE cold_campaign_recipients
  ADD COLUMN IF NOT EXISTS step_number INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS parent_message_id TEXT,
  ADD COLUMN IF NOT EXISTS gmail_thread_id TEXT,
  ADD COLUMN IF NOT EXISTS in_reply_to_header TEXT,
  ADD COLUMN IF NOT EXISTS references_header TEXT,
  ADD COLUMN IF NOT EXISTS recipient_mx_provider TEXT,
  ADD COLUMN IF NOT EXISTS bounced BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS bounce_type TEXT,
  ADD COLUMN IF NOT EXISTS bounce_reason TEXT,
  ADD COLUMN IF NOT EXISTS email_verification_status TEXT,
  ADD COLUMN IF NOT EXISTS sending_eligible BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS personalized_draft_id TEXT;

ALTER TABLE email_accounts
  ADD COLUMN IF NOT EXISTS domain_name TEXT,
  ADD COLUMN IF NOT EXISTS warmup_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS warmup_completed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS esp_provider TEXT DEFAULT 'GOOGLE',
  ADD COLUMN IF NOT EXISTS consecutive_bounces INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hard_bounces_total INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sent_total INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pause_reason TEXT;
