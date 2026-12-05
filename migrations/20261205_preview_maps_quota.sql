-- Additive table for rolling 24-hour 10-URL Google Maps limit on Google Free-Preview accounts
CREATE TABLE IF NOT EXISTS free_preview_maps_usage (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  normalized_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_free_preview_maps_rolling
  ON free_preview_maps_usage(user_id, created_at DESC);
