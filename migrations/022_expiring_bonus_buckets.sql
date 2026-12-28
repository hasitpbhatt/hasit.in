-- Expiring bonus buckets: daily check-in and game rewards are recorded as
-- rows here with a 7-day expires_at. `remaining` is decremented on every
-- spend (oldest expiry first), so a sweep can claw back exactly the unspent
-- bonus and never touch signup, purchased, or admin credits.
-- Balances stay in freellm_users.balance_credits; buckets are a subset of it.
CREATE TABLE IF NOT EXISTS freellm_bonus_buckets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source TEXT NOT NULL,
  remaining INTEGER NOT NULL CHECK (remaining >= 0),
  expires_at INTEGER NOT NULL,
  expired_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bonus_buckets_live
  ON freellm_bonus_buckets (user_id, expires_at)
  WHERE expired_at IS NULL AND remaining > 0;
