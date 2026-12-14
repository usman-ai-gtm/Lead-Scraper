-- USMAN AI GTM — Master Owner Additive Schema Migration
-- Module 1: WhatsApp Contacts Management Studio (GTM Contact Numbering + Sync)
-- Module 2: Software Buyer Discovery Studio (Acquisition Prospect Search + Buyer CRM)
-- Rollback companion: migrations/20261214_whatsapp_contacts_and_buyer_discovery_rollback.sql
-- Preserves all existing customer, workspace, lead, CRM, Maps, LinkedIn, and verification data untouched.

-- ============================================================
-- MODULE 1: WHATSAPP CONTACTS MANAGEMENT STUDIO
-- ============================================================

CREATE SEQUENCE IF NOT EXISTS owner_contacts_gtm_seq START 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

CREATE TABLE IF NOT EXISTS owner_contacts (
  id BIGSERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  gtm_number BIGINT NOT NULL DEFAULT nextval('owner_contacts_gtm_seq'),
  gtm_id TEXT NOT NULL, -- Formatted e.g. 'GTM 01', 'GTM 100', 'GTM 30000'
  gtm_display_name TEXT NOT NULL, -- e.g. 'GTM 01 ABC Dental Clinic'
  business_name TEXT,
  raw_phone TEXT NOT NULL,
  normalized_phone TEXT, -- E.164 format (+...)
  dedup_key TEXT NOT NULL, -- normalized_phone when valid, else 'raw:' || lower(regexp/trimmed)
  country_code TEXT,
  country_iso TEXT,
  country_name TEXT,
  is_valid_phone BOOLEAN NOT NULL DEFAULT FALSE,
  phone_validation_error TEXT,
  website TEXT,
  email TEXT,
  address TEXT,
  city TEXT,
  category TEXT,
  google_maps_url TEXT,
  linkedin_url TEXT,
  primary_source TEXT NOT NULL DEFAULT 'MANUAL', -- GOOGLE_MAPS_RESEARCH | GOOGLE_MAPS_LEADS | BUSINESS_ENRICHMENT | LINKEDIN | LEAD_GENERATION | FILE_IMPORT | MANUAL | LIVE_RESEARCH
  source_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  enrichment_info_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  business_count INTEGER NOT NULL DEFAULT 1,
  has_email BOOLEAN NOT NULL DEFAULT FALSE,
  has_website BOOLEAN NOT NULL DEFAULT FALSE,
  has_missing_info BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_contacts_gtm_id
  ON owner_contacts (owner_user_id, gtm_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_contacts_dedup_key
  ON owner_contacts (owner_user_id, dedup_key);
CREATE INDEX IF NOT EXISTS idx_owner_contacts_norm_phone
  ON owner_contacts (owner_user_id, normalized_phone);
CREATE INDEX IF NOT EXISTS idx_owner_contacts_gtm_num
  ON owner_contacts (owner_user_id, gtm_number ASC);
CREATE INDEX IF NOT EXISTS idx_owner_contacts_filters
  ON owner_contacts (owner_user_id, primary_source, country_name, has_email, has_website, is_valid_phone);

CREATE TABLE IF NOT EXISTS owner_contact_business_relations (
  id BIGSERIAL PRIMARY KEY,
  contact_id BIGINT NOT NULL REFERENCES owner_contacts(id) ON DELETE CASCADE,
  owner_user_id INTEGER NOT NULL,
  source_table TEXT NOT NULL, -- enrichment_items | leads | live_research_results | linkedin_enrichment_items | contacts | file_upload | manual
  source_record_id TEXT NOT NULL,
  source_category TEXT NOT NULL, -- GOOGLE_MAPS | LINKEDIN | LEAD_GEN | BUSINESS_ENRICHMENT | FILE_IMPORT | MANUAL
  business_name TEXT,
  raw_phone TEXT,
  normalized_phone TEXT,
  country TEXT,
  city TEXT,
  address TEXT,
  category TEXT,
  website TEXT,
  email TEXT,
  google_maps_url TEXT,
  linkedin_url TEXT,
  enrichment_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_contact_rel_source
  ON owner_contact_business_relations (owner_user_id, source_table, source_record_id);
CREATE INDEX IF NOT EXISTS idx_owner_contact_rel_contact
  ON owner_contact_business_relations (contact_id, id ASC);

CREATE TABLE IF NOT EXISTS owner_contact_sources (
  id BIGSERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  source_key TEXT NOT NULL, -- enrichment_items | leads | live_research_results | linkedin_enrichment_items | contacts
  last_synced_record_id BIGINT NOT NULL DEFAULT 0,
  last_synced_updated_at TIMESTAMPTZ,
  records_synced_total BIGINT NOT NULL DEFAULT 0,
  last_status TEXT NOT NULL DEFAULT 'IDLE', -- IDLE | RUNNING | SUCCESS | ERROR
  last_error TEXT,
  last_sync_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_contact_sources_key
  ON owner_contact_sources (owner_user_id, source_key);

CREATE TABLE IF NOT EXISTS owner_contact_import_jobs (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  job_type TEXT NOT NULL DEFAULT 'FILE_IMPORT', -- FILE_IMPORT | SYNC | MANUAL
  filename TEXT,
  status TEXT NOT NULL DEFAULT 'COMPLETED',
  total_rows INTEGER NOT NULL DEFAULT 0,
  new_contacts INTEGER NOT NULL DEFAULT 0,
  merged_duplicates INTEGER NOT NULL DEFAULT 0,
  invalid_numbers INTEGER NOT NULL DEFAULT 0,
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_details TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS owner_contact_sync_logs (
  id BIGSERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  source_key TEXT,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'INFO', -- INFO | SUCCESS | WARN | ERROR
  new_contacts INTEGER NOT NULL DEFAULT 0,
  updated_relations INTEGER NOT NULL DEFAULT 0,
  duplicates_merged INTEGER NOT NULL DEFAULT 0,
  invalid_count INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL,
  meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_owner_contact_logs_owner
  ON owner_contact_sync_logs (owner_user_id, id DESC);

-- ============================================================
-- MODULE 2: SOFTWARE BUYER DISCOVERY STUDIO
-- ============================================================

CREATE TABLE IF NOT EXISTS owner_buyer_search_jobs (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  geography_mode TEXT NOT NULL DEFAULT 'PAKISTAN', -- PAKISTAN | PAKISTAN_CITY | INTERNATIONAL | WORLDWIDE
  target_city TEXT,
  target_country TEXT,
  buyer_category TEXT NOT NULL,
  custom_query TEXT,
  results_limit INTEGER NOT NULL DEFAULT 15,
  status TEXT NOT NULL DEFAULT 'READY', -- READY | RUNNING | PAUSED | STOPPED | COMPLETED | COMPLETED_WITH_ERRORS | FAILED
  queries_json JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{ q, gl, status, provider, results_count, error }]
  candidate_urls_json JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{ url, title, snippet, query, provider, status }]
  current_step_index INTEGER NOT NULL DEFAULT 0,
  queries_total INTEGER NOT NULL DEFAULT 0,
  queries_completed INTEGER NOT NULL DEFAULT 0,
  candidates_total INTEGER NOT NULL DEFAULT 0,
  candidates_processed INTEGER NOT NULL DEFAULT 0,
  prospects_saved INTEGER NOT NULL DEFAULT 0,
  duplicates_merged INTEGER NOT NULL DEFAULT 0,
  provider_used TEXT,
  last_error TEXT,
  started_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_owner_buyer_jobs_owner
  ON owner_buyer_search_jobs (owner_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS owner_buyer_prospects (
  id BIGSERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  workspace_id INTEGER NOT NULL,
  last_job_id TEXT REFERENCES owner_buyer_search_jobs(id) ON DELETE SET NULL,
  company_name TEXT NOT NULL,
  contact_person_name TEXT,
  website TEXT,
  normalized_domain TEXT,
  primary_email TEXT,
  all_emails_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  primary_phone TEXT,
  normalized_phone TEXT,
  all_phones_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_pakistan_phone BOOLEAN NOT NULL DEFAULT FALSE,
  country TEXT,
  city TEXT,
  geography_scope TEXT NOT NULL DEFAULT 'INTERNATIONAL', -- PAKISTAN | INTERNATIONAL
  company_category TEXT NOT NULL,
  acquisition_signals TEXT,
  description TEXT,
  primary_source_url TEXT,
  discovery_query TEXT,
  discovery_provider TEXT,
  qualification_type TEXT NOT NULL DEFAULT 'Unqualified Prospect',
  -- Acquisition Company | Confirmed Public Software Acquisition Activity | Potential Strategic Buyer | Software House | Investor | General Technology Company | Unqualified Prospect
  qualification_score INTEGER NOT NULL DEFAULT 0,
  qualification_reason TEXT,
  confidence_level TEXT NOT NULL DEFAULT 'LOW', -- HIGH | MEDIUM | LOW
  evidence_snippets_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  crm_status TEXT NOT NULL DEFAULT 'New',
  -- New | Not Contacted | Contacted | Email Sent | Follow-up Required | Interested | Meeting Scheduled | Negotiation | Offer Received | Not Interested | Wrong Contact | Closed
  notes TEXT,
  last_contacted_at TIMESTAMPTZ,
  follow_up_date DATE,
  follow_up_reminder TEXT,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_buyer_domain
  ON owner_buyer_prospects (owner_user_id, normalized_domain)
  WHERE normalized_domain IS NOT NULL AND normalized_domain != '';
CREATE INDEX IF NOT EXISTS idx_owner_buyer_phone
  ON owner_buyer_prospects (owner_user_id, normalized_phone);
CREATE INDEX IF NOT EXISTS idx_owner_buyer_email
  ON owner_buyer_prospects (owner_user_id, primary_email);
CREATE INDEX IF NOT EXISTS idx_owner_buyer_filters
  ON owner_buyer_prospects (owner_user_id, geography_scope, crm_status, qualification_type, qualification_score DESC);

CREATE TABLE IF NOT EXISTS owner_buyer_sources (
  id BIGSERIAL PRIMARY KEY,
  prospect_id BIGINT NOT NULL REFERENCES owner_buyer_prospects(id) ON DELETE CASCADE,
  owner_user_id INTEGER NOT NULL,
  job_id TEXT REFERENCES owner_buyer_search_jobs(id) ON DELETE SET NULL,
  source_url TEXT NOT NULL,
  search_query TEXT,
  search_provider TEXT,
  snippet TEXT,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_buyer_sources_uniq
  ON owner_buyer_sources (prospect_id, source_url);

CREATE TABLE IF NOT EXISTS owner_buyer_activity_logs (
  id BIGSERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  prospect_id BIGINT REFERENCES owner_buyer_prospects(id) ON DELETE CASCADE,
  job_id TEXT REFERENCES owner_buyer_search_jobs(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'INFO', -- INFO | SUCCESS | WARN | ERROR
  message TEXT NOT NULL,
  meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_owner_buyer_logs_owner
  ON owner_buyer_activity_logs (owner_user_id, id DESC);

-- ============================================================
-- PRIVATE FEATURES REGISTRY (STRICT MASTER_OWNER_ONLY DEFAULT)
-- ============================================================

INSERT INTO private_features (feature_key, name, category, description, access_level, route_path)
VALUES
  (
    'whatsapp_contacts_management',
    'WhatsApp Contacts Management Studio',
    'Owner Research',
    'Master Owner-only central phone contact directory with auto-sync across lead sources, sequential GTM IDs, duplicate business relation tracking, and Google Contacts CSV export.',
    'MASTER_OWNER_ONLY',
    '/app/admin/whatsapp-contacts'
  ),
  (
    'software_buyer_discovery',
    'Software Buyer Discovery Studio',
    'Owner Research',
    'Master Owner-only buyer & software acquisition prospect research studio across Pakistan and international markets with evidence qualification and Buyer CRM.',
    'MASTER_OWNER_ONLY',
    '/app/admin/buyer-discovery'
  )
ON CONFLICT (feature_key) DO UPDATE SET
  name = EXCLUDED.name,
  category = EXCLUDED.category,
  description = EXCLUDED.description,
  route_path = EXCLUDED.route_path;
