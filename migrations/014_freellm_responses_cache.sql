-- Short-lived idempotency/result cache for the OpenAI Responses adapter.
-- Raw inputs are not retained; only a request hash and sanitized response JSON.
CREATE TABLE IF NOT EXISTS freellm_responses_cache (
  user_id         TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  request_hash    TEXT NOT NULL,
  request_id      TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('pending', 'complete')),
  response_json   TEXT,
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_freellm_responses_cache_expiry ON freellm_responses_cache(expires_at);
