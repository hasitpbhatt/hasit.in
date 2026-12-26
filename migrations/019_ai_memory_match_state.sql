-- Server-owned state for Memory Match. A round can be claimed only after the
-- API has recorded all 12 cards as six matched pairs; client-side completion
-- state is never trusted for a credit payout.
ALTER TABLE freellm_game_rounds ADD COLUMN memory_first_index INTEGER;
ALTER TABLE freellm_game_rounds ADD COLUMN memory_matched_mask INTEGER NOT NULL DEFAULT 0;
