-- Shared Hasit Points (HP) wallet and optional HP -> AI credit conversion.
--
-- HP is a points balance, not TRX, FaucetPay funds, fitness reward scrip, or an
-- AI account balance. The raw wallet bearer token lives only in an HttpOnly
-- cookie; D1 stores its SHA-256 hash. All timestamps are Unix milliseconds.
-- Apply before deploying the code that uses these tables.

CREATE TABLE IF NOT EXISTS hasit_hp_wallets (
  id              TEXT PRIMARY KEY,
  token_hash      TEXT NOT NULL UNIQUE,
  balance_hp      INTEGER NOT NULL DEFAULT 0 CHECK (balance_hp >= 0),
  -- Last operation that changed this wallet. It lets the conversion state
  -- machine prove its debit happened without trusting a client-supplied value.
  operation_guard TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS hasit_hp_ledger (
  id         TEXT PRIMARY KEY,
  wallet_id  TEXT NOT NULL REFERENCES hasit_hp_wallets(id) ON DELETE CASCADE,
  delta      INTEGER NOT NULL,
  reason     TEXT NOT NULL CHECK (reason IN (
               'trx_claim', 'fitness_reward', 'ai_conversion', 'adjustment'
             )),
  -- Stable operation reference. The unique index makes retries idempotent even
  -- if a browser replaces its wallet cookie between attempts.
  ref        TEXT,
  meta       TEXT,
  applied_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_hp_ledger_ref
  ON hasit_hp_ledger(ref) WHERE ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_hp_ledger_wallet_time
  ON hasit_hp_ledger(wallet_id, created_at DESC);

CREATE TABLE IF NOT EXISTS hasit_hp_redemptions (
  id              TEXT PRIMARY KEY,
  wallet_id       TEXT NOT NULL REFERENCES hasit_hp_wallets(id) ON DELETE CASCADE,
  ai_user_id      TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  hp_amount       INTEGER NOT NULL CHECK (hp_amount > 0),
  ai_credits      INTEGER NOT NULL CHECK (ai_credits > 0),
  status          TEXT NOT NULL CHECK (status IN ('pending', 'completed')),
  created_at      INTEGER NOT NULL,
  debited_at      INTEGER,
  completed_at    INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_hp_redemptions_wallet_key
  ON hasit_hp_redemptions(wallet_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_hp_redemptions_ai_user
  ON hasit_hp_redemptions(ai_user_id, created_at DESC);

-- The AI credit ledger has a CHECK constraint. Later reward types were added
-- in application code without corresponding forward migrations, so preserve
-- every reason currently used by the app while adding hp_conversion. This is
-- the same copy/rebuild/drop pattern used by the historical ledger migrations;
-- freellm_credit_ledger is a leaf table and has no child rows to preserve.
DROP TABLE IF EXISTS freellm_credit_ledger_new;
CREATE TABLE freellm_credit_ledger_new (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  delta      INTEGER NOT NULL,
  reason     TEXT NOT NULL CHECK (reason IN (
               'signup_bonus', 'daily_checkin', 'referral_reward',
               'key_contribution', 'key_upkeep', 'task_reward',
               'admin_grant', 'chat_spend', 'refund', 'promo_code',
               'game_reward', 'promo_expiry', 'grant_expiry',
               'streak_freeze_used', 'weekly_quest', 'badge_reward',
               'seasonal_event', 'hp_conversion'
             )),
  meta       TEXT,
  created_at INTEGER NOT NULL
);

INSERT INTO freellm_credit_ledger_new (id, user_id, delta, reason, meta, created_at)
  SELECT id, user_id, delta, reason, meta, created_at FROM freellm_credit_ledger;

DROP TABLE freellm_credit_ledger;
ALTER TABLE freellm_credit_ledger_new RENAME TO freellm_credit_ledger;

CREATE INDEX IF NOT EXISTS idx_freellm_credit_ledger_user_time
  ON freellm_credit_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_freellm_credit_ledger_reason
  ON freellm_credit_ledger(reason, created_at DESC);
