-- Revoke prior agent tokens cleanly (starting token_version = 2) and persist owner Chrome bridge heartbeats independently of session status
CREATE TABLE IF NOT EXISTS maps_agent_status (
  owner_user_id INTEGER PRIMARY KEY,
  token_version INTEGER NOT NULL DEFAULT 2,
  browser_status TEXT NOT NULL DEFAULT 'DISCONNECTED',
  last_heartbeat_at TIMESTAMPTZ,
  last_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO maps_agent_status (owner_user_id, token_version, browser_status)
VALUES (2, 2, 'DISCONNECTED')
ON CONFLICT (owner_user_id) DO UPDATE SET
  token_version = GREATEST(maps_agent_status.token_version + 1, 2),
  browser_status = 'DISCONNECTED',
  last_heartbeat_at = NULL,
  updated_at = NOW();
