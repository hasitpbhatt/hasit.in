-- Explicit ownership links for anonymous HP wallets.
-- A wallet can be linked to one AI user; an AI user may recover multiple
-- wallets. The raw wallet token remains only in the browser cookie.

CREATE TABLE IF NOT EXISTS hasit_hp_wallet_links (
  wallet_id  TEXT PRIMARY KEY REFERENCES hasit_hp_wallets(id) ON DELETE CASCADE,
  ai_user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  linked_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hp_wallet_links_user_time
  ON hasit_hp_wallet_links(ai_user_id, linked_at DESC);
