-- Fitness runtime schema for the directly mounted Worker application.
--
-- Do not ALTER or repurpose the older fitness_goals/workouts schema from
-- migrations/003_fitness.sql. The root migration runner currently replays old
-- migrations too; keep this one safe to replay where D1 permits it.

CREATE TABLE IF NOT EXISTS fitness_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('workout', 'nutrition', 'sleep', 'water', 'custom')),
  recorded_at TEXT NOT NULL,
  activity TEXT,
  duration_min INTEGER,
  calories INTEGER,
  water_ml INTEGER,
  sets INTEGER,
  reps INTEGER,
  weight REAL,
  hours REAL,
  quality INTEGER,
  label TEXT,
  value TEXT,
  note TEXT,
  scan_data TEXT,
  protein_g REAL,
  carbs_g REAL,
  fat_g REAL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_logs_user_date ON fitness_logs(user_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_fitness_logs_type ON fitness_logs(type);
-- Rebuild the historical index so welcome rows remain exempt even if an older
-- non-partial index with the same name is already present.
DROP INDEX IF EXISTS idx_fitness_logs_user_date_type;
CREATE UNIQUE INDEX IF NOT EXISTS idx_fitness_logs_user_date_type
  ON fitness_logs(user_id, recorded_at, type)
  WHERE activity IS NOT 'Welcome to fitness.hasit.in';

CREATE TABLE IF NOT EXISTS fitness_user_goals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('workout', 'nutrition', 'sleep', 'water', 'custom')),
  target INTEGER NOT NULL,
  current INTEGER NOT NULL DEFAULT 0,
  period TEXT NOT NULL DEFAULT 'day',
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_user_goals_user ON fitness_user_goals(user_id);

CREATE TABLE IF NOT EXISTS daily_streaks (
  user_id TEXT PRIMARY KEY REFERENCES freellm_users(id) ON DELETE CASCADE,
  current_streak INTEGER NOT NULL DEFAULT 0,
  longest_streak INTEGER NOT NULL DEFAULT 0,
  last_checkin TEXT,
  streak_freeze_used INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_checkins (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 10,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_checkins_user_date
  ON daily_checkins(user_id, date);

CREATE TABLE IF NOT EXISTS user_badges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  badge_code TEXT NOT NULL,
  awarded_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_badges_user ON user_badges(user_id);
CREATE INDEX IF NOT EXISTS idx_user_badges_code ON user_badges(badge_code);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_badges_user_code
  ON user_badges(user_id, badge_code);

CREATE TABLE IF NOT EXISTS fitness_badges (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  icon TEXT,
  rarity TEXT NOT NULL DEFAULT 'common'
);
INSERT OR IGNORE INTO fitness_badges (code, name, description, icon, rarity) VALUES
  ('first_log', 'First Step', 'Log your first activity', '🥇', 'common'),
  ('streak_3', 'Three Day Streak', 'Log 3 days in a row', '🔥', 'common'),
  ('streak_7', 'One Week Streak', 'Log 7 days in a row', '🎯', 'rare'),
  ('streak_14', 'Two Week Streak', 'Log 14 days in a row', '🏆', 'rare'),
  ('streak_30', 'One Month Streak', 'Log 30 days in a row', '💎', 'epic'),
  ('streak_60', 'Two Month Streak', 'Log 60 days in a row', '👑', 'epic'),
  ('streak_90', 'Three Month Streak', 'Log 90 days in a row', '🏅', 'legendary'),
  ('streak_365', 'One Year Streak', 'Log 365 days in a row', '🌟', 'legendary');

CREATE TABLE IF NOT EXISTS fitness_profiles (
  user_id TEXT PRIMARY KEY REFERENCES freellm_users(id) ON DELETE CASCADE,
  timezone TEXT,
  timezone_source TEXT NOT NULL DEFAULT 'auto',
  onboarding_complete INTEGER NOT NULL DEFAULT 0,
  calorie_target INTEGER,
  protein_target_g REAL,
  carbs_target_g REAL,
  fat_target_g REAL,
  fiber_target_g REAL,
  water_target_ml INTEGER,
  exercise_target_min INTEGER,
  freellm_key_hash TEXT,
  freellm_key_updated_at INTEGER,
  goal_type TEXT CHECK (goal_type IS NULL OR goal_type IN ('lose', 'maintain', 'gain')),
  sex TEXT CHECK (sex IS NULL OR sex IN ('female', 'male')),
  birth_year INTEGER,
  height_cm REAL,
  weight_kg REAL,
  activity_level TEXT CHECK (activity_level IS NULL OR activity_level IN ('sedentary', 'light', 'moderate', 'active', 'athlete')),
  staple_roti_count INTEGER,
  staple_rice_cups REAL,
  staple_other_g INTEGER,
  staple_other_label TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_profiles_freellm_key
  ON fitness_profiles(freellm_key_hash);

-- Generation markers stop sessions created before privacy deletion from
-- recreating Fitness data. New authentication sessions capture this generation.
CREATE TABLE IF NOT EXISTS fitness_session_revocations (
  user_id TEXT PRIMARY KEY REFERENCES freellm_users(id) ON DELETE CASCADE,
  generation TEXT NOT NULL,
  revoked_at INTEGER NOT NULL
);

-- Requests admitted before deletion drain through this lease table. A delete
-- marks the lease as draining, waits for active requests to finish, removes
-- the user's data, and only then allows the new session generation through.
CREATE TABLE IF NOT EXISTS fitness_session_fences (
  user_id TEXT PRIMARY KEY REFERENCES freellm_users(id) ON DELETE CASCADE,
  generation TEXT,
  deleting INTEGER NOT NULL DEFAULT 0 CHECK (deleting IN (0, 1)),
  deleting_at INTEGER,
  deletion_id TEXT,
  deletion_expires_at INTEGER
);
CREATE TABLE IF NOT EXISTS fitness_session_request_leases (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  generation TEXT,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_session_request_leases_user_expiry
  ON fitness_session_request_leases(user_id, expires_at);

CREATE TABLE IF NOT EXISTS fitness_scan_usage (
  user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, date)
);

CREATE TABLE IF NOT EXISTS fitness_scan_ledger (
  user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  scan_id TEXT NOT NULL,
  log_id TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, scan_id)
);
CREATE INDEX IF NOT EXISTS idx_fitness_scan_ledger_log
  ON fitness_scan_ledger(user_id, log_id);

CREATE TABLE IF NOT EXISTS fitness_habits (
  user_id TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  habit TEXT NOT NULL,
  value REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, recorded_at, habit)
);
CREATE INDEX IF NOT EXISTS idx_fitness_habits_user_date
  ON fitness_habits(user_id, recorded_at);

CREATE TABLE IF NOT EXISTS fitness_measurements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  weight_kg REAL,
  waist_cm REAL,
  hips_cm REAL,
  arms_cm REAL,
  note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_id, recorded_at)
);
CREATE INDEX IF NOT EXISTS idx_fitness_measurements_user_date
  ON fitness_measurements(user_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS fitness_foods (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  brand TEXT,
  category TEXT,
  per_100g_calories REAL NOT NULL,
  per_100g_protein_g REAL NOT NULL DEFAULT 0,
  per_100g_carbs_g REAL NOT NULL DEFAULT 0,
  per_100g_fat_g REAL NOT NULL DEFAULT 0,
  default_portion_g REAL NOT NULL DEFAULT 100,
  portion_label TEXT,
  source TEXT NOT NULL DEFAULT 'seed',
  user_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_foods_name ON fitness_foods(name);
INSERT OR IGNORE INTO fitness_foods (
  id, name, brand, category, per_100g_calories, per_100g_protein_g,
  per_100g_carbs_g, per_100g_fat_g, default_portion_g, portion_label,
  source, user_id, created_at, updated_at
) VALUES
  ('seed-chapati', 'Chapati (roti)', NULL, 'bread', 300, 10, 50, 4, 40, '1 roti', 'seed', NULL, 0, 0),
  ('seed-rice-cooked', 'Plain rice, cooked', NULL, 'rice', 130, 2.7, 28, 0.3, 150, '1 bowl', 'seed', NULL, 0, 0),
  ('seed-dal-tadka', 'Dal tadka', NULL, 'dal', 120, 6, 15, 3, 150, '1 bowl', 'seed', NULL, 0, 0),
  ('seed-rajma', 'Rajma, cooked', NULL, 'dal', 140, 8, 20, 3, 150, '1 bowl', 'seed', NULL, 0, 0),
  ('seed-chole', 'Chole, cooked', NULL, 'dal', 160, 8, 20, 5, 150, '1 bowl', 'seed', NULL, 0, 0),
  ('seed-idli', 'Idli', NULL, 'south indian', 145, 4, 30, 0.5, 80, '2 idli', 'seed', NULL, 0, 0),
  ('seed-dosa', 'Dosa, plain', NULL, 'south indian', 170, 4, 30, 4, 120, '1 dosa', 'seed', NULL, 0, 0),
  ('seed-upma', 'Upma', NULL, 'breakfast', 125, 3, 22, 3, 150, '1 bowl', 'seed', NULL, 0, 0),
  ('seed-poha', 'Poha', NULL, 'breakfast', 130, 2.5, 25, 3, 150, '1 bowl', 'seed', NULL, 0, 0),
  ('seed-paratha', 'Paratha, plain', NULL, 'bread', 300, 7, 45, 11, 80, '1 paratha', 'seed', NULL, 0, 0),
  ('seed-mixed-veg', 'Mixed vegetable sabzi', NULL, 'sabzi', 90, 2, 10, 5, 150, '1 bowl', 'seed', NULL, 0, 0),
  ('seed-palak-paneer', 'Palak paneer', NULL, 'paneer', 180, 7, 8, 14, 150, '1 bowl', 'seed', NULL, 0, 0),
  ('seed-paneer-raw', 'Paneer, raw', 'Amul', 'paneer', 290, 20, 3, 22, 100, '100 g', 'seed', NULL, 0, 0),
  ('seed-curd', 'Curd (dahi)', NULL, 'dairy', 60, 3.5, 4.7, 3.3, 100, '1 small bowl', 'seed', NULL, 0, 0),
  ('seed-chicken-curry', 'Chicken curry', NULL, 'non-veg', 180, 12, 5, 12, 200, '1 bowl', 'seed', NULL, 0, 0),
  ('seed-egg-curry', 'Egg curry', NULL, 'non-veg', 150, 10, 5, 10, 200, '1 bowl', 'seed', NULL, 0, 0),
  ('seed-veg-biryani', 'Vegetable biryani', NULL, 'rice', 170, 4, 26, 6, 200, '1 plate', 'seed', NULL, 0, 0),
  ('seed-samosa', 'Samosa', NULL, 'street food', 260, 4, 30, 14, 60, '1 samosa', 'seed', NULL, 0, 0),
  ('seed-sprouts', 'Sprouts, cooked', NULL, 'snack', 100, 8, 15, 0.5, 100, '1 bowl', 'seed', NULL, 0, 0),
  ('seed-peanuts', 'Peanuts, roasted', NULL, 'snack', 570, 26, 16, 49, 30, '1 handful', 'seed', NULL, 0, 0),
  ('seed-banana', 'Banana', NULL, 'fruit', 89, 1.1, 23, 0.3, 120, '1 medium', 'seed', NULL, 0, 0),
  ('seed-apple', 'Apple', NULL, 'fruit', 52, 0.3, 14, 0.2, 180, '1 medium', 'seed', NULL, 0, 0),
  ('seed-chai', 'Masala chai with sugar', NULL, 'drink', 60, 1.5, 9, 2, 150, '1 cup', 'seed', NULL, 0, 0),
  ('seed-gulab-jamun', 'Gulab jamun', NULL, 'sweet', 330, 3, 50, 13, 40, '1 piece', 'seed', NULL, 0, 0),
  ('seed-amul-milk', 'Taaza milk, toned', 'Amul', 'dairy', 58, 3, 4.7, 3.3, 200, '1 glass', 'seed', NULL, 0, 0),
  ('seed-maggi-noodles', '2-Minute Masala Noodles', 'Maggi', 'instant', 400, 9, 62, 13, 70, '1 pack', 'seed', NULL, 0, 0),
  ('seed-chicken-breast', 'Chicken breast, cooked', NULL, 'non-veg', 165, 31, 0, 3.6, 150, '1 fillet', 'seed', NULL, 0, 0),
  ('seed-egg-boiled', 'Boiled egg', NULL, 'non-veg', 155, 13, 1.1, 11, 100, '2 eggs', 'seed', NULL, 0, 0),
  ('seed-tofu-firm', 'Tofu, firm', NULL, 'protein', 144, 17, 3, 9, 100, '100 g', 'seed', NULL, 0, 0),
  ('seed-soya-chunks', 'Soya chunks, cooked', NULL, 'protein', 105, 11, 7, 1, 100, '1 bowl', 'seed', NULL, 0, 0);

CREATE TABLE IF NOT EXISTS fitness_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  url TEXT,
  audience TEXT NOT NULL DEFAULT 'all'
    CHECK (audience IN ('all', 'free', 'pro', 'enterprise', 'test')),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'scheduled', 'sent', 'cancelled')),
  sticky INTEGER NOT NULL DEFAULT 0,
  send_at INTEGER,
  sent_at INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_notifications_due
  ON fitness_notifications(status, send_at);

CREATE TABLE IF NOT EXISTS fitness_notification_views (
  notification_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  viewed_at INTEGER,
  dismissed_at INTEGER,
  PRIMARY KEY (notification_id, user_id)
);

CREATE TABLE IF NOT EXISTS fitness_coach_usage (
  user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, date)
);

CREATE TABLE IF NOT EXISTS fitness_entitlements (
  user_id TEXT PRIMARY KEY REFERENCES freellm_users(id) ON DELETE CASCADE,
  tier TEXT NOT NULL DEFAULT 'free' CHECK (tier IN ('free', 'plus', 'coach')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'trial', 'revoked', 'expired')),
  trial_ends_at INTEGER,
  ends_at INTEGER,
  granted_by TEXT,
  note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_entitlements_tier
  ON fitness_entitlements(tier, status);
INSERT OR IGNORE INTO fitness_entitlements (user_id, tier, status, note, created_at, updated_at)
SELECT id, 'plus', 'active', 'Grandfathered at entitlements launch', created_at, updated_at
FROM freellm_users
WHERE id IN (SELECT user_id FROM fitness_profiles UNION SELECT user_id FROM fitness_logs);

CREATE TABLE IF NOT EXISTS fitness_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  surface TEXT,
  status INTEGER,
  error_code TEXT,
  latency_ms INTEGER,
  properties TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_events_name_time ON fitness_events(name, created_at);
CREATE INDEX IF NOT EXISTS idx_fitness_events_user_time ON fitness_events(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_fitness_events_time ON fitness_events(created_at);

CREATE TABLE IF NOT EXISTS fitness_preferences (
  user_id TEXT PRIMARY KEY REFERENCES freellm_users(id) ON DELETE CASCADE,
  diets TEXT NOT NULL DEFAULT '[]',
  allergens TEXT NOT NULL DEFAULT '[]',
  avoid TEXT NOT NULL DEFAULT '[]',
  likes TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'coach' CHECK (source IN ('coach', 'manual', 'onboarding')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fitness_preference_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'coach',
  added TEXT NOT NULL DEFAULT '[]',
  removed TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_preference_updates_user
  ON fitness_preference_updates(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS fitness_body_profile (
  user_id TEXT PRIMARY KEY REFERENCES freellm_users(id) ON DELETE CASCADE,
  goal_type TEXT NOT NULL CHECK (goal_type IN ('lose', 'maintain', 'gain')),
  sex TEXT NOT NULL CHECK (sex IN ('female', 'male')),
  birth_year INTEGER NOT NULL,
  height_cm REAL NOT NULL,
  weight_kg REAL NOT NULL,
  activity_level TEXT NOT NULL CHECK (activity_level IN ('sedentary', 'light', 'moderate', 'active', 'athlete')),
  bmr INTEGER NOT NULL,
  tdee INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_body_profile_user ON fitness_body_profile(user_id);

CREATE TABLE IF NOT EXISTS fitness_leaderboard_preferences (
  user_id TEXT PRIMARY KEY REFERENCES freellm_users(id) ON DELETE CASCADE,
  opt_in INTEGER NOT NULL DEFAULT 0 CHECK (opt_in IN (0, 1)),
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fitness_rate_limits (
  key_hash TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  hits INTEGER NOT NULL CHECK (hits > 0),
  PRIMARY KEY (key_hash, window_start)
);
CREATE INDEX IF NOT EXISTS idx_fitness_rate_limits_window ON fitness_rate_limits(window_start);

CREATE TABLE IF NOT EXISTS fitness_reward_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('ad', 'task', 'grant', 'redeem', 'expire')),
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  ref_type TEXT,
  ref_id TEXT,
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_reward_ledger_user
  ON fitness_reward_ledger(user_id, created_at);

CREATE TABLE IF NOT EXISTS fitness_reward_balances (
  user_id TEXT PRIMARY KEY REFERENCES freellm_users(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fitness_reward_config (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT OR IGNORE INTO fitness_reward_config (key, value) VALUES
  ('max_earn_per_day', 10),
  ('tokens_per_checkin', 25000),
  ('scans_per_reward', 1),
  ('tokens_per_ai_day', 20);

-- Canonicalize whitespace-variant labels on recognized managed tokens too, so
-- they remain covered by the exact-label uniqueness index below.
-- Preserve legacy personal token hashes while moving them off the reserved label.
UPDATE freellm_api_tokens
SET label = 'Fitness (personal)'
WHERE lower(trim(label, ' ' || char(9) || char(10) || char(11) || char(12) || char(13))) = 'fitness'
  AND label <> 'Fitness (personal)'
  AND NOT EXISTS (
    SELECT 1
    FROM fitness_profiles
    WHERE fitness_profiles.user_id = freellm_api_tokens.user_id
      AND fitness_profiles.freellm_key_hash IS NOT NULL
      AND fitness_profiles.freellm_key_updated_at = freellm_api_tokens.created_at
  );

UPDATE freellm_api_tokens
SET label = 'fitness'
WHERE lower(trim(label, ' ' || char(9) || char(10) || char(11) || char(12) || char(13))) = 'fitness'
  AND EXISTS (
    SELECT 1
    FROM fitness_profiles
    WHERE fitness_profiles.user_id = freellm_api_tokens.user_id
      AND fitness_profiles.freellm_key_hash IS NOT NULL
      AND fitness_profiles.freellm_key_updated_at = freellm_api_tokens.created_at
  );

-- Keep uniqueness limited to the Fitness-owned label so unrelated user token
-- labels remain governed by the FreeLLM API's existing contract.
CREATE UNIQUE INDEX IF NOT EXISTS idx_freellm_api_tokens_fitness_user
  ON freellm_api_tokens(user_id)
  WHERE label = 'fitness';
