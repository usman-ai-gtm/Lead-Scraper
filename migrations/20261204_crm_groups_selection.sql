-- USMAN AI GTM — Additive Migration for Search Groups, Cross-Search Selection & CRM Activity Timeline (2026-12-04)

CREATE TABLE IF NOT EXISTS search_groups (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  search_record_id TEXT UNIQUE,
  name TEXT NOT NULL,
  keyword TEXT,
  country TEXT,
  city TEXT,
  leads_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS group_leads (
  id SERIAL PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES search_groups(id) ON DELETE CASCADE,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(group_id, lead_id)
);

CREATE TABLE IF NOT EXISTS workspace_lead_selections (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  source_group_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(workspace_id, user_id, lead_id)
);

CREATE TABLE IF NOT EXISTS lead_activities (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  user_id INTEGER,
  activity_type TEXT NOT NULL, -- STATUS_CHANGE | NOTE | FOLLOWUP | CAMPAIGN | EMAIL_SENT | RESEARCH
  title TEXT NOT NULL,
  details TEXT,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_search_groups_ws ON search_groups(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_group_leads_group ON group_leads(group_id);
CREATE INDEX IF NOT EXISTS idx_group_leads_ws ON group_leads(workspace_id);
CREATE INDEX IF NOT EXISTS idx_ws_selections_user ON workspace_lead_selections(workspace_id, user_id);
CREATE INDEX IF NOT EXISTS idx_lead_activities_lead ON lead_activities(lead_id, created_at DESC);

-- Backfill existing search_records into search_groups & group_leads safely
INSERT INTO search_groups (workspace_id, search_record_id, name, keyword, country, city, leads_count, created_at)
SELECT sr.workspace_id, sr.id,
       COALESCE(sr.keyword, 'Search') || COALESCE(' — ' || NULLIF(sr.country, ''), ''),
       sr.keyword, sr.country, sr.city, COALESCE(sr.qualified_quantity, 0),
       COALESCE(NULLIF(sr.created_at, '')::timestamptz, NOW())
FROM search_records sr
ON CONFLICT (search_record_id) DO NOTHING;

INSERT INTO group_leads (group_id, lead_id, workspace_id)
SELECT sg.id, srl.lead_id, sg.workspace_id
FROM search_record_leads srl
JOIN search_groups sg ON sg.search_record_id = srl.search_record_id
JOIN leads l ON l.id = srl.lead_id
ON CONFLICT (group_id, lead_id) DO NOTHING;
