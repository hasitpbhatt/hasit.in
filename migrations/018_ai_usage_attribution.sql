-- Attribute metered usage to the API token and wire surface that made it.
-- A side table keeps this migration additive and safely re-runnable: existing
-- `freellm_usage_events` rows simply have no attribution row (reported as
-- unknown/web), and `token_id` intentionally has no FK to `freellm_api_tokens`
-- so revoking a key leaves its historical attribution intact.
CREATE TABLE IF NOT EXISTS freellm_usage_attribution (
  request_id TEXT PRIMARY KEY REFERENCES freellm_usage_events(request_id) ON DELETE CASCADE,
  token_id   TEXT,
  surface    TEXT CHECK (surface IS NULL OR surface IN ('chat', 'responses', 'anthropic', 'decisions')),
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_freellm_usage_attribution_token_time
  ON freellm_usage_attribution(token_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_freellm_usage_attribution_surface_time
  ON freellm_usage_attribution(surface, created_at DESC);
