-- Bounded, privacy-safe provider attempt telemetry for Hasit AI operations.
-- Never store prompts, completions, credentials, authorization headers, user
-- identifiers, or raw upstream response bodies here.
CREATE TABLE IF NOT EXISTS freellm_provider_attempts (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  key_id TEXT,
  attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure')),
  status_code INTEGER,
  error_category TEXT NOT NULL,
  latency_ms INTEGER NOT NULL CHECK (latency_ms >= 0),
  streaming INTEGER NOT NULL DEFAULT 0 CHECK (streaming IN (0, 1)),
  fallback INTEGER NOT NULL DEFAULT 0 CHECK (fallback IN (0, 1)),
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_provider_attempts_time
  ON freellm_provider_attempts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_provider_attempts_provider_time
  ON freellm_provider_attempts(provider_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_provider_attempts_model_time
  ON freellm_provider_attempts(model_id, created_at DESC);

CREATE TRIGGER IF NOT EXISTS trg_provider_attempts_retention
AFTER INSERT ON freellm_provider_attempts
BEGIN
  DELETE FROM freellm_provider_attempts WHERE created_at < NEW.created_at - 604800000;
END;
