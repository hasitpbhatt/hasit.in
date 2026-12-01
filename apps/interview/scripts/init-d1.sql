CREATE TABLE IF NOT EXISTS interview_users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT
);
CREATE TABLE IF NOT EXISTS interview_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES interview_users(id)
);
DELETE FROM interview_users WHERE username IN ('hasit','monika');
-- Real hashes are NOT committed. Generate locally: node scripts/gen-passwords.js
-- Then seed via: wrangler d1 execute interview --local --command "INSERT INTO interview_users (id, username, password_hash, display_name) VALUES ('u_hasit','hasit','<HASIT_HASH>','hasit')"
-- and: wrangler d1 execute interview --remote --command "INSERT INTO interview_users (id, username, password_hash, display_name) VALUES ('u_hasit','hasit','<HASIT_HASH>','hasit')"
-- Placeholder below — replace __REPLACE_ME__ with real bcrypt hash before seeding
-- INSERT INTO interview_users (id, username, password_hash, display_name) VALUES
-- ('u_hasit', 'hasit', '__REPLACE_WITH_HASIT_HASH__', 'hasit'),
-- ('u_monika', 'monika', '__REPLACE_WITH_MONIKA_HASH__', 'monika');
