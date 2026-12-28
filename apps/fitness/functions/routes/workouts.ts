// Exercise library, routines, and structured workout sessions.
//
// Architecture (see apps/fitness/FITNESS_SCHEMA.md):
//   * `fitness_logs` remains the single daily workout row that streaks,
//     dashboards, and the leaderboard read. Saving a detailed session
//     inserts-or-appends to that row (mirroring how food scans aggregate
//     into the daily nutrition row), so several sessions per day work
//     without breaking the one-log-per-type-per-day contract.
//   * The detail (exercises, sets) lives in fitness_workout_sessions /
//     fitness_workout_exercises / fitness_workout_sets.
//   * Exercises follow the fitness_foods precedent: global rows have
//     user_id NULL, custom rows are user-scoped.
//
// Sessions are idempotent by client-supplied id: the offline queue replays
// a queued POST after a lost response, and this handler returns the
// already-saved session instead of double-logging it.

import { Hono } from 'hono'
import { newId } from '../lib/crypto'
import { resolveTimezone } from '../lib/profile'
import { getSession } from '../lib/session'
import { updateStreaks } from '../lib/streaks'
import { addDays, localDate } from '../lib/time'
import type { Bindings } from '../lib/types'

const app = new Hono<{ Bindings: Bindings }>()

const CORRECTION_WINDOW_DAYS = 7
const MAX_EXERCISES_PER_WORKOUT = 30
const MAX_SETS_PER_EXERCISE = 20
const MAX_REPS = 10_000
const MAX_WEIGHT_KG = 1_000
const MAX_RPE = 10

type Db = Bindings['DB']

type ExerciseRow = {
  id: string
  user_id: string | null
  name: string
  muscle: string | null
  equipment: string | null
  created_at: number
  updated_at: number
}

type SetInput = { reps: number | null; weight: number | null; rpe: number | null }
type ExerciseInput = {
  exercise: ExerciseRow
  sets: SetInput[]
}

function isMissingSchema(err: unknown): boolean {
  return /no such table|has no column/i.test(String(err))
}

/** Maps a missing-migration failure to a clean 503 the client can degrade from. */
function dbError(c: { json: (body: unknown, status?: number) => Response }, err: unknown): Response {
  if (isMissingSchema(err)) {
    return c.json(
      { error: 'workouts_unavailable', message: 'Exercise tracking is not available yet. Quick workout logging still works.' },
      503,
    )
  }
  throw err
}

function correctionDate(value: unknown, today: string): string | null {
  if (value === null || value === undefined) return today
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  if (value > today) return null
  if (value < addDays(today, -CORRECTION_WINDOW_DAYS)) return null
  return value
}

function isDateString(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
}

/** Epley estimated one-rep max; null when the set cannot produce one. */
function est1rm(reps: number | null, weight: number | null): number | null {
  if ((reps === null || reps === undefined) || (weight === null || weight === undefined) || reps <= 0 || weight <= 0) return null
  return Math.round(weight * (1 + reps / 30) * 10) / 10
}

function optionalInt(value: unknown, max: number): number | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) return undefined
  return value
}

function optionalNumber(value: unknown, max: number): number | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) return undefined
  return value
}

function optionalText(value: unknown, maxLen: number): string | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string' || value.length > maxLen) return undefined
  const trimmed = value.trim()
  return trimmed || null
}

async function findExerciseById(db: Db, id: string, userId: string): Promise<ExerciseRow | null> {
  return db
    .prepare('SELECT * FROM fitness_exercises WHERE id = ? AND (user_id IS NULL OR user_id = ?)')
    .bind(id, userId)
    .first<ExerciseRow>()
}

/**
 * Resolves a client-supplied exercise reference to a library row, creating a
 * user-scoped custom exercise for a new name. A name matching a global row
 * reuses the global row (so the library stays shared, like foods).
 */
async function resolveExercise(
  db: Db,
  userId: string,
  raw: Record<string, unknown>,
  now: number,
): Promise<ExerciseRow | null> {
  if (typeof raw.exercise_id === 'string' && raw.exercise_id) {
    return findExerciseById(db, raw.exercise_id, userId)
  }
  const name = optionalText(raw.name, 80)
  if (!name) return null
  const existing = await db
    .prepare(
      `SELECT * FROM fitness_exercises
       WHERE (user_id IS NULL OR user_id = ?) AND lower(name) = lower(?)
       ORDER BY (user_id IS NULL) ASC, name ASC LIMIT 1`,
    )
    .bind(userId, name)
    .first<ExerciseRow>()
  if (existing) return existing

  const muscle = optionalText(raw.muscle, 40)
  const equipment = optionalText(raw.equipment, 40)
  const id = newId()
  await db
    .prepare(
      `INSERT OR IGNORE INTO fitness_exercises (id, user_id, name, muscle, equipment, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, userId, name, muscle ?? null, equipment ?? null, now, now)
    .run()
  const created = await db
    .prepare(
      `SELECT * FROM fitness_exercises
       WHERE (user_id IS NULL OR user_id = ?) AND lower(name) = lower(?)
       ORDER BY (user_id IS NULL) ASC, name ASC LIMIT 1`,
    )
    .bind(userId, name)
    .first<ExerciseRow>()
  return created
}

function parseSets(raw: unknown): SetInput[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SETS_PER_EXERCISE) return null
  const sets: SetInput[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null
    const row = item as Record<string, unknown>
    const reps = optionalInt(row.reps, MAX_REPS)
    const weight = optionalNumber(row.weight, MAX_WEIGHT_KG)
    const rpeRaw = optionalNumber(row.rpe, MAX_RPE)
    if (reps === undefined || weight === undefined || rpeRaw === undefined) return null
    if (reps !== null && rpeRaw !== null && (rpeRaw < 1)) return null
    sets.push({ reps, weight, rpe: rpeRaw })
  }
  return sets
}

async function parseExercises(
  db: Db,
  userId: string,
  raw: unknown,
  now: number,
): Promise<ExerciseInput[] | null> {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_EXERCISES_PER_WORKOUT) return null
  const parsed: ExerciseInput[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null
    const row = item as Record<string, unknown>
    const exercise = await resolveExercise(db, userId, row, now)
    if (!exercise) return null
    const sets = parseSets(row.sets)
    if (!sets) return null
    parsed.push({ exercise, sets })
  }
  return parsed
}

async function loadSessionsNested(
  db: Db,
  userId: string,
  sessionIds: string[],
): Promise<Map<string, Record<string, unknown>[]>> {
  void userId
  if (sessionIds.length === 0) return new Map()
  const placeholders = sessionIds.map(() => '?').join(', ')
  const [exerciseRows, setRows] = await Promise.all([
    db
      .prepare(
        `SELECT we.id AS workout_exercise_id, we.session_id, we.exercise_id, we.position,
                e.name, e.muscle, e.equipment, e.user_id AS exercise_user_id
         FROM fitness_workout_exercises we
         JOIN fitness_exercises e ON e.id = we.exercise_id
         WHERE we.session_id IN (${placeholders})
         ORDER BY we.position ASC`,
      )
      .bind(...sessionIds)
      .all()
      .then((r) => r.results as Record<string, unknown>[]),
    db
      .prepare(
        `SELECT id, session_id, workout_exercise_id, exercise_id, set_number, reps, weight, rpe
         FROM fitness_workout_sets WHERE session_id IN (${placeholders})
         ORDER BY set_number ASC`,
      )
      .bind(...sessionIds)
      .all()
      .then((r) => r.results as Record<string, unknown>[]),
  ])

  const setsByWorkoutExercise = new Map<string, Record<string, unknown>[]>()
  for (const set of setRows) {
    const key = String(set.workout_exercise_id)
    const list = setsByWorkoutExercise.get(key) ?? []
    list.push(set)
    setsByWorkoutExercise.set(key, list)
  }
  const exercisesBySession = new Map<string, Record<string, unknown>[]>()
  for (const row of exerciseRows) {
    const sets = setsByWorkoutExercise.get(String(row.workout_exercise_id)) ?? []
    const volume = Math.round(
      sets.reduce((sum, s) => sum + (Number(s.reps ?? 0) * Number(s.weight ?? 0)), 0) * 10,
    ) / 10
    const entry = {
      id: row.workout_exercise_id,
      exercise_id: row.exercise_id,
      name: row.name,
      muscle: row.muscle,
      equipment: row.equipment,
      position: row.position,
      volume_kg: volume,
      sets: sets.map((s) => ({
        id: s.id,
        set_number: s.set_number,
        reps: s.reps,
        weight: s.weight,
        rpe: s.rpe,
        est_1rm: est1rm(
          (s.reps === null || s.reps === undefined) ? null : Number(s.reps),
          (s.weight === null || s.weight === undefined) ? null : Number(s.weight),
        ),
      })),
    }
    const list = exercisesBySession.get(String(row.session_id)) ?? []
    list.push(entry)
    exercisesBySession.set(String(row.session_id), list)
  }
  return exercisesBySession
}

function assembleSession(
  session: Record<string, unknown>,
  bySession: Map<string, Record<string, unknown>[]>,
) {
  const exercises = bySession.get(String(session.id)) ?? []
  const totalSets = exercises.reduce((sum, ex) => sum + (ex.sets as unknown[]).length, 0)
  const volume = Math.round(
    exercises.reduce((sum, ex) => sum + Number(ex.volume_kg ?? 0), 0) * 10,
  ) / 10
  return { ...session, exercises, totals: { sets: totalSets, volume_kg: volume } }
}

async function sessionResponse(db: Db, userId: string, session: Record<string, unknown> | null) {
  if (!session) return null
  const bySession = await loadSessionsNested(db, userId, [String(session.id)])
  return assembleSession(session, bySession)
}

// ---------------------------------------------------------------------------
// Exercise library
// ---------------------------------------------------------------------------

app.get('/api/fitness/exercises', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  const query = (c.req.query('q') ?? '').trim().slice(0, 80).replace(/[%_]/g, '')
  const muscle = (c.req.query('muscle') ?? '').trim().slice(0, 40)
  const requested = Number(c.req.query('limit'))
  const limit = Number.isInteger(requested) && requested > 0 ? Math.min(requested, 100) : 50

  try {
    const conditions = ['(e.user_id IS NULL OR e.user_id = ?)']
    // Bind order follows the SQL text: the two stats subqueries in the
    // SELECT list come before the WHERE clause placeholders.
    const params: unknown[] = [session.userId, session.userId, session.userId]
    if (query) {
      conditions.push('(e.name LIKE ? OR COALESCE(e.muscle, \'\') LIKE ? OR COALESCE(e.equipment, \'\') LIKE ?)')
      params.push(`%${query}%`, `%${query}%`, `%${query}%`)
    }
    if (muscle) {
      conditions.push('lower(COALESCE(e.muscle, \'\')) = lower(?)')
      params.push(muscle)
    }
    params.push(limit)
    const rows = await c.env.DB.prepare(
      `SELECT e.id, e.user_id, e.name, e.muscle, e.equipment, e.created_at, e.updated_at,
              (e.user_id IS NOT NULL) AS is_custom,
              (SELECT MAX(s.recorded_at) FROM fitness_workout_sets st
                 JOIN fitness_workout_sessions s ON s.id = st.session_id
                WHERE st.exercise_id = e.id AND s.user_id = ?) AS last_used_at,
              (SELECT COUNT(DISTINCT st.session_id) FROM fitness_workout_sets st
                 JOIN fitness_workout_sessions s ON s.id = st.session_id
                WHERE st.exercise_id = e.id AND s.user_id = ?) AS session_count
       FROM fitness_exercises e
       WHERE ${conditions.join(' AND ')}
       ORDER BY last_used_at DESC NULLS LAST, e.name ASC
       LIMIT ?`,
    )
      .bind(...params)
      .all()
    return c.json({ exercises: rows.results })
  } catch (err) {
    return dbError(c, err)
  }
})

app.post('/api/fitness/exercises', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  const body = await c.req.json<Record<string, unknown>>().catch(() => null)
  if (!body) return c.json({ error: 'invalid_body', message: 'Send a JSON body.' }, 400)
  const name = optionalText(body.name, 80)
  if (!name) return c.json({ error: 'invalid_name', message: 'name must be 1-80 characters.' }, 400)
  const muscle = optionalText(body.muscle, 40)
  const equipment = optionalText(body.equipment, 40)
  if (muscle === undefined || equipment === undefined) {
    return c.json({ error: 'invalid_field', message: 'muscle and equipment must be 40 characters or fewer.' }, 400)
  }

  try {
    const exercise = await resolveExercise(c.env.DB, session.userId, { name, muscle, equipment }, Date.now())
    if (!exercise) return c.json({ error: 'invalid_exercise', message: 'Could not save that exercise.' }, 400)
    return c.json({ exercise: { ...exercise, is_custom: (exercise.user_id !== null && exercise.user_id !== undefined) } }, 201)
  } catch (err) {
    return dbError(c, err)
  }
})

// Per-exercise PRs + history. Registered before /api/fitness/workouts/:id so
// "stats" is never captured as an id (different prefix, but keep ordering
// obvious for future routes).
app.get('/api/fitness/exercises/:id/stats', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  try {
    const exercise = await findExerciseById(c.env.DB, c.req.param('id'), session.userId)
    if (!exercise) return c.json({ error: 'not_found', message: 'That exercise does not exist.' }, 404)

    const prs = await c.env.DB.prepare(
      `SELECT COUNT(st.id) AS total_sets,
              COUNT(DISTINCT st.session_id) AS total_sessions,
              MAX(st.weight) AS max_weight,
              MAX(s.recorded_at) AS last_date
       FROM fitness_workout_sets st
       JOIN fitness_workout_sessions s ON s.id = st.session_id
       WHERE st.exercise_id = ? AND s.user_id = ?`,
    )
      .bind(exercise.id, session.userId)
      .first<Record<string, unknown>>()

    const recent = await c.env.DB.prepare(
      `SELECT s.id, s.recorded_at, s.title, s.duration_min, s.created_at
       FROM fitness_workout_sets st
       JOIN fitness_workout_sessions s ON s.id = st.session_id
       WHERE st.exercise_id = ? AND s.user_id = ?
       GROUP BY s.id
       ORDER BY s.recorded_at DESC, s.created_at DESC
       LIMIT 20`,
    )
      .bind(exercise.id, session.userId)
      .all<Record<string, unknown>>()

    // All-time PR records, independent of the 20-session history window.
    const records = await c.env.DB.prepare(
      `SELECT MAX(CASE WHEN st.weight > 0 AND st.reps > 0 THEN st.weight * (1 + st.reps / 30.0) END) AS best_est_1rm,
              (SELECT MAX(vol) FROM (
                 SELECT COALESCE(SUM(st2.reps * st2.weight), 0) AS vol
                 FROM fitness_workout_sets st2
                 JOIN fitness_workout_sessions s2 ON s2.id = st2.session_id
                 WHERE st2.exercise_id = ? AND s2.user_id = ?
                 GROUP BY st2.session_id
               )) AS best_session_volume_kg
       FROM fitness_workout_sets st
       JOIN fitness_workout_sessions s ON s.id = st.session_id
       WHERE st.exercise_id = ? AND s.user_id = ?`,
    )
      .bind(exercise.id, session.userId, exercise.id, session.userId)
      .first<Record<string, unknown>>()

    // One query for every history session's sets, grouped in memory.
    const setsBySession = new Map<string, Record<string, unknown>[]>()
    const recentSessionIds = recent.results.map((row) => String(row.id))
    if (recentSessionIds.length > 0) {
      const placeholders = recentSessionIds.map(() => '?').join(', ')
      const setRows = await c.env.DB.prepare(
        `SELECT session_id, set_number, reps, weight, rpe FROM fitness_workout_sets
         WHERE exercise_id = ? AND session_id IN (${placeholders})
         ORDER BY session_id, set_number ASC`,
      )
        .bind(exercise.id, ...recentSessionIds)
        .all<Record<string, unknown>>()
      for (const setRow of setRows.results) {
        const list = setsBySession.get(String(setRow.session_id)) ?? []
        list.push(setRow)
        setsBySession.set(String(setRow.session_id), list)
      }
    }

    const history = []
    for (const row of recent.results) {
      const sets = (setsBySession.get(String(row.id)) ?? []).map((s) => ({
        set_number: s.set_number,
        reps: s.reps,
        weight: s.weight,
        rpe: s.rpe,
        est_1rm: est1rm(
          (s.reps === null || s.reps === undefined) ? null : Number(s.reps),
          (s.weight === null || s.weight === undefined) ? null : Number(s.weight),
        ),
      }))
      const sessionEst = sets.reduce<number | null>(
        (best, s) => ((s.est_1rm !== null && s.est_1rm !== undefined) && ((best === null || best === undefined) || s.est_1rm > best) ? s.est_1rm : best),
        null,
      )
      const sessionVolume = Math.round(
        sets.reduce((sum, s) => sum + Number(s.reps ?? 0) * Number(s.weight ?? 0), 0) * 10,
      ) / 10
      history.push({
        session_id: row.id,
        date: row.recorded_at,
        title: row.title,
        duration_min: row.duration_min,
        top_weight: sets.reduce<number | null>(
          (top, s) => ((s.weight !== null && s.weight !== undefined) && ((top === null || top === undefined) || Number(s.weight) > top) ? Number(s.weight) : top),
          null,
        ),
        volume_kg: sessionVolume,
        est_1rm: sessionEst,
        sets,
      })
    }

    return c.json({
      exercise: { ...exercise, is_custom: (exercise.user_id !== null && exercise.user_id !== undefined) },
      prs: {
        total_sets: Number(prs?.total_sets ?? 0),
        total_sessions: Number(prs?.total_sessions ?? 0),
        max_weight: prs?.max_weight ?? null,
        best_est_1rm: (records?.best_est_1rm === null || records?.best_est_1rm === undefined) ? null : Math.round(Number(records.best_est_1rm) * 10) / 10,
        best_session_volume_kg: (records?.best_session_volume_kg === null || records?.best_session_volume_kg === undefined) ? null : Math.round(Number(records.best_session_volume_kg) * 10) / 10,
        last_date: prs?.last_date ?? null,
      },
      history,
    })
  } catch (err) {
    return dbError(c, err)
  }
})

// ---------------------------------------------------------------------------
// Routines (templates)
// ---------------------------------------------------------------------------

app.get('/api/fitness/routines', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  try {
    const routines = await c.env.DB.prepare(
      `SELECT id, user_id, name, created_at, updated_at, (user_id IS NOT NULL) AS is_custom
       FROM fitness_routines WHERE (user_id IS NULL OR user_id = ?)
       ORDER BY (user_id IS NOT NULL) ASC, name ASC`,
    )
      .bind(session.userId)
      .all<Record<string, unknown>>()
    const items = await c.env.DB.prepare(
      `SELECT ri.routine_id, ri.position, ri.exercise_id, ri.target_sets, ri.target_reps,
              e.name, e.muscle, e.equipment
       FROM fitness_routine_items ri
       JOIN fitness_exercises e ON e.id = ri.exercise_id
       ORDER BY ri.position ASC`,
    )
      .all<Record<string, unknown>>()

    const itemsByRoutine = new Map<string, Record<string, unknown>[]>()
    for (const item of items.results) {
      const list = itemsByRoutine.get(String(item.routine_id)) ?? []
      list.push(item)
      itemsByRoutine.set(String(item.routine_id), list)
    }
    return c.json({
      routines: routines.results.map((r) => ({ ...r, items: itemsByRoutine.get(String(r.id)) ?? [] })),
    })
  } catch (err) {
    return dbError(c, err)
  }
})

app.post('/api/fitness/routines', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  const body = await c.req.json<Record<string, unknown>>().catch(() => null)
  if (!body) return c.json({ error: 'invalid_body', message: 'Send a JSON body.' }, 400)
  const name = optionalText(body.name, 80)
  if (!name) return c.json({ error: 'invalid_name', message: 'name must be 1-80 characters.' }, 400)
  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > MAX_EXERCISES_PER_WORKOUT) {
    return c.json({ error: 'invalid_items', message: 'Add at least one exercise to the routine.' }, 400)
  }

  try {
    const now = Date.now()
    const resolved: { exercise: ExerciseRow; targetSets: number | null; targetReps: number | null }[] = []
    for (const item of body.items) {
      if (!item || typeof item !== 'object') {
        return c.json({ error: 'invalid_items', message: 'Each routine item needs an exercise.' }, 400)
      }
      const row = item as Record<string, unknown>
      const exercise = await resolveExercise(c.env.DB, session.userId, row, now)
      if (!exercise) return c.json({ error: 'exercise_not_found', message: 'One of those exercises does not exist.' }, 404)
      const targetSets = optionalInt(row.target_sets, 100)
      const targetReps = optionalInt(row.target_reps, MAX_REPS)
      if (targetSets === undefined || targetReps === undefined) {
        return c.json({ error: 'invalid_targets', message: 'Target sets/reps are out of range.' }, 400)
      }
      resolved.push({ exercise, targetSets, targetReps })
    }

    const id = newId()
    const statements = [
      c.env.DB.prepare('INSERT INTO fitness_routines (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .bind(id, session.userId, name, now, now),
      ...resolved.map((item, position) =>
        c.env.DB.prepare(
          'INSERT INTO fitness_routine_items (routine_id, position, exercise_id, target_sets, target_reps) VALUES (?, ?, ?, ?, ?)',
        ).bind(id, position, item.exercise.id, item.targetSets, item.targetReps),
      ),
    ]
    await c.env.DB.batch(statements)

    return c.json(
      {
        routine: {
          id,
          user_id: session.userId,
          name,
          is_custom: true,
          items: resolved.map((item, position) => ({
            routine_id: id,
            position,
            exercise_id: item.exercise.id,
            name: item.exercise.name,
            muscle: item.exercise.muscle,
            equipment: item.exercise.equipment,
            target_sets: item.targetSets,
            target_reps: item.targetReps,
          })),
        },
      },
      201,
    )
  } catch (err) {
    return dbError(c, err)
  }
})

app.delete('/api/fitness/routines/:id', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  try {
    const routine = await c.env.DB.prepare('SELECT id, user_id FROM fitness_routines WHERE id = ?')
      .bind(c.req.param('id'))
      .first<{ id: string; user_id: string | null }>()
    if (!routine) return c.json({ error: 'not_found', message: 'That routine does not exist.' }, 404)
    if (routine.user_id !== session.userId) {
      return c.json({ error: 'forbidden', message: 'Starter routines cannot be deleted.' }, 403)
    }
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM fitness_routine_items WHERE routine_id = ?').bind(routine.id),
      c.env.DB.prepare('DELETE FROM fitness_routines WHERE id = ? AND user_id = ?').bind(routine.id, session.userId),
    ])
    return c.json({ ok: true, deleted: true })
  } catch (err) {
    return dbError(c, err)
  }
})

// ---------------------------------------------------------------------------
// Workout sessions
// ---------------------------------------------------------------------------

app.get('/api/fitness/workouts/stats', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  try {
    const timezone = await resolveTimezone(c.env, session.userId, c.req.query('tz') ?? null)
    const today = localDate(timezone)
    const requestedDays = Number(c.req.query('days'))
    const days = Number.isInteger(requestedDays) && requestedDays > 0
      ? Math.min(requestedDays, 365)
      : 28
    const since = addDays(today, -(days - 1))

    const totals = await c.env.DB.prepare(
      `SELECT COUNT(DISTINCT s.id) AS sessions,
              COUNT(st.id) AS sets,
              COALESCE(SUM(st.reps * st.weight), 0) AS volume_kg
       FROM fitness_workout_sessions s
       LEFT JOIN fitness_workout_sets st ON st.session_id = s.id
       WHERE s.user_id = ? AND s.recorded_at >= ? AND s.recorded_at <= ?`,
    )
      .bind(session.userId, since, today)
      .first<Record<string, unknown>>()

    const exercises = await c.env.DB.prepare(
      `SELECT e.id AS exercise_id, e.name, e.muscle, e.equipment,
              COUNT(DISTINCT st.session_id) AS sessions,
              COUNT(st.id) AS sets,
              COALESCE(SUM(st.reps * st.weight), 0) AS volume_kg,
              MAX(st.weight) AS max_weight,
              MAX(CASE WHEN st.weight > 0 AND st.reps > 0 THEN st.weight * (1 + st.reps / 30.0) END) AS best_est_1rm,
              MAX(s.recorded_at) AS last_date
       FROM fitness_workout_sets st
       JOIN fitness_exercises e ON e.id = st.exercise_id
       JOIN fitness_workout_sessions s ON s.id = st.session_id
       WHERE s.user_id = ? AND s.recorded_at >= ? AND s.recorded_at <= ?
       GROUP BY e.id
       ORDER BY last_date DESC, volume_kg DESC
       LIMIT 50`,
    )
      .bind(session.userId, since, today)
      .all<Record<string, unknown>>()

    return c.json({
      days,
      since,
      totals: {
        sessions: Number(totals?.sessions ?? 0),
        sets: Number(totals?.sets ?? 0),
        volume_kg: Math.round(Number(totals?.volume_kg ?? 0) * 10) / 10,
      },
      exercises: exercises.results.map((row) => ({
        ...row,
        volume_kg: Math.round(Number(row.volume_kg ?? 0) * 10) / 10,
        best_est_1rm: (row.best_est_1rm === null || row.best_est_1rm === undefined) ? null : Math.round(Number(row.best_est_1rm) * 10) / 10,
      })),
    })
  } catch (err) {
    return dbError(c, err)
  }
})

app.get('/api/fitness/workouts', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  try {
    const date = c.req.query('date')
    const start = c.req.query('start')
    const end = c.req.query('end')
    let rows: Record<string, unknown>[]

    if (date && isDateString(date)) {
      rows = (await c.env.DB.prepare(
        `SELECT * FROM fitness_workout_sessions WHERE user_id = ? AND recorded_at = ?
         ORDER BY created_at ASC`,
      ).bind(session.userId, date).all<Record<string, unknown>>()).results
    } else if (start && end && isDateString(start) && isDateString(end) && start <= end) {
      rows = (await c.env.DB.prepare(
        `SELECT * FROM fitness_workout_sessions WHERE user_id = ? AND recorded_at >= ? AND recorded_at <= ?
         ORDER BY recorded_at DESC, created_at DESC LIMIT 50`,
      ).bind(session.userId, start, end).all<Record<string, unknown>>()).results
    } else {
      rows = (await c.env.DB.prepare(
        `SELECT * FROM fitness_workout_sessions WHERE user_id = ?
         ORDER BY recorded_at DESC, created_at DESC LIMIT 20`,
      ).bind(session.userId).all<Record<string, unknown>>()).results
    }

    const bySession = await loadSessionsNested(
      c.env.DB,
      session.userId,
      rows.map((row) => String(row.id)),
    )
    const sessions = rows.map((row) => assembleSession(row, bySession))
    return c.json({ sessions, date: date ?? null })
  } catch (err) {
    return dbError(c, err)
  }
})

app.post('/api/fitness/workouts', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  const body = await c.req.json<Record<string, unknown>>().catch(() => null)
  if (!body) return c.json({ error: 'invalid_body', message: 'Send a JSON body.' }, 400)

  try {
    const timezone = await resolveTimezone(
      c.env,
      session.userId,
      typeof body.timezone === 'string' ? body.timezone : null,
    )
    const today = localDate(timezone)
    const recordedAt = correctionDate(body.date, today)
    if (!recordedAt) {
      return c.json(
        {
          error: 'invalid_date',
          message: `date must be today or within the last ${CORRECTION_WINDOW_DAYS} days (YYYY-MM-DD).`,
        },
        400,
      )
    }

    const title = optionalText(body.title, 200)
    const note = optionalText(body.note, 2_000)
    if (title === undefined || note === undefined) {
      return c.json({ error: 'invalid_field', message: 'Title or note is too long.' }, 400)
    }
    const duration = optionalInt(body.duration_min, 1_440)
    if (duration === undefined) {
      return c.json({ error: 'invalid_field', message: 'duration_min is out of range.' }, 400)
    }

    // Idempotent replay: a client-generated id already saved returns the
    // existing session instead of logging the workout twice.
    const clientId = typeof body.id === 'string' && body.id.length <= 64 ? body.id : null
    if (clientId) {
      const existing = await c.env.DB.prepare(
        'SELECT * FROM fitness_workout_sessions WHERE id = ? AND user_id = ?',
      ).bind(clientId, session.userId).first<Record<string, unknown>>()
      if (existing) {
        const log = existing.log_id
          ? await c.env.DB.prepare('SELECT * FROM fitness_logs WHERE id = ?').bind(String(existing.log_id)).first()
          : null
        return c.json({ session: await sessionResponse(c.env.DB, session.userId, existing), log, date: recordedAt, duplicate: true })
      }
    }

    let routineId: string | null = null
    if (typeof body.routine_id === 'string' && body.routine_id) {
      const routine = await c.env.DB.prepare(
        'SELECT id FROM fitness_routines WHERE id = ? AND (user_id IS NULL OR user_id = ?)',
      ).bind(body.routine_id, session.userId).first()
      if (!routine) return c.json({ error: 'routine_not_found', message: 'That routine does not exist.' }, 404)
      routineId = body.routine_id
    }

    const now = Date.now()
    const exercises = await parseExercises(c.env.DB, session.userId, body.exercises, now)
    if (!exercises) {
      return c.json(
        {
          error: 'invalid_workout',
          message: `Send 1-${MAX_EXERCISES_PER_WORKOUT} exercises, each with 1-${MAX_SETS_PER_EXERCISE} sets (reps, weight, rpe).`,
        },
        400,
      )
    }

    const totalSets = exercises.reduce((sum, ex) => sum + ex.sets.length, 0)
    const totalReps = exercises.reduce(
      (sum, ex) => sum + ex.sets.reduce((s, set) => s + (set.reps ?? 0), 0),
      0,
    )
    const maxWeight = exercises.reduce<number | null>((max, ex) =>
      ex.sets.reduce<number | null>(
        (m, set) => ((set.weight !== null && set.weight !== undefined) && ((m === null || m === undefined) || set.weight > m) ? set.weight : m),
        max,
      ), null)
    // When the user records no duration (e.g. sets typed in afterwards), use
    // a transparent ~3 min per set estimate so the daily anchor and the
    // leaderboard still credit the session. A running session timer in the
    // UI supplies the real elapsed minutes instead.
    const estimatedDuration = (duration === null || duration === undefined)
    const sessionDuration = duration ?? Math.min(1_440, totalSets * 3)
    const activity = (title || exercises.map((ex) => ex.exercise.name).join(', ')).slice(0, 200)
    const anchorWeight = exercises.length === 1 ? maxWeight : null

    // Daily workout anchor + session detail in ONE atomic batch. The anchor
    // INSERT OR IGNORE creates the row (with this session's totals) only for
    // the first session of the day; the append UPDATE is guarded by
    // `id != generatedLogId` so it fires only when a row already exists
    // (pre-existing quick log, or a concurrent first session won the
    // insert). Afterwards the session's log_id is re-resolved by natural
    // key in case another row won the insert race.
    const generatedLogId = newId()
    const sessionId = clientId ?? newId()
    const exerciseIds = exercises.map(() => newId())
    const statements: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `INSERT OR IGNORE INTO fitness_logs (
           id, user_id, type, recorded_at, activity, duration_min, sets, reps, weight, note,
           created_at, updated_at
         ) VALUES (?, ?, 'workout', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        generatedLogId, session.userId, recordedAt, activity, sessionDuration,
        totalSets, totalReps, anchorWeight, note, now, now,
      ),
      c.env.DB.prepare(
        `UPDATE fitness_logs SET
           duration_min = COALESCE(duration_min, 0) + ?,
           sets = COALESCE(sets, 0) + ?,
           reps = COALESCE(reps, 0) + ?,
           weight = CASE
                      WHEN ? IS NULL THEN weight
                      WHEN weight IS NULL THEN ?
                      WHEN ? > weight THEN ?
                      ELSE weight
                    END,
           updated_at = ?
         WHERE user_id = ? AND recorded_at = ? AND type = 'workout' AND id != ?`,
      ).bind(
        sessionDuration, totalSets, totalReps,
        anchorWeight, anchorWeight, anchorWeight, anchorWeight,
        now, session.userId, recordedAt, generatedLogId,
      ),
      c.env.DB.prepare(
        `INSERT INTO fitness_workout_sessions
           (id, user_id, recorded_at, log_id, routine_id, title, duration_min, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(sessionId, session.userId, recordedAt, generatedLogId, routineId, title, sessionDuration, note, now, now),
    ]

    exercises.forEach((ex, index) => {
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO fitness_workout_exercises (id, session_id, exercise_id, position, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        ).bind(exerciseIds[index], sessionId, ex.exercise.id, index, now),
      )
      ex.sets.forEach((set, setIndex) => {
        statements.push(
          c.env.DB.prepare(
            `INSERT INTO fitness_workout_sets
               (id, session_id, workout_exercise_id, exercise_id, set_number, reps, weight, rpe, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(newId(), sessionId, exerciseIds[index], ex.exercise.id, setIndex + 1, set.reps, set.weight, set.rpe, now),
        )
      })
    })

    await c.env.DB.batch(statements)

    // If a concurrent first session created the anchor, this session was
    // stored pointing at its own (ignored) generated id — re-point it at
    // the winning anchor row.
    let logId = generatedLogId
    const anchor = await c.env.DB.prepare(
      "SELECT id FROM fitness_logs WHERE user_id = ? AND recorded_at = ? AND type = 'workout'",
    ).bind(session.userId, recordedAt).first<{ id: string }>()
    if (anchor && anchor.id !== generatedLogId) {
      logId = anchor.id
      await c.env.DB.prepare(
        'UPDATE fitness_workout_sessions SET log_id = ? WHERE id = ? AND user_id = ?',
      ).bind(logId, sessionId, session.userId).run()
    }

    await updateStreaks(c.env, session.userId, timezone).catch((err) => {
      console.error('[workouts] updateStreaks failed', err)
    })

    const [sessionRow, logRow] = await Promise.all([
      c.env.DB.prepare('SELECT * FROM fitness_workout_sessions WHERE id = ?').bind(sessionId).first<Record<string, unknown>>(),
      c.env.DB.prepare('SELECT * FROM fitness_logs WHERE id = ?').bind(logId).first(),
    ])
    return c.json(
      {
        session: await sessionResponse(c.env.DB, session.userId, sessionRow),
        log: logRow,
        date: recordedAt,
        duration_estimated: estimatedDuration,
      },
      201,
    )
  } catch (err) {
    return dbError(c, err)
  }
})

app.get('/api/fitness/workouts/:id', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  try {
    const row = await c.env.DB.prepare(
      'SELECT * FROM fitness_workout_sessions WHERE id = ? AND user_id = ?',
    ).bind(c.req.param('id'), session.userId).first<Record<string, unknown>>()
    if (!row) return c.json({ error: 'not_found', message: 'That workout does not exist.' }, 404)
    return c.json({ session: await sessionResponse(c.env.DB, session.userId, row) })
  } catch (err) {
    return dbError(c, err)
  }
})

app.delete('/api/fitness/workouts/:id', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  try {
    const row = await c.env.DB.prepare(
      'SELECT * FROM fitness_workout_sessions WHERE id = ? AND user_id = ?',
    ).bind(c.req.param('id'), session.userId).first<Record<string, unknown>>()
    if (!row) return c.json({ error: 'not_found', message: 'That workout does not exist.' }, 404)

    const totals = await c.env.DB.prepare(
      'SELECT COUNT(*) AS sets, COALESCE(SUM(reps), 0) AS reps FROM fitness_workout_sets WHERE session_id = ?',
    ).bind(row.id).first<{ sets: number; reps: number }>()

    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM fitness_workout_sets WHERE session_id = ?').bind(row.id),
      c.env.DB.prepare('DELETE FROM fitness_workout_exercises WHERE session_id = ?').bind(row.id),
      c.env.DB.prepare('DELETE FROM fitness_workout_sessions WHERE id = ? AND user_id = ?').bind(row.id, session.userId),
    ])

    // Roll the session back out of the daily anchor. The anchor row itself
    // is left in place (it may pre-date this session as a quick log, and
    // other sessions may have contributed to it); its totals are clamped
    // at zero and it can be removed from the Log page if now empty.
    if (row.log_id) {
      await c.env.DB.prepare(
        `UPDATE fitness_logs SET
           duration_min = MAX(COALESCE(duration_min, 0) - ?, 0),
           sets = MAX(COALESCE(sets, 0) - ?, 0),
           reps = MAX(COALESCE(reps, 0) - ?, 0),
           updated_at = ?
         WHERE id = ? AND user_id = ?`,
      ).bind(
        Number(row.duration_min ?? 0),
        Number(totals?.sets ?? 0),
        Number(totals?.reps ?? 0),
        Date.now(), String(row.log_id), session.userId,
      ).run().catch((err) => {
        console.error('[workouts] anchor rollback failed', err)
      })
    }
    return c.json({ ok: true, deleted: true })
  } catch (err) {
    return dbError(c, err)
  }
})

export default app
