-- USMAN AI GTM — Ultimate Master Engineering, Restoration & AI Autopilot (Additive Migration)
-- Reversible companion: migrations/20261212_ultimate_master_autopilot_rollback.sql

-- 1. Part 2: Optional public rating, review_count & photo_url on enrichment_items (preserves all existing 30,003 rows untouched)
ALTER TABLE enrichment_items
  ADD COLUMN IF NOT EXISTS rating REAL,
  ADD COLUMN IF NOT EXISTS review_count INTEGER,
  ADD COLUMN IF NOT EXISTS photo_url TEXT;

-- 2. Part 3: Honest Automation Run waiting state
ALTER TABLE automation_runs
  ADD COLUMN IF NOT EXISTS waiting_reason TEXT;

-- 3. Part 4: Visual Workflow lifecycle status & execution checkpoint recovery
ALTER TABLE workflow_definitions
  ADD COLUMN IF NOT EXISTS status VARCHAR(24) NOT NULL DEFAULT 'DRAFT';

UPDATE workflow_definitions
SET status = CASE WHEN is_active = TRUE THEN 'ACTIVE' ELSE 'DRAFT' END
WHERE status = 'DRAFT' AND is_active = TRUE;

ALTER TABLE workflow_executions
  ADD COLUMN IF NOT EXISTS checkpoint_json JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS last_failed_node_id VARCHAR(120);

-- 4. Part 5: AI GTM Autopilot tables
CREATE TABLE IF NOT EXISTS autopilot_campaigns (
  id VARCHAR(64) PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  name VARCHAR(180) NOT NULL,
  industry VARCHAR(160),
  business_type VARCHAR(160),
  target_country VARCHAR(160) DEFAULT 'United States',
  target_city VARCHAR(160),
  target_profile TEXT,
  campaign_objective TEXT,
  exclusions TEXT,
  desired_leads INTEGER NOT NULL DEFAULT 25,
  raw_keywords_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_plan_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  scoring_rules_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  enabled_stages_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  execution_mode VARCHAR(24) NOT NULL DEFAULT 'CLOUD',
  approval_mode BOOLEAN NOT NULL DEFAULT TRUE,
  auto_send_approved BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
  automation_run_id VARCHAR(64),
  metrics_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_autopilot_campaigns_ws
  ON autopilot_campaigns (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS website_audit_reports (
  id VARCHAR(64) PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  lead_id INTEGER,
  autopilot_campaign_id VARCHAR(64),
  website_url TEXT NOT NULL,
  normalized_domain VARCHAR(200),
  http_status INTEGER,
  measured_latency_ms INTEGER,
  page_title TEXT,
  meta_description TEXT,
  has_cta BOOLEAN NOT NULL DEFAULT FALSE,
  has_mobile_viewport BOOLEAN NOT NULL DEFAULT FALSE,
  has_contact_link BOOLEAN NOT NULL DEFAULT FALSE,
  has_email_or_phone BOOLEAN NOT NULL DEFAULT FALSE,
  broken_links_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  seo_issues_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  trust_signals_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  observed_issues_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  audit_summary TEXT,
  confidence_level VARCHAR(24) NOT NULL DEFAULT 'MEDIUM',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_website_audits_ws_lead
  ON website_audit_reports (workspace_id, lead_id, created_at DESC);

CREATE TABLE IF NOT EXISTS email_replies (
  id VARCHAR(64) PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  campaign_id INTEGER,
  recipient_id INTEGER,
  lead_id INTEGER,
  sender_email VARCHAR(255),
  recipient_email VARCHAR(255) NOT NULL,
  subject TEXT,
  reply_text TEXT NOT NULL,
  classification VARCHAR(48) NOT NULL DEFAULT 'Other',
  confidence NUMERIC(5,2) NOT NULL DEFAULT 0.70,
  suggested_reply_subject TEXT,
  suggested_reply_body TEXT,
  reply_status VARCHAR(32) NOT NULL DEFAULT 'REVIEW_REQUIRED',
  followups_stopped BOOLEAN NOT NULL DEFAULT FALSE,
  crm_updated BOOLEAN NOT NULL DEFAULT FALSE,
  source_method VARCHAR(32) NOT NULL DEFAULT 'MANUAL_OR_WEBHOOK',
  external_message_id VARCHAR(200),
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_replies_ws
  ON email_replies (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS proposal_meeting_briefs (
  id VARCHAR(64) PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  lead_id INTEGER,
  deal_id INTEGER,
  business_name VARCHAR(200) NOT NULL,
  requirements_summary TEXT,
  recommended_services_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  proposal_subject TEXT,
  proposal_body TEXT,
  meeting_prep_notes TEXT,
  approval_status VARCHAR(32) NOT NULL DEFAULT 'PENDING_APPROVAL',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_proposal_briefs_ws
  ON proposal_meeting_briefs (workspace_id, created_at DESC);

-- 5. Part 6: Inbound Client Attraction Automation tables
CREATE TABLE IF NOT EXISTS content_studio_posts (
  id VARCHAR(64) PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  platform VARCHAR(40) NOT NULL,
  topic VARCHAR(200) NOT NULL,
  title VARCHAR(240),
  body TEXT NOT NULL,
  hashtags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  scheduled_for TIMESTAMPTZ,
  approval_status VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
  evidence_source TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_content_posts_ws
  ON content_studio_posts (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS lead_magnet_audits (
  id VARCHAR(64) PRIMARY KEY,
  owner_workspace_id INTEGER NOT NULL DEFAULT 5,
  website_url TEXT NOT NULL,
  normalized_domain VARCHAR(200),
  contact_name VARCHAR(160) NOT NULL,
  contact_email VARCHAR(255),
  contact_phone VARCHAR(60),
  company_name VARCHAR(200),
  consent_given BOOLEAN NOT NULL DEFAULT TRUE,
  audit_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  lead_score INTEGER NOT NULL DEFAULT 0,
  crm_lead_id INTEGER,
  ip_address VARCHAR(80),
  status VARCHAR(32) NOT NULL DEFAULT 'COMPLETED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lead_magnet_audits_created
  ON lead_magnet_audits (created_at DESC);

CREATE TABLE IF NOT EXISTS public_inbound_settings (
  workspace_id INTEGER PRIMARY KEY,
  brand_name VARCHAR(180) NOT NULL DEFAULT 'USMAN AI GTM',
  tagline TEXT DEFAULT 'Verified B2B Lead Intelligence, Enrichment & Outreach Automation',
  whatsapp_number VARCHAR(40),
  services_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  audit_magnet_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  whatsapp_assistant_mode VARCHAR(32) NOT NULL DEFAULT 'CLICK_TO_CHAT',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public_inbound_settings (workspace_id, brand_name, services_json, audit_magnet_enabled, whatsapp_assistant_mode)
VALUES (
  5,
  'USMAN AI GTM',
  '["B2B Lead Discovery & Multi-Source Contact Verification","AI Website Intelligence & Conversion Audits","Personalized Cold Email Infrastructure & Gmail Health","Visual Workflow & CRM Pipeline Automation"]'::jsonb,
  TRUE,
  'CLICK_TO_CHAT'
)
ON CONFLICT (workspace_id) DO NOTHING;

-- 6. Feature Catalog & Plan Entitlements for AI GTM Autopilot & Inbound Studio
INSERT INTO feature_catalog (feature_key, name, category, description, min_plan_key, is_owner_controlled_release, sort_order)
VALUES
  ('ai_gtm_autopilot', 'AI GTM Autopilot', 'Automation & AI', 'End-to-end AI campaign planner, website intelligence audit, scoring, reply triage, proposals & daily report', 'STARTER', FALSE, 74),
  ('inbound_growth_studio', 'Inbound Growth & Content Studio', 'Campaigns & Outreach', 'AI Content Studio, Free Website Audit Lead Magnet, and WhatsApp Inbound Contact Hub', 'STARTER', FALSE, 64)
ON CONFLICT (feature_key) DO UPDATE SET
  name = EXCLUDED.name,
  category = EXCLUDED.category,
  description = EXCLUDED.description,
  min_plan_key = EXCLUDED.min_plan_key,
  sort_order = EXCLUDED.sort_order;

INSERT INTO plan_features (plan_key, feature_key, is_enabled)
VALUES
  ('STARTER', 'ai_gtm_autopilot', TRUE),
  ('PROFESSIONAL', 'ai_gtm_autopilot', TRUE),
  ('BUSINESS', 'ai_gtm_autopilot', TRUE),
  ('AGENCY', 'ai_gtm_autopilot', TRUE),
  ('OWNER_LIFETIME', 'ai_gtm_autopilot', TRUE),
  ('STARTER', 'inbound_growth_studio', TRUE),
  ('PROFESSIONAL', 'inbound_growth_studio', TRUE),
  ('BUSINESS', 'inbound_growth_studio', TRUE),
  ('AGENCY', 'inbound_growth_studio', TRUE),
  ('OWNER_LIFETIME', 'inbound_growth_studio', TRUE)
ON CONFLICT (plan_key, feature_key) DO NOTHING;
