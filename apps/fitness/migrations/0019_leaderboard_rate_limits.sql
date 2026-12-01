-- Default-off public leaderboard participation and atomic OAuth rate limits.

CREATE TABLE IF NOT EXISTS fitness_leaderboard_preferences (
  user_id    TEXT PRIMARY KEY REFERENCES freellm_users(id) ON DELETE CASCADE,
  opt_in     INTEGER NOT NULL DEFAULT 0 CHECK (opt_in IN (0, 1)),
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fitness_rate_limits (
  key_hash     TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  hits         INTEGER NOT NULL CHECK (hits > 0),
  PRIMARY KEY (key_hash, window_start)
);

CREATE INDEX IF NOT EXISTS idx_fitness_rate_limits_window
  ON fitness_rate_limits(window_start);
