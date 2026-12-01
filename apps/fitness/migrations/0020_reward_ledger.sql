-- Reward ledger + token redemption (ad-supported reward model).
-- No cash ever: tokens are non-transferable scrip for AI support days/scans.
-- A token is a point in a member's balance, issued by an ad view or a task,
-- and burned on redemption. Redemption grants an entitlement tier for
-- `duration_days` via the existing fitness_entitlements engine.

CREATE TABLE IF NOT EXISTS fitness_reward_ledger (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('ad', 'task', 'grant', 'redeem', 'expire')),
  delta         INTEGER NOT NULL,                 -- +earn / -spend
  balance_after INTEGER NOT NULL,
  ref_type      TEXT,                             -- 'entitlement' | 'task'
  ref_id        TEXT,                             -- entitlement/task id
  note          TEXT,
  created_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fitness_reward_ledger_user
  ON fitness_reward_ledger(user_id, created_at);

-- Per-member running balance (single source of truth; expiry job decrements).
CREATE TABLE IF NOT EXISTS fitness_reward_balances (
  user_id     TEXT PRIMARY KEY REFERENCES freellm_users(id) ON DELETE CASCADE,
  balance     INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL
);

-- Anti-abuse caps and redemption prices. Guardrail first; enforcement logic
-- lands with the UI.  tokens_per_checkin is the freellm-credit grant per
-- daily check-in (separate from reward scrip balance).
CREATE TABLE IF NOT EXISTS fitness_reward_config (
  key   TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

INSERT OR IGNORE INTO fitness_reward_config (key, value) VALUES
  ('max_earn_per_day', 10),      -- ad/task rewards capped daily (scrip)
  ('tokens_per_checkin', 25000), -- freellm credits granted per daily check-in
  ('scans_per_reward', 1),       -- scrip tokens per scan
  ('tokens_per_ai_day', 20);     -- scrip tokens to redeem one AI-support day