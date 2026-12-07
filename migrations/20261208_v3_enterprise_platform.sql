-- ============================================================================
-- USMAN AI GTM — v3 Enterprise Platform Migration (Additive & Reversible)
-- Preserves 100% of existing users, leads, workspaces, Maps Studio, and
-- Business Contact Enrichment Studio records without destructive mutations.
-- ============================================================================

-- 1. Normalized Plan Catalogue & Pricing Tables (Dual Market: PKR & USD)
CREATE TABLE IF NOT EXISTS plans (
  plan_key VARCHAR(40) PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  tagline TEXT,
  description TEXT,
  inherits_plan_key VARCHAR(40) REFERENCES plans(plan_key) ON DELETE SET NULL,
  is_active_offering BOOLEAN NOT NULL DEFAULT TRUE,
  is_legacy BOOLEAN NOT NULL DEFAULT FALSE,
  is_owner_plan BOOLEAN NOT NULL DEFAULT FALSE,
  is_visible_public BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  badge_text VARCHAR(60),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS plan_prices (
  id SERIAL PRIMARY KEY,
  plan_key VARCHAR(40) NOT NULL REFERENCES plans(plan_key) ON DELETE CASCADE,
  currency VARCHAR(10) NOT NULL, -- 'PKR' | 'USD'
  billing_interval VARCHAR(20) NOT NULL DEFAULT 'monthly',
  amount NUMERIC(12,2) NOT NULL,
  display_price VARCHAR(60) NOT NULL,
  is_starting_from BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(plan_key, currency, billing_interval)
);

CREATE TABLE IF NOT EXISTS feature_catalog (
  feature_key VARCHAR(80) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  category VARCHAR(60) NOT NULL,
  description TEXT NOT NULL,
  min_plan_key VARCHAR(40),
  is_owner_controlled_release BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS plan_features (
  plan_key VARCHAR(40) NOT NULL REFERENCES plans(plan_key) ON DELETE CASCADE,
  feature_key VARCHAR(80) NOT NULL REFERENCES feature_catalog(feature_key) ON DELETE CASCADE,
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  PRIMARY KEY (plan_key, feature_key)
);

CREATE TABLE IF NOT EXISTS plan_quota_defaults (
  plan_key VARCHAR(40) NOT NULL REFERENCES plans(plan_key) ON DELETE CASCADE,
  quota_key VARCHAR(80) NOT NULL,
  default_limit INTEGER, -- NULL = unlimited / custom-managed
  label VARCHAR(120) NOT NULL,
  unit VARCHAR(40) NOT NULL DEFAULT 'count',
  PRIMARY KEY (plan_key, quota_key)
);

-- 2. Global Platform Release Flags (e.g. Master Owner Maps Research Studio Release Gate)
CREATE TABLE IF NOT EXISTS platform_release_flags (
  flag_key VARCHAR(80) PRIMARY KEY,
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT,
  updated_by_user_id INTEGER,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Authoritative Customer Subscriptions, Overrides, Usage Limits & Counters
CREATE TABLE IF NOT EXISTS customer_subscriptions (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE,
  workspace_id INTEGER,
  plan_key VARCHAR(40) NOT NULL REFERENCES plans(plan_key),
  billing_currency VARCHAR(10) NOT NULL DEFAULT 'USD',
  billing_amount NUMERIC(12,2) DEFAULT 0,
  billing_interval VARCHAR(20) NOT NULL DEFAULT 'monthly',
  status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE', -- ACTIVE | PENDING | EXPIRED | SUSPENDED | CANCELLED
  is_legacy BOOLEAN NOT NULL DEFAULT FALSE,
  legacy_plan_code VARCHAR(40),
  activated_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  activated_by_user_id INTEGER,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscription_history (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  workspace_id INTEGER,
  previous_plan_key VARCHAR(40),
  new_plan_key VARCHAR(40) NOT NULL,
  billing_currency VARCHAR(10) NOT NULL DEFAULT 'USD',
  billing_amount NUMERIC(12,2),
  action VARCHAR(60) NOT NULL,
  reason TEXT,
  actor_user_id INTEGER,
  metadata_json JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS legacy_migration_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  previous_legacy_plan VARCHAR(40) NOT NULL,
  target_plan_key VARCHAR(40) NOT NULL,
  billing_currency VARCHAR(10) NOT NULL DEFAULT 'USD',
  actor_user_id INTEGER NOT NULL,
  notes TEXT,
  snapshot_json JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS feature_overrides (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  feature_key VARCHAR(80) NOT NULL,
  is_allowed BOOLEAN NOT NULL DEFAULT TRUE,
  reason TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  granted_by_user_id INTEGER NOT NULL,
  revoked_by_user_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_feature_overrides_user ON feature_overrides(user_id, feature_key);

CREATE TABLE IF NOT EXISTS usage_limits (
  user_id INTEGER NOT NULL,
  quota_key VARCHAR(80) NOT NULL,
  limit_value INTEGER, -- NULL = use plan default, -1 = unlimited
  updated_by_user_id INTEGER,
  reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, quota_key)
);

CREATE TABLE IF NOT EXISTS usage_counters (
  user_id INTEGER NOT NULL,
  period_key VARCHAR(24) NOT NULL, -- e.g. '2026-12' (monthly) or '2026-12-08' (daily) or 'lifetime'
  quota_key VARCHAR(80) NOT NULL,
  used_value INTEGER NOT NULL DEFAULT 0,
  reset_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, period_key, quota_key)
);

CREATE TABLE IF NOT EXISTS feature_access_audit_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER,
  workspace_id INTEGER,
  feature_key VARCHAR(80) NOT NULL,
  allowed BOOLEAN NOT NULL,
  reason TEXT,
  route_path TEXT,
  plan_key VARCHAR(40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_feature_access_audit_created ON feature_access_audit_logs(created_at DESC);

-- 4. Original Visual Workflow Automation Engine Tables
CREATE TABLE IF NOT EXISTS workflow_definitions (
  id VARCHAR(64) PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  owner_user_id INTEGER NOT NULL,
  name VARCHAR(160) NOT NULL,
  description TEXT,
  category VARCHAR(60) DEFAULT 'GTM Automation',
  trigger_type VARCHAR(40) NOT NULL DEFAULT 'MANUAL', -- MANUAL | WEBHOOK | SCHEDULE | LEAD_CREATED | ENRICHED | DEAL_MOVED
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  current_version INTEGER NOT NULL DEFAULT 1,
  nodes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  edges_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_run_at TIMESTAMPTZ,
  last_run_status VARCHAR(32),
  total_runs INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_workflow_defs_ws ON workflow_definitions(workspace_id, is_active);

CREATE TABLE IF NOT EXISTS workflow_versions (
  id SERIAL PRIMARY KEY,
  workflow_id VARCHAR(64) NOT NULL REFERENCES workflow_definitions(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  nodes_json JSONB NOT NULL,
  edges_json JSONB NOT NULL,
  settings_json JSONB DEFAULT '{}'::jsonb,
  created_by_user_id INTEGER,
  change_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(workflow_id, version_number)
);

CREATE TABLE IF NOT EXISTS workflow_executions (
  id VARCHAR(64) PRIMARY KEY,
  workflow_id VARCHAR(64) NOT NULL REFERENCES workflow_definitions(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL,
  triggered_by_user_id INTEGER,
  trigger_source VARCHAR(40) NOT NULL DEFAULT 'MANUAL',
  status VARCHAR(32) NOT NULL DEFAULT 'RUNNING', -- RUNNING | COMPLETED | FAILED | CANCELLED
  input_payload_json JSONB DEFAULT '{}'::jsonb,
  output_payload_json JSONB DEFAULT '{}'::jsonb,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  duration_ms INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_workflow_execs_wf ON workflow_executions(workflow_id, started_at DESC);

CREATE TABLE IF NOT EXISTS workflow_node_runs (
  id SERIAL PRIMARY KEY,
  execution_id VARCHAR(64) NOT NULL REFERENCES workflow_executions(id) ON DELETE CASCADE,
  node_id VARCHAR(80) NOT NULL,
  node_type VARCHAR(80) NOT NULL,
  node_label VARCHAR(160),
  status VARCHAR(32) NOT NULL DEFAULT 'SUCCESS', -- SUCCESS | FAILED | SKIPPED
  input_json JSONB DEFAULT '{}'::jsonb,
  output_json JSONB DEFAULT '{}'::jsonb,
  error_message TEXT,
  duration_ms INTEGER DEFAULT 0,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_workflow_node_runs_exec ON workflow_node_runs(execution_id);

CREATE TABLE IF NOT EXISTS workflow_webhook_tokens (
  token VARCHAR(120) PRIMARY KEY,
  workflow_id VARCHAR(64) NOT NULL REFERENCES workflow_definitions(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_triggered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. AI Agent Builder Tables (Business+ Tier)
CREATE TABLE IF NOT EXISTS ai_agents (
  id VARCHAR(64) PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  owner_user_id INTEGER NOT NULL,
  name VARCHAR(120) NOT NULL,
  role_title VARCHAR(160) DEFAULT 'GTM Revenue Analyst',
  instructions TEXT NOT NULL,
  provider_key VARCHAR(40) NOT NULL DEFAULT 'gemini',
  model_name VARCHAR(120),
  temperature NUMERIC(3,2) DEFAULT 0.30,
  max_tokens INTEGER DEFAULT 1200,
  enabled_tools_json JSONB NOT NULL DEFAULT '["read_leads","analyze_reviews"]'::jsonb,
  require_approval_for_mutations BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_agents_ws ON ai_agents(workspace_id);

CREATE TABLE IF NOT EXISTS ai_agent_knowledge_docs (
  id SERIAL PRIMARY KEY,
  agent_id VARCHAR(64) NOT NULL REFERENCES ai_agents(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL,
  title VARCHAR(200) NOT NULL,
  content_text TEXT NOT NULL,
  chunks_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_agent_memory (
  id SERIAL PRIMARY KEY,
  agent_id VARCHAR(64) NOT NULL REFERENCES ai_agents(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL,
  memory_key VARCHAR(120) NOT NULL,
  memory_value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(agent_id, memory_key)
);

CREATE TABLE IF NOT EXISTS ai_agent_executions (
  id VARCHAR(64) PRIMARY KEY,
  agent_id VARCHAR(64) NOT NULL REFERENCES ai_agents(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  prompt_text TEXT NOT NULL,
  response_text TEXT,
  provider_used VARCHAR(60),
  model_used VARCHAR(120),
  input_tokens INTEGER DEFAULT 0,
  output_tokens INTEGER DEFAULT 0,
  estimated_cost_usd NUMERIC(10,6) DEFAULT 0,
  latency_ms INTEGER DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'COMPLETED', -- COMPLETED | PENDING_APPROVAL | APPROVED | REJECTED | FAILED
  pending_action_json JSONB,
  tool_calls_json JSONB DEFAULT '[]'::jsonb,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_agent_execs_ws ON ai_agent_executions(workspace_id, created_at DESC);

-- 6. Real Integration Ecosystem, Developer API Keys & Webhooks
CREATE TABLE IF NOT EXISTS integration_connections (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  connector_key VARCHAR(60) NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  category VARCHAR(60) NOT NULL,
  auth_type VARCHAR(40) NOT NULL,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb, -- non-secret endpoints, host, sheetId, headers
  credentials_encrypted TEXT, -- AES-256-CBC encrypted JSON secrets
  masked_preview VARCHAR(120),
  status VARCHAR(32) NOT NULL DEFAULT 'NOT_CONNECTED', -- CONNECTED | CONFIGURED | ERROR | NOT_CONNECTED
  last_tested_at TIMESTAMPTZ,
  last_error TEXT,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(workspace_id, connector_key)
);

CREATE TABLE IF NOT EXISTS developer_api_keys (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  name VARCHAR(120) NOT NULL,
  key_prefix VARCHAR(24) NOT NULL,
  key_hash VARCHAR(128) NOT NULL UNIQUE,
  scopes_json JSONB NOT NULL DEFAULT '["leads:read","workflows:trigger"]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  name VARCHAR(120) NOT NULL,
  target_url TEXT NOT NULL,
  events_json JSONB NOT NULL DEFAULT '["lead.created","workflow.completed","deal.won"]'::jsonb,
  signing_secret_encrypted TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_delivery_status INTEGER,
  last_delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS integration_logs (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  connector_key VARCHAR(60) NOT NULL,
  action VARCHAR(60) NOT NULL,
  status VARCHAR(32) NOT NULL,
  http_status INTEGER,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. CRM Collaboration Notes/Tasks & Multi-Workspace Agency Members
CREATE TABLE IF NOT EXISTS crm_notes_tasks (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  deal_id INTEGER,
  lead_id INTEGER,
  author_user_id INTEGER NOT NULL,
  assigned_to_user_id INTEGER,
  entry_type VARCHAR(20) NOT NULL DEFAULT 'NOTE', -- NOTE | TASK | CALL
  content TEXT NOT NULL,
  due_date TIMESTAMPTZ,
  is_completed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_crm_notes_ws ON crm_notes_tasks(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS workspace_members (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER,
  invited_email VARCHAR(200) NOT NULL,
  member_role VARCHAR(32) NOT NULL DEFAULT 'MEMBER', -- OWNER | MANAGER | MEMBER | VIEWER
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE', -- ACTIVE | INVITED | REVOKED
  monthly_lead_quota INTEGER,
  invited_by_user_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(workspace_id, invited_email)
);

-- 8. Safe Additive Column Extensions on Existing Tables
ALTER TABLE payment_submissions
  ADD COLUMN IF NOT EXISTS requested_plan_key VARCHAR(40),
  ADD COLUMN IF NOT EXISTS billing_currency VARCHAR(10),
  ADD COLUMN IF NOT EXISTS quoted_amount NUMERIC(12,2);

ALTER TABLE crm_deals
  ADD COLUMN IF NOT EXISTS assigned_to_user_id INTEGER,
  ADD COLUMN IF NOT EXISTS source_lead_url TEXT;

ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS agency_parent_workspace_id INTEGER,
  ADD COLUMN IF NOT EXISTS client_label VARCHAR(160),
  ADD COLUMN IF NOT EXISTS monthly_lead_cap INTEGER;

-- ============================================================================
-- SEED DATA: Official v3 Plans, Dual Currency Prices (PKR & USD), Features
-- ============================================================================

INSERT INTO plans (plan_key, name, tagline, description, inherits_plan_key, is_active_offering, is_legacy, is_owner_plan, is_visible_public, sort_order, badge_text)
VALUES
  ('STARTER', 'Starter', 'Essential B2B Lead Discovery & Starter Automation', 'Lead generation, Find Leads, single-country Maps lookup, Saved Leads, Basic CRM, exports, AI email drafts, standard Gmail connect & 2 active visual workflows.', NULL, TRUE, FALSE, FALSE, TRUE, 10, 'Best for Solo Founders'),
  ('PROFESSIONAL', 'Professional', 'Full GTM Automation, Enrichment & Sequences', 'Everything in Starter plus 10 active workflows (10,000 runs/mo), Contact Enrichment, Multi-step Email Campaigns & Follow-ups, AI Lead Research, and Gmail Deliverability.', 'STARTER', TRUE, FALSE, FALSE, TRUE, 20, 'Most Popular'),
  ('BUSINESS', 'Business', 'AI Agents, Code Nodes, Review Intelligence & API', 'Everything in Professional plus 50 active workflows (50,000 runs/mo), AI Agent Builder, isolated JS/safe script nodes, Negative Review Intelligence, Lead Distribution, Developer API & Advanced CRM.', 'PROFESSIONAL', TRUE, FALSE, FALSE, TRUE, 30, 'Scale & AI Teams'),
  ('AGENCY', 'Agency', 'Multi-Client Agency Workspaces & Custom Quotas', 'Everything in Business plus multi-client workspaces, team roles, client-level quota delegation, cross-workspace analytics & owner-customizable limits.', 'BUSINESS', TRUE, FALSE, FALSE, TRUE, 40, 'Custom Scale'),
  ('LEGACY_BASIC', 'Legacy Basic ($25 Plan)', 'Retired v2 plan preserved read-only for existing subscribers', 'Grandfathered $25/30-day plan. Hidden from public signup; full existing access preserved until migrated by Owner.', NULL, FALSE, TRUE, FALSE, FALSE, 901, 'LEGACY / RETIRED'),
  ('LEGACY_LIFETIME', 'Legacy Lifetime ($100 Plan)', 'Retired v2 lifetime plan preserved read-only', 'Grandfathered Lifetime plan. Hidden from public signup; full existing access preserved until migrated by Owner.', NULL, FALSE, TRUE, FALSE, FALSE, 902, 'LEGACY / RETIRED'),
  ('LEGACY_CUSTOM', 'Legacy Custom Builder Plan', 'Retired v2 hourly/daily custom plan preserved read-only', 'Grandfathered custom builder access. Hidden from public signup; existing entitlement preserved until migrated.', NULL, FALSE, TRUE, FALSE, FALSE, 903, 'LEGACY / RETIRED'),
  ('FREE_48H_TRIAL', '48-Hour Free Trial', 'Time-boxed 48-hour trial with separate Day 1 & Day 2 quotas', 'Controlled trial: Day 1 (5 Maps + 5 Find Leads), Day 2 (10 Maps + 10 Find Leads), automatic lock at 48 hours.', NULL, FALSE, FALSE, FALSE, FALSE, 904, '48h Trial'),
  ('OWNER_LIFETIME', 'Master Owner Command', 'Permanent platform administrator & research suite entitlement', 'Reserved strictly for Master Owner account.', NULL, FALSE, FALSE, TRUE, FALSE, 999, 'MASTER OWNER')
ON CONFLICT (plan_key) DO UPDATE SET
  name = EXCLUDED.name,
  tagline = EXCLUDED.tagline,
  description = EXCLUDED.description,
  inherits_plan_key = EXCLUDED.inherits_plan_key,
  is_active_offering = EXCLUDED.is_active_offering,
  is_legacy = EXCLUDED.is_legacy,
  is_owner_plan = EXCLUDED.is_owner_plan,
  is_visible_public = EXCLUDED.is_visible_public,
  sort_order = EXCLUDED.sort_order,
  badge_text = EXCLUDED.badge_text,
  updated_at = NOW();

INSERT INTO plan_prices (plan_key, currency, billing_interval, amount, display_price, is_starting_from, is_active)
VALUES
  ('STARTER', 'PKR', 'monthly', 1499.00, 'PKR 1,499', FALSE, TRUE),
  ('STARTER', 'USD', 'monthly', 9.00, '$9', FALSE, TRUE),
  ('PROFESSIONAL', 'PKR', 'monthly', 3999.00, 'PKR 3,999', FALSE, TRUE),
  ('PROFESSIONAL', 'USD', 'monthly', 19.00, '$19', FALSE, TRUE),
  ('BUSINESS', 'PKR', 'monthly', 8999.00, 'PKR 8,999', FALSE, TRUE),
  ('BUSINESS', 'USD', 'monthly', 49.00, '$49', FALSE, TRUE),
  ('AGENCY', 'PKR', 'monthly', 19999.00, 'PKR 19,999+', TRUE, TRUE),
  ('AGENCY', 'USD', 'monthly', 99.00, '$99+', TRUE, TRUE)
ON CONFLICT (plan_key, currency, billing_interval) DO UPDATE SET
  amount = EXCLUDED.amount,
  display_price = EXCLUDED.display_price,
  is_starting_from = EXCLUDED.is_starting_from,
  is_active = EXCLUDED.is_active,
  updated_at = NOW();

INSERT INTO platform_release_flags (flag_key, is_enabled, description)
VALUES
  ('google_maps_research_studio_enabled', FALSE, 'Global release switch for Google Maps Research Studio. Remains FALSE (Master Owner only) until explicitly released.')
ON CONFLICT (flag_key) DO NOTHING;

INSERT INTO feature_catalog (feature_key, name, category, description, min_plan_key, is_owner_controlled_release, sort_order)
VALUES
  ('lead_scraper', 'Lead Generation & Discovery', 'Lead Generation', 'Multi-source commercial B2B web lead generation engine', 'STARTER', FALSE, 10),
  ('find_leads', 'Find Leads (Web Search)', 'Lead Generation', 'Discover verified B2B businesses across public directories and web sources', 'STARTER', FALSE, 11),
  ('google_maps', 'Google Maps Leads Search', 'Lead Generation', 'Search local Google Maps places with contact extraction', 'STARTER', FALSE, 12),
  ('multi_country_search', 'Multi-Country Web Search', 'Lead Generation', 'Simultaneous multi-country & multi-city web lead discovery', 'PROFESSIONAL', FALSE, 13),
  ('multi_country_maps', 'Multi-Country Google Maps', 'Lead Generation', 'Batch local Maps extraction across multiple countries', 'PROFESSIONAL', FALSE, 14),
  ('saved_leads', 'Saved Leads Database', 'CRM & Data', 'Persistent workspace lead storage with filtering and scoring', 'STARTER', FALSE, 20),
  ('search_history', 'Search History Archives', 'CRM & Data', 'Historical run snapshots grouped by date and keyword', 'STARTER', FALSE, 21),
  ('lead_history', 'Lead Activity & Timeline', 'CRM & Data', 'Per-lead discovery provenance and outreach audit timeline', 'STARTER', FALSE, 22),
  ('basic_crm', 'Starter CRM Pipeline', 'CRM & Data', 'Kanban and table opportunity pipeline linked to Saved Leads', 'STARTER', FALSE, 23),
  ('advanced_crm', 'Advanced Team CRM & Notes/Tasks', 'CRM & Data', 'Deal ownership assignments, follow-up tasks, notes, and team collaboration', 'BUSINESS', FALSE, 24),
  ('team_collaboration', 'CRM Team Collaboration', 'CRM & Data', 'Assign deals, notes, and tasks across team members', 'BUSINESS', FALSE, 25),
  ('business_profile', 'Business Profile & ICP Context', 'CRM & Data', 'ICP context setup for targeted scoring and AI outreach', 'STARTER', FALSE, 26),
  ('basic_exports', 'Standard Exports (CSV / XLSX / JSON)', 'Exports', 'Download workspace leads as CSV, Excel, or JSON', 'STARTER', FALSE, 30),
  ('exports', 'Lead Data Exports', 'Exports', 'Export workspace lead tables and history', 'STARTER', FALSE, 31),
  ('pdf_exports', 'Executive PDF & Enriched Exports', 'Exports', 'Landscape PDF briefs and full enrichment XLSX reports', 'PROFESSIONAL', FALSE, 32),
  ('gmail_connection', 'Standard Gmail OAuth Connection', 'Gmail & Deliverability', 'Connect Gmail OAuth 2.0 mailbox for workspace outreach', 'STARTER', FALSE, 40),
  ('email_signature', 'Email Signature Studio', 'Gmail & Deliverability', 'Create clean HTML and plain-text email signatures', 'STARTER', FALSE, 41),
  ('email_signature_integration', 'Dynamic Campaign Signature Append', 'Gmail & Deliverability', 'Auto-attach workspace signatures to sequences and templates', 'PROFESSIONAL', FALSE, 42),
  ('email_templates', 'Outreach Email Templates', 'Email & Sequences', 'Reusable cold email templates with merge variables', 'STARTER', FALSE, 43),
  ('ai_assistant', 'AI Sales & GTM Assistant', 'AI Intelligence', 'Multilingual GTM strategist assistant using workspace context', 'STARTER', FALSE, 44),
  ('ai_email_basic', 'Basic AI Email Drafting', 'AI Intelligence', 'Generate tailored B2B outreach email drafts', 'STARTER', FALSE, 45),
  ('ai_email_advanced', 'Advanced AI Outreach & Follow-Ups', 'AI Intelligence', 'Context-rich multi-touch email and objection handling drafts', 'PROFESSIONAL', FALSE, 46),
  ('ai_personalization', 'AI Lead Personalization', 'AI Intelligence', 'Custom hooks and pain-point personalization from prospect site', 'PROFESSIONAL', FALSE, 47),
  ('ai_research', 'Deep AI Lead Research', 'AI Intelligence', 'Executive brief, qualification breakdown & opportunity pitch per lead', 'PROFESSIONAL', FALSE, 48),
  ('email_campaigns', 'Email Campaign Studio', 'Email & Sequences', 'Full cold campaign execution with daily pacing & suppression checks', 'PROFESSIONAL', FALSE, 50),
  ('cold_email', 'Cold Email Outreach Engine', 'Email & Sequences', 'Direct Gmail OAuth sending, follow-up tracking & reply telemetry', 'PROFESSIONAL', FALSE, 51),
  ('campaign_scheduling', 'Campaign Pacing & Scheduling', 'Email & Sequences', 'UTC daily limits, cooldown pacing & scheduled send windows', 'PROFESSIONAL', FALSE, 52),
  ('follow_up_sequences', 'Automated Follow-Up Sequences', 'Email & Sequences', 'Multi-step scheduled follow-up emails on non-reply', 'PROFESSIONAL', FALSE, 53),
  ('whatsapp_outreach', 'WhatsApp Assisted Outreach', 'Email & Sequences', 'Manual click-to-chat WhatsApp templates, drafts & suppression log', 'PROFESSIONAL', FALSE, 54),
  ('contact_enrichment', 'Business Contact Enrichment', 'Enrichment & Reviews', 'Crawl business websites for verified emails, phones & socials', 'PROFESSIONAL', FALSE, 60),
  ('contact_enrichment_advanced', 'Batch Website & Workflow Enrichment', 'Enrichment & Reviews', 'Run automated website enrichment nodes inside workflows', 'BUSINESS', FALSE, 61),
  ('negative_review_intelligence', 'Negative Review Intelligence', 'Enrichment & Reviews', 'Analyze customer complaints & negative review themes into sales angles', 'BUSINESS', FALSE, 62),
  ('lead_distribution', 'Smart Lead Distribution Engine', 'CRM & Data', 'Zero-duplicate multi-sender / multi-rep batch lead routing & XLSX split', 'BUSINESS', FALSE, 63),
  ('gmail_deliverability', 'Gmail Deliverability & DNS Check', 'Gmail & Deliverability', 'Check custom domain MX/SPF/DMARC & Gmail OAuth token health', 'PROFESSIONAL', FALSE, 70),
  ('gmail_multi_inbox', 'Multi-Inbox Gmail Rotation', 'Gmail & Deliverability', 'Connect and balance multiple Gmail sender accounts safely', 'BUSINESS', FALSE, 71),
  ('gmail_health_advanced', 'Advanced Gmail Health & Postmaster Guide', 'Gmail & Deliverability', 'Full token diagnostics, DKIM/DMARC analyzer & honest @gmail.com checks', 'BUSINESS', FALSE, 72),
  ('basic_analytics', 'Basic Lead & Outreach Analytics', 'Analytics', 'Core workspace lead totals and pipeline breakdown', 'STARTER', FALSE, 80),
  ('advanced_analytics', 'Advanced Funnel & Conversion Analytics', 'Analytics', 'Date-filtered funnel telemetry, reply rates & rep conversion metrics', 'BUSINESS', FALSE, 81),
  ('ai_cost_analytics', 'AI Token & Cost Analytics', 'Analytics', 'Track AI Agent token consumption, latency and model cost metrics', 'BUSINESS', FALSE, 82),
  ('workflow_builder', 'Visual Workflow Automation Builder', 'Workflow Automation', 'Drag-and-drop canvas, execution logs & version rollback', 'STARTER', FALSE, 90),
  ('workflow_standard_nodes', 'Standard Workflow Triggers & Logic', 'Workflow Automation', 'Manual trigger, IF/ELSE, Switch, Filter, Sort, Delay & Starter GTM nodes', 'STARTER', FALSE, 91),
  ('workflow_advanced_nodes', 'Advanced GTM Workflow Nodes', 'Workflow Automation', 'Schedule/Webhook triggers, Loops, Enrichment, Campaign & CRM nodes', 'PROFESSIONAL', FALSE, 92),
  ('workflow_webhooks_http', 'Workflow HTTP & Webhook Nodes', 'Workflow Automation', 'Inbound workflow webhooks & SSRF-protected REST API requests', 'PROFESSIONAL', FALSE, 93),
  ('workflow_code_execution', 'Sandboxed JS & Safe Script Nodes', 'Workflow Automation', 'Isolated Node VM JavaScript transform & safe expression evaluation', 'BUSINESS', FALSE, 94),
  ('ai_agents', 'AI Agent Builder & Knowledge Base', 'AI Agents', 'Custom AI agents with uploaded knowledge docs, memory, tools & approvals', 'BUSINESS', FALSE, 100),
  ('webhooks', 'Outgoing Event Webhooks', 'API & Integrations', 'Subscribe external systems to signed GTM and workflow events', 'BUSINESS', FALSE, 110),
  ('developer_api', 'Developer REST API & Scoped Keys', 'API & Integrations', 'Generate API keys and invoke versioned /api/v1 endpoints', 'BUSINESS', FALSE, 111),
  ('custom_integrations', 'Database, CRM & Third-Party Connectors', 'API & Integrations', 'Encrypted credentials for Slack, HubSpot, Notion, Postgres, MySQL, etc.', 'BUSINESS', FALSE, 112),
  ('team_workspaces', 'Multi-Client Agency Workspaces', 'Agency', 'Create and switch isolated client workspaces from one Agency dashboard', 'AGENCY', FALSE, 120),
  ('agency_workspace_management', 'Agency Roles & Member Governance', 'Agency', 'Invite team/client members with role-based permissions', 'AGENCY', FALSE, 121),
  ('cross_workspace_reporting', 'Cross-Workspace Agency Analytics', 'Agency', 'Aggregate KPI reporting across all managed Agency client workspaces', 'AGENCY', FALSE, 122),
  ('client_level_quotas', 'Client-Level Quota Delegation', 'Agency', 'Set and cap monthly lead/workflow allowances per client workspace', 'AGENCY', FALSE, 123),
  ('google_maps_research_studio', 'Google Maps Research Studio (Owner-Gated)', 'Owner Controlled', 'High-volume keyword CSV automation & full Maps URL harvester (strictly Owner-released)', 'BUSINESS', TRUE, 900)
ON CONFLICT (feature_key) DO UPDATE SET
  name = EXCLUDED.name,
  category = EXCLUDED.category,
  description = EXCLUDED.description,
  min_plan_key = EXCLUDED.min_plan_key,
  is_owner_controlled_release = EXCLUDED.is_owner_controlled_release,
  sort_order = EXCLUDED.sort_order;

-- Populate plan_features cleanly (Starter -> Professional -> Business -> Agency inheritance)
-- First clear only for active official plans + legacy template defaults so re-running stays authoritative
DELETE FROM plan_features WHERE plan_key IN ('STARTER','PROFESSIONAL','BUSINESS','AGENCY','LEGACY_BASIC','LEGACY_LIFETIME','LEGACY_CUSTOM','FREE_48H_TRIAL','OWNER_LIFETIME');

-- STARTER features
INSERT INTO plan_features (plan_key, feature_key, is_enabled)
SELECT 'STARTER', feature_key,
  feature_key IN (
    'lead_scraper','find_leads','google_maps','saved_leads','search_history','lead_history',
    'basic_crm','business_profile','basic_exports','exports','gmail_connection',
    'email_signature','email_templates','ai_assistant','ai_email_basic','basic_analytics',
    'workflow_builder','workflow_standard_nodes'
  )
FROM feature_catalog;

-- PROFESSIONAL = Starter + Professional features
INSERT INTO plan_features (plan_key, feature_key, is_enabled)
SELECT 'PROFESSIONAL', feature_key,
  feature_key IN (
    'lead_scraper','find_leads','google_maps','multi_country_search','multi_country_maps',
    'saved_leads','search_history','lead_history','basic_crm','business_profile',
    'basic_exports','exports','pdf_exports','gmail_connection','email_signature',
    'email_signature_integration','email_templates','ai_assistant','ai_email_basic',
    'ai_email_advanced','ai_personalization','ai_research','email_campaigns','cold_email',
    'campaign_scheduling','follow_up_sequences','whatsapp_outreach','contact_enrichment',
    'gmail_deliverability','basic_analytics','workflow_builder','workflow_standard_nodes',
    'workflow_advanced_nodes','workflow_webhooks_http'
  )
FROM feature_catalog;

-- BUSINESS = Professional + Business features (note: google_maps_research_studio remains FALSE until owner release!)
INSERT INTO plan_features (plan_key, feature_key, is_enabled)
SELECT 'BUSINESS', feature_key,
  feature_key NOT IN ('team_workspaces','agency_workspace_management','cross_workspace_reporting','client_level_quotas','google_maps_research_studio')
FROM feature_catalog;

-- AGENCY = Business + Agency multi-workspace features (google_maps_research_studio still FALSE until global flag + plan check)
INSERT INTO plan_features (plan_key, feature_key, is_enabled)
SELECT 'AGENCY', feature_key,
  feature_key != 'google_maps_research_studio'
FROM feature_catalog;

-- LEGACY_BASIC (matches exact historical v2 BASIC capabilities so active subscribers lose zero existing access!)
INSERT INTO plan_features (plan_key, feature_key, is_enabled)
SELECT 'LEGACY_BASIC', feature_key,
  feature_key IN (
    'lead_scraper','find_leads','multi_country_search','saved_leads','search_history','lead_history',
    'basic_crm','business_profile','basic_exports','exports','pdf_exports','gmail_connection',
    'email_signature','email_templates','ai_assistant','ai_email_basic','email_campaigns','cold_email','basic_analytics'
  )
FROM feature_catalog;

-- LEGACY_LIFETIME (matches exact historical v2 LIFETIME capabilities so active subscribers lose zero existing access!)
INSERT INTO plan_features (plan_key, feature_key, is_enabled)
SELECT 'LEGACY_LIFETIME', feature_key,
  feature_key IN (
    'lead_scraper','find_leads','multi_country_search','google_maps','multi_country_maps',
    'saved_leads','search_history','lead_history','basic_crm','business_profile','basic_exports','exports','pdf_exports',
    'gmail_connection','email_signature','email_signature_integration','email_templates',
    'ai_assistant','ai_email_basic','ai_email_advanced','ai_personalization','ai_research',
    'email_campaigns','cold_email','campaign_scheduling','follow_up_sequences','whatsapp_outreach',
    'gmail_deliverability','basic_analytics'
  )
FROM feature_catalog;

-- LEGACY_CUSTOM (baseline custom legacy access, honors user.google_maps_enabled and user.features_json at runtime)
INSERT INTO plan_features (plan_key, feature_key, is_enabled)
SELECT 'LEGACY_CUSTOM', feature_key,
  feature_key IN (
    'lead_scraper','find_leads','saved_leads','search_history','lead_history',
    'basic_crm','business_profile','basic_exports','exports','gmail_connection',
    'email_signature','email_templates','ai_assistant','ai_email_basic','email_campaigns','cold_email','basic_analytics'
  )
FROM feature_catalog;

-- FREE_48H_TRIAL (controlled preview caps preserved)
INSERT INTO plan_features (plan_key, feature_key, is_enabled)
SELECT 'FREE_48H_TRIAL', feature_key,
  feature_key IN ('find_leads','google_maps','saved_leads','search_history','exports','basic_exports','business_profile')
FROM feature_catalog;

-- OWNER_LIFETIME (everything enabled)
INSERT INTO plan_features (plan_key, feature_key, is_enabled)
SELECT 'OWNER_LIFETIME', feature_key, TRUE
FROM feature_catalog;

-- Quota defaults per plan
DELETE FROM plan_quota_defaults WHERE plan_key IN ('STARTER','PROFESSIONAL','BUSINESS','AGENCY','LEGACY_BASIC','LEGACY_LIFETIME','LEGACY_CUSTOM','FREE_48H_TRIAL','OWNER_LIFETIME');
INSERT INTO plan_quota_defaults (plan_key, quota_key, default_limit, label, unit)
VALUES
  ('STARTER', 'active_workflows', 2, 'Active Workflows', 'workflows'),
  ('STARTER', 'monthly_workflow_executions', 500, 'Workflow Executions / Month', 'runs'),
  ('STARTER', 'monthly_leads', 2500, 'Lead Extraction / Month', 'leads'),
  ('STARTER', 'daily_emails', 50, 'Daily Email Limit', 'emails'),
  ('STARTER', 'monthly_ai_agent_runs', 0, 'AI Agent Runs / Month', 'runs'),
  ('STARTER', 'workspaces', 1, 'Workspaces', 'workspaces'),

  ('PROFESSIONAL', 'active_workflows', 10, 'Active Workflows', 'workflows'),
  ('PROFESSIONAL', 'monthly_workflow_executions', 10000, 'Workflow Executions / Month', 'runs'),
  ('PROFESSIONAL', 'monthly_leads', 15000, 'Lead Extraction / Month', 'leads'),
  ('PROFESSIONAL', 'daily_emails', 200, 'Daily Email Limit', 'emails'),
  ('PROFESSIONAL', 'monthly_ai_agent_runs', 0, 'AI Agent Runs / Month', 'runs'),
  ('PROFESSIONAL', 'workspaces', 1, 'Workspaces', 'workspaces'),

  ('BUSINESS', 'active_workflows', 50, 'Active Workflows', 'workflows'),
  ('BUSINESS', 'monthly_workflow_executions', 50000, 'Workflow Executions / Month', 'runs'),
  ('BUSINESS', 'monthly_leads', 100000, 'Lead Extraction / Month', 'leads'),
  ('BUSINESS', 'daily_emails', 500, 'Daily Email Limit', 'emails'),
  ('BUSINESS', 'monthly_ai_agent_runs', 1000, 'AI Agent Runs / Month', 'runs'),
  ('BUSINESS', 'workspaces', 3, 'Workspaces', 'workspaces'),

  ('AGENCY', 'active_workflows', 200, 'Active Workflows (Customizable)', 'workflows'),
  ('AGENCY', 'monthly_workflow_executions', 250000, 'Workflow Executions / Month (Customizable)', 'runs'),
  ('AGENCY', 'monthly_leads', 500000, 'Lead Extraction / Month (Customizable)', 'leads'),
  ('AGENCY', 'daily_emails', 500, 'Daily Email Limit / Sender', 'emails'),
  ('AGENCY', 'monthly_ai_agent_runs', 10000, 'AI Agent Runs / Month (Customizable)', 'runs'),
  ('AGENCY', 'workspaces', 25, 'Managed Client Workspaces (Customizable)', 'workspaces'),

  ('LEGACY_BASIC', 'active_workflows', 0, 'Active Workflows', 'workflows'),
  ('LEGACY_BASIC', 'monthly_workflow_executions', 0, 'Workflow Executions / Month', 'runs'),
  ('LEGACY_BASIC', 'monthly_leads', 2500, 'Lead Extraction / Period', 'leads'),
  ('LEGACY_BASIC', 'daily_emails', 10, 'Daily Email Limit', 'emails'),
  ('LEGACY_BASIC', 'monthly_ai_agent_runs', 0, 'AI Agent Runs / Month', 'runs'),
  ('LEGACY_BASIC', 'workspaces', 1, 'Workspaces', 'workspaces'),

  ('LEGACY_LIFETIME', 'active_workflows', 0, 'Active Workflows', 'workflows'),
  ('LEGACY_LIFETIME', 'monthly_workflow_executions', 0, 'Workflow Executions / Month', 'runs'),
  ('LEGACY_LIFETIME', 'monthly_leads', -1, 'Lead Extraction (Grandfathered)', 'leads'),
  ('LEGACY_LIFETIME', 'daily_emails', 500, 'Daily Email Limit', 'emails'),
  ('LEGACY_LIFETIME', 'monthly_ai_agent_runs', 0, 'AI Agent Runs / Month', 'runs'),
  ('LEGACY_LIFETIME', 'workspaces', 1, 'Workspaces', 'workspaces'),

  ('LEGACY_CUSTOM', 'active_workflows', 0, 'Active Workflows', 'workflows'),
  ('LEGACY_CUSTOM', 'monthly_workflow_executions', 0, 'Workflow Executions / Month', 'runs'),
  ('LEGACY_CUSTOM', 'monthly_leads', 2500, 'Custom Lead Allowance', 'leads'),
  ('LEGACY_CUSTOM', 'daily_emails', 25, 'Custom Daily Email Limit', 'emails'),
  ('LEGACY_CUSTOM', 'monthly_ai_agent_runs', 0, 'AI Agent Runs / Month', 'runs'),
  ('LEGACY_CUSTOM', 'workspaces', 1, 'Workspaces', 'workspaces'),

  ('FREE_48H_TRIAL', 'active_workflows', 0, 'Active Workflows', 'workflows'),
  ('FREE_48H_TRIAL', 'monthly_workflow_executions', 0, 'Workflow Executions / Month', 'runs'),
  ('FREE_48H_TRIAL', 'monthly_leads', 30, '48h Total Trial Leads', 'leads'),
  ('FREE_48H_TRIAL', 'daily_emails', 0, 'Daily Email Limit', 'emails'),
  ('FREE_48H_TRIAL', 'monthly_ai_agent_runs', 0, 'AI Agent Runs / Month', 'runs'),
  ('FREE_48H_TRIAL', 'workspaces', 1, 'Workspaces', 'workspaces'),

  ('OWNER_LIFETIME', 'active_workflows', -1, 'Active Workflows', 'workflows'),
  ('OWNER_LIFETIME', 'monthly_workflow_executions', -1, 'Workflow Executions / Month', 'runs'),
  ('OWNER_LIFETIME', 'monthly_leads', -1, 'Lead Extraction / Month', 'leads'),
  ('OWNER_LIFETIME', 'daily_emails', 500, 'Daily Email Limit', 'emails'),
  ('OWNER_LIFETIME', 'monthly_ai_agent_runs', -1, 'AI Agent Runs / Month', 'runs'),
  ('OWNER_LIFETIME', 'workspaces', -1, 'Workspaces', 'workspaces');

-- ============================================================================
-- SAFE NON-DESTRUCTIVE BACKFILL OF EXISTING PRODUCTION USERS
-- Marks existing BASIC/LIFETIME/CUSTOM as LEGACY while preserving 100% access.
-- ============================================================================
INSERT INTO customer_subscriptions (
  user_id, workspace_id, plan_key, billing_currency, billing_amount,
  status, is_legacy, legacy_plan_code, activated_at, expires_at, notes
)
SELECT
  u.id,
  u.workspace_id,
  CASE
    WHEN UPPER(COALESCE(u.account_type, '')) = 'MASTER_OWNER' OR UPPER(COALESCE(u.role, '')) = 'SUPER_ADMIN' OR UPPER(COALESCE(u.plan, '')) = 'OWNER_LIFETIME' THEN 'OWNER_LIFETIME'
    WHEN UPPER(COALESCE(u.plan, '')) = 'LIFETIME' THEN 'LEGACY_LIFETIME'
    WHEN UPPER(COALESCE(u.plan, '')) = 'BASIC' THEN 'LEGACY_BASIC'
    WHEN UPPER(COALESCE(u.plan, '')) IN ('CUSTOM', 'ANNUAL') THEN 'LEGACY_CUSTOM'
    WHEN UPPER(COALESCE(u.plan, '')) = 'FREE_PREVIEW' OR UPPER(COALESCE(u.account_type, '')) = 'FREE_PREVIEW' THEN 'FREE_48H_TRIAL'
    ELSE 'LEGACY_BASIC'
  END AS plan_key,
  'USD',
  COALESCE(u.custom_price_usd, 0),
  CASE
    WHEN UPPER(COALESCE(u.account_type, '')) = 'MASTER_OWNER' OR UPPER(COALESCE(u.role, '')) = 'SUPER_ADMIN' THEN 'ACTIVE'
    WHEN UPPER(COALESCE(u.status, '')) IN ('REVOKED', 'SUSPENDED', 'LOCKED') THEN UPPER(u.status)
    WHEN UPPER(COALESCE(u.subscription_status, '')) = 'EXPIRED' OR UPPER(COALESCE(u.status, '')) = 'EXPIRED' THEN 'EXPIRED'
    WHEN UPPER(COALESCE(u.plan, '')) = 'FREE_PREVIEW' THEN 'PREVIEW_ONLY'
    ELSE 'ACTIVE'
  END AS status,
  CASE
    WHEN UPPER(COALESCE(u.plan, '')) IN ('BASIC', 'LIFETIME', 'CUSTOM', 'ANNUAL') AND UPPER(COALESCE(u.account_type, '')) != 'MASTER_OWNER' THEN TRUE
    ELSE FALSE
  END AS is_legacy,
  UPPER(COALESCE(u.plan_type, u.plan, 'UNKNOWN')),
  COALESCE(u.subscription_start, NOW()),
  u.subscription_expires_at,
  'Auto-backfilled safely from pre-v3 Neon baseline without altering client privileges.'
FROM users u
ON CONFLICT (user_id) DO NOTHING;

-- Preserve any explicit legacy custom quotas already on users rows
INSERT INTO usage_limits (user_id, quota_key, limit_value, reason)
SELECT u.id, 'daily_emails', u.daily_email_limit, 'Preserved pre-v3 daily_email_limit'
FROM users u
WHERE u.daily_email_limit IS NOT NULL AND u.daily_email_limit > 0
ON CONFLICT (user_id, quota_key) DO NOTHING;

INSERT INTO usage_limits (user_id, quota_key, limit_value, reason)
SELECT u.id, 'monthly_leads', u.max_leads_quota, 'Preserved pre-v3 max_leads_quota'
FROM users u
WHERE u.max_leads_quota IS NOT NULL AND u.max_leads_quota > 0
ON CONFLICT (user_id, quota_key) DO NOTHING;
