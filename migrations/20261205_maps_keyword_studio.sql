-- USMAN AI GTM — Owner-Only Google Maps Keyword Automation & Full URL Extractor (2026-12-05)

CREATE TABLE IF NOT EXISTS maps_keyword_sessions (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT', -- DRAFT | RUNNING | PAUSED | STOPPED | COMPLETED | CANCELLED
  current_keyword_index INTEGER NOT NULL DEFAULT 0,
  current_keyword_id INTEGER,
  current_keyword_text TEXT,
  current_location_text TEXT,
  current_country_text TEXT,
  last_collected_business TEXT,
  browser_status TEXT NOT NULL DEFAULT 'DISCONNECTED', -- DISCONNECTED | CONNECTED | WAITING_FOR_LOGIN | CAPTCHA_PAUSED
  last_heartbeat_at TIMESTAMPTZ,
  total_keywords INTEGER NOT NULL DEFAULT 0,
  completed_keywords INTEGER NOT NULL DEFAULT 0,
  total_urls_saved INTEGER NOT NULL DEFAULT 0,
  duplicate_urls_skipped INTEGER NOT NULL DEFAULT 0,
  errors_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS maps_keyword_items (
  id SERIAL PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES maps_keyword_sessions(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  keyword TEXT NOT NULL,
  location TEXT NOT NULL,
  country TEXT NOT NULL,
  max_results INTEGER NOT NULL DEFAULT 100,
  status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING | RUNNING | PAUSED | COMPLETED | STOPPED | CANCELLED | FAILED
  collected_count INTEGER NOT NULL DEFAULT 0,
  duplicates_skipped INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS maps_keyword_urls (
  id SERIAL PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES maps_keyword_sessions(id) ON DELETE CASCADE,
  keyword_item_id INTEGER NOT NULL REFERENCES maps_keyword_items(id) ON DELETE CASCADE,
  business_name TEXT,
  keyword TEXT NOT NULL,
  location TEXT NOT NULL,
  country TEXT NOT NULL,
  full_maps_url TEXT NOT NULL,
  original_url TEXT NOT NULL,
  normalized_key TEXT NOT NULL,
  extra_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  collected_date TEXT NOT NULL,
  collected_time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'SAVED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(session_id, normalized_key)
);

CREATE INDEX IF NOT EXISTS idx_maps_kw_sessions_owner ON maps_keyword_sessions(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_maps_kw_items_session ON maps_keyword_items(session_id, sort_order ASC);
CREATE INDEX IF NOT EXISTS idx_maps_kw_urls_session ON maps_keyword_urls(session_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_maps_kw_urls_item ON maps_keyword_urls(keyword_item_id);
