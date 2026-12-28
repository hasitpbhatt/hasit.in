-- Exercise library, routines, and structured workout sessions for Fitness.
--
-- Design (see apps/fitness/FITNESS_SCHEMA.md):
--   * `fitness_logs` stays the single daily workout row ("streak anchor")
--     used by dashboards, streaks, and the leaderboard. Saving a detailed
--     workout upserts/appends to that row; the detail lives in the tables
--     below, so many sessions per day are possible without breaking the
--     one-log-per-type-per-day contract.
--   * Exercises follow the `fitness_foods` precedent: global rows have
--     user_id NULL, custom rows are user-scoped.
--   * All statements are replay-safe (the root runner replays migrations).

CREATE TABLE IF NOT EXISTS fitness_exercises (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES freellm_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  muscle TEXT,
  equipment TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_exercises_user ON fitness_exercises(user_id);
CREATE INDEX IF NOT EXISTS idx_fitness_exercises_name ON fitness_exercises(name);
-- SQLite treats NULLs as distinct in UNIQUE indexes, so this only dedupes
-- per-user custom exercises; global rows are deduped by their seed ids and
-- by the find-by-name lookup in the API.
CREATE UNIQUE INDEX IF NOT EXISTS idx_fitness_exercises_user_name
  ON fitness_exercises(user_id, name COLLATE NOCASE)
  WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS fitness_routines (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES freellm_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_routines_user ON fitness_routines(user_id);

CREATE TABLE IF NOT EXISTS fitness_routine_items (
  routine_id TEXT NOT NULL REFERENCES fitness_routines(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  exercise_id TEXT NOT NULL REFERENCES fitness_exercises(id),
  target_sets INTEGER,
  target_reps INTEGER,
  PRIMARY KEY (routine_id, position)
);

CREATE TABLE IF NOT EXISTS fitness_workout_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES freellm_users(id) ON DELETE CASCADE,
  recorded_at TEXT NOT NULL,
  log_id TEXT,
  routine_id TEXT,
  title TEXT,
  duration_min INTEGER,
  note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_workout_sessions_user_day
  ON fitness_workout_sessions(user_id, recorded_at DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS fitness_workout_exercises (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES fitness_workout_sessions(id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL REFERENCES fitness_exercises(id),
  position INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_workout_exercises_session
  ON fitness_workout_exercises(session_id, position);

CREATE TABLE IF NOT EXISTS fitness_workout_sets (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES fitness_workout_sessions(id) ON DELETE CASCADE,
  workout_exercise_id TEXT NOT NULL REFERENCES fitness_workout_exercises(id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL REFERENCES fitness_exercises(id),
  set_number INTEGER NOT NULL,
  reps INTEGER,
  weight REAL,
  rpe REAL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_workout_sets_session
  ON fitness_workout_sets(session_id, workout_exercise_id, set_number);
CREATE INDEX IF NOT EXISTS idx_fitness_workout_sets_exercise
  ON fitness_workout_sets(exercise_id, session_id);

-- ---------------------------------------------------------------------------
-- Global exercise library (user_id NULL). Deterministic ids so replays and
-- the seeded routines below stay stable.
-- ---------------------------------------------------------------------------
INSERT OR IGNORE INTO fitness_exercises (id, user_id, name, muscle, equipment, created_at, updated_at) VALUES
  ('seed-ex-bench-press', NULL, 'Bench press', 'chest', 'barbell', 0, 0),
  ('seed-ex-incline-db-press', NULL, 'Incline dumbbell press', 'chest', 'dumbbell', 0, 0),
  ('seed-ex-push-up', NULL, 'Push-up', 'chest', 'bodyweight', 0, 0),
  ('seed-ex-chest-fly', NULL, 'Chest fly', 'chest', 'dumbbell', 0, 0),
  ('seed-ex-dip', NULL, 'Dip', 'chest', 'bodyweight', 0, 0),
  ('seed-ex-deadlift', NULL, 'Deadlift', 'back', 'barbell', 0, 0),
  ('seed-ex-barbell-row', NULL, 'Barbell row', 'back', 'barbell', 0, 0),
  ('seed-ex-lat-pulldown', NULL, 'Lat pulldown', 'back', 'cable', 0, 0),
  ('seed-ex-pull-up', NULL, 'Pull-up', 'back', 'bodyweight', 0, 0),
  ('seed-ex-seated-row', NULL, 'Seated cable row', 'back', 'cable', 0, 0),
  ('seed-ex-romanian-deadlift', NULL, 'Romanian deadlift', 'back', 'barbell', 0, 0),
  ('seed-ex-squat', NULL, 'Squat', 'legs', 'barbell', 0, 0),
  ('seed-ex-leg-press', NULL, 'Leg press', 'legs', 'machine', 0, 0),
  ('seed-ex-lunge', NULL, 'Lunge', 'legs', 'dumbbell', 0, 0),
  ('seed-ex-leg-curl', NULL, 'Leg curl', 'legs', 'machine', 0, 0),
  ('seed-ex-leg-extension', NULL, 'Leg extension', 'legs', 'machine', 0, 0),
  ('seed-ex-calf-raise', NULL, 'Calf raise', 'legs', 'machine', 0, 0),
  ('seed-ex-hip-thrust', NULL, 'Hip thrust', 'legs', 'barbell', 0, 0),
  ('seed-ex-overhead-press', NULL, 'Overhead press', 'shoulders', 'barbell', 0, 0),
  ('seed-ex-lateral-raise', NULL, 'Lateral raise', 'shoulders', 'dumbbell', 0, 0),
  ('seed-ex-rear-delt-fly', NULL, 'Rear delt fly', 'shoulders', 'cable', 0, 0),
  ('seed-ex-bicep-curl', NULL, 'Bicep curl', 'arms', 'dumbbell', 0, 0),
  ('seed-ex-hammer-curl', NULL, 'Hammer curl', 'arms', 'dumbbell', 0, 0),
  ('seed-ex-tricep-pushdown', NULL, 'Tricep pushdown', 'arms', 'cable', 0, 0),
  ('seed-ex-skull-crusher', NULL, 'Skull crusher', 'arms', 'barbell', 0, 0),
  ('seed-ex-plank', NULL, 'Plank', 'core', 'bodyweight', 0, 0),
  ('seed-ex-running', NULL, 'Running', 'cardio', 'none', 0, 0),
  ('seed-ex-walking', NULL, 'Walking', 'cardio', 'none', 0, 0),
  ('seed-ex-cycling', NULL, 'Cycling', 'cardio', 'none', 0, 0),
  ('seed-ex-swimming', NULL, 'Swimming', 'cardio', 'none', 0, 0),
  ('seed-ex-yoga', NULL, 'Yoga', 'mobility', 'none', 0, 0),
  ('seed-ex-stretching', NULL, 'Stretching', 'mobility', 'none', 0, 0);

-- Global starter routines (user_id NULL).
INSERT OR IGNORE INTO fitness_routines (id, user_id, name, created_at, updated_at) VALUES
  ('seed-routine-full-body', NULL, 'Full body A', 0, 0),
  ('seed-routine-push', NULL, 'Push day', 0, 0),
  ('seed-routine-pull', NULL, 'Pull day', 0, 0),
  ('seed-routine-legs', NULL, 'Legs day', 0, 0),
  ('seed-routine-upper', NULL, 'Upper body', 0, 0),
  ('seed-routine-lower', NULL, 'Lower body', 0, 0);

INSERT OR IGNORE INTO fitness_routine_items (routine_id, position, exercise_id, target_sets, target_reps) VALUES
  ('seed-routine-full-body', 0, 'seed-ex-squat', 3, 5),
  ('seed-routine-full-body', 1, 'seed-ex-bench-press', 3, 5),
  ('seed-routine-full-body', 2, 'seed-ex-barbell-row', 3, 8),
  ('seed-routine-full-body', 3, 'seed-ex-plank', 3, 60),
  ('seed-routine-push', 0, 'seed-ex-bench-press', 4, 8),
  ('seed-routine-push', 1, 'seed-ex-overhead-press', 3, 8),
  ('seed-routine-push', 2, 'seed-ex-incline-db-press', 3, 10),
  ('seed-routine-push', 3, 'seed-ex-lateral-raise', 3, 12),
  ('seed-routine-push', 4, 'seed-ex-tricep-pushdown', 3, 12),
  ('seed-routine-pull', 0, 'seed-ex-deadlift', 3, 5),
  ('seed-routine-pull', 1, 'seed-ex-lat-pulldown', 4, 8),
  ('seed-routine-pull', 2, 'seed-ex-seated-row', 3, 10),
  ('seed-routine-pull', 3, 'seed-ex-bicep-curl', 3, 12),
  ('seed-routine-pull', 4, 'seed-ex-hammer-curl', 2, 12),
  ('seed-routine-legs', 0, 'seed-ex-squat', 4, 6),
  ('seed-routine-legs', 1, 'seed-ex-romanian-deadlift', 3, 8),
  ('seed-routine-legs', 2, 'seed-ex-leg-press', 3, 10),
  ('seed-routine-legs', 3, 'seed-ex-leg-curl', 3, 12),
  ('seed-routine-legs', 4, 'seed-ex-calf-raise', 4, 12),
  ('seed-routine-upper', 0, 'seed-ex-bench-press', 4, 8),
  ('seed-routine-upper', 1, 'seed-ex-barbell-row', 4, 8),
  ('seed-routine-upper', 2, 'seed-ex-overhead-press', 3, 10),
  ('seed-routine-upper', 3, 'seed-ex-lat-pulldown', 3, 10),
  ('seed-routine-upper', 4, 'seed-ex-bicep-curl', 3, 12),
  ('seed-routine-upper', 5, 'seed-ex-tricep-pushdown', 3, 12),
  ('seed-routine-lower', 0, 'seed-ex-squat', 4, 6),
  ('seed-routine-lower', 1, 'seed-ex-hip-thrust', 3, 8),
  ('seed-routine-lower', 2, 'seed-ex-lunge', 3, 10),
  ('seed-routine-lower', 3, 'seed-ex-leg-extension', 3, 12),
  ('seed-routine-lower', 4, 'seed-ex-leg-curl', 3, 12);
