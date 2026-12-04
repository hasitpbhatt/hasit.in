-- Interview (interview.hasit.in) auth.
--
-- The standalone Pages project kept users in its own D1 database with bcrypt
-- hashes. The app now lives in the unified Worker: password hashes are
-- PBKDF2-SHA256 and sessions are ES256 JWTs, so only the users table is stored.
--
-- Seeding is deliberately not part of this migration. Generate a hash with
--   node apps/interview/scripts/seed-users.mjs hasit '<password>'
-- and apply the emitted INSERT with `wrangler d1 execute hasit-in --remote`.

CREATE TABLE IF NOT EXISTS interview_users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
