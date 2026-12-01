-- Create freellm_api_tokens table with unique constraint on (user_id, label)
-- Required for ON CONFLICT(user_id, label) DO NOTHING to work

CREATE TABLE IF NOT EXISTS freellm_api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  connection_id TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, label)
);

CREATE INDEX IF NOT EXISTS idx_freellm_api_tokens_user_id
  ON freellm_api_tokens(user_id);