# Fitness runtime schema — source of truth

The Fitness app (`fitness.hasit.in`) runs from `apps/fitness/` with its own
Google OAuth + KV sessions, but reads/writes the shared D1 database
`hasit-in`. This file documents the tables the **runtime code actually uses**.

> ⚠️ `migrations/003_fitness.sql` (root) defines an older, unused schema
> (`fitness_workouts`, `fitness_goals`, `fitness_streaks` → `core_users`).
> Do not build against it. The canonical chain for Fitness runtime tables is
> `migrations/015_fitness_runtime.sql` plus later migrations
> (`023_fitness_exercises.sql` adds the exercise system below). Keep new
> Fitness migrations replay-safe (`IF NOT EXISTS` / `INSERT OR IGNORE`)
> because the root runner replays old migrations.

## Core logging model

### `fitness_logs` — daily anchor rows

One row per user per day per type
(`UNIQUE(user_id, recorded_at, type)`, partial index exempting the welcome
row). Types: `workout | nutrition | sleep | water | custom`.

- Streaks, dashboard totals, goals, and the leaderboard read this table.
- Multi-entry types aggregate into the single row: nutrition scans append
  via `scan_data` + `fitness_scan_ledger`; built workouts append via the
  session tables below.
- Workout columns `sets` / `reps` / `weight` hold the **quick-log** strength
  details, or day totals rolled up from built sessions (sets/reps summed,
  weight = top weight only when the session had a single exercise).

### Related runtime tables (from 015)

| Table | Purpose |
|---|---|
| `fitness_profiles`, `fitness_body_profile` | timezone, onboarding, targets, body stats |
| `fitness_user_goals` | per-type goals (progress computed from `fitness_logs`) |
| `daily_streaks`, `daily_checkins`, `user_badges`, `fitness_badges` | streaks & badges |
| `fitness_foods` | food DB; global rows `user_id IS NULL`, custom rows user-scoped |
| `fitness_scan_usage`, `fitness_scan_ledger` | AI scan quota + idempotent scan writes |
| `fitness_habits`, `fitness_measurements` | habit days, body measurements |
| `fitness_preference_updates` / `fitness_preferences` | coach personalization |

## Exercise system (migration 023)

Normalized detail lives beside — never instead of — the `fitness_logs`
anchor. Saving a built workout upserts/appends to the day's workout anchor
(duration/sets/reps rolled up) and inserts the detail rows in one D1 batch,
then updates streaks.

| Table | Purpose |
|---|---|
| `fitness_exercises` | Library. Global rows (`user_id IS NULL`, seeded) + per-user customs. Columns: `name`, `muscle`, `equipment`. Name lookup is case-insensitive; a custom name matching a global exercise reuses the global row. |
| `fitness_routines` | Templates. Global starters (Full body A, Push, Pull, Legs, Upper, Lower) + user routines. |
| `fitness_routine_items` | Ordered routine exercises with `target_sets` / `target_reps`. PK `(routine_id, position)`. |
| `fitness_workout_sessions` | One built workout. `recorded_at` (day), `log_id` → anchor row, optional `routine_id`, `duration_min`, `note`. Many per day allowed. |
| `fitness_workout_exercises` | Session → exercises, ordered by `position`. |
| `fitness_workout_sets` | `set_number`, `reps`, `weight` (kg), `rpe`. Denormalized `session_id` + `exercise_id` for analytics queries (PRs, volume, est. 1RM via Epley). |

### Invariants & edge cases

- **Idempotent saves:** clients send a generated session `id`; replays
  (offline queue, lost responses, retries) return the existing session
  (`duplicate: true`) instead of double-logging. The offline mutation queue
  in `src/lib/api.ts` replays with the same body.
- **Duration:** explicit `duration_min` wins; otherwise the server estimates
  ~3 min/set so leaderboard minutes still credit the session
  (`duration_estimated: true` in the response). The builder's session timer
  supplies real elapsed minutes.
- **Correction window:** sessions follow the same 7-day rule as logs.
- **Deleting a session** removes its detail rows and decrements the anchor's
  duration/sets/reps (clamped ≥ 0); the anchor row stays because it may
  pre-date the session as a quick log.
- **Deleting or re-dating the anchor log** (Log page edit/delete) cascades to
  its sessions in the same operation, mirroring the scan-ledger maintenance —
  sessions never outlive or drift away from their anchor day. Both are
  no-ops when the exercise tables don't exist yet.
- **Privacy:** data export includes custom exercises, sessions, sets,
  routines, and routine items; account deletion removes them children-first
  behind the deletion fence. Both tolerate a pre-023 database (export
  returns `[]`, deletion skips the tables).
- **Pre-migration behaviour:** workout endpoints return
  `503 workouts_unavailable`; the Log page then falls back to quick logging
  with templates, so deploying the frontend before applying migration 023
  is safe (but apply `023_fitness_exercises.sql` with the release).

## API surface (workouts)

Router: `functions/routes/workouts.ts`, mounted in `functions/app.ts`.

- `GET  /api/fitness/exercises?q=&muscle=&limit=` — library search (global + own, recently used first)
- `POST /api/fitness/exercises` — find-or-create a custom exercise
- `GET  /api/fitness/exercises/:id/stats` — PRs (top weight, best est. 1RM, best session volume) + last 20 sessions
- `GET  /api/fitness/routines` / `POST` / `DELETE /:id` (own only)
- `POST /api/fitness/workouts` — save a session (idempotent by `id`)
- `GET  /api/fitness/workouts?date=` / `?start=&end=` / recent 20
- `GET  /api/fitness/workouts/stats?days=28` — totals + per-exercise volume/PRs
- `GET|DELETE /api/fitness/workouts/:id`
