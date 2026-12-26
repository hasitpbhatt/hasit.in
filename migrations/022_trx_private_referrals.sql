-- Private referral links for FaucetPay email recipients.
-- The public URL contains only a random token. D1 stores its SHA-256 hash and
-- the private referral row ID; the recipient remains in trx_refs, never in the
-- token or in public referral URLs.

CREATE TABLE IF NOT EXISTS trx_referral_tokens (
    token_hash  TEXT PRIMARY KEY,
    ref_id      INTEGER NOT NULL,
    created_at  INTEGER NOT NULL,
    FOREIGN KEY (ref_id) REFERENCES trx_refs(id)
);

CREATE INDEX IF NOT EXISTS idx_trx_referral_tokens_ref_id
    ON trx_referral_tokens(ref_id);
