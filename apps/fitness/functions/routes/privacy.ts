import { Hono } from 'hono'
import {
  abortSessionDeletion,
  beginSessionDeletion,
  clearedSessionCookie,
  destroySession,
  getSession,
  ownsSessionDeletion,
  waitForSessionRequests,
} from '../lib/session'
import type { Bindings } from '../lib/types'

const app = new Hono<{ Bindings: Bindings }>()
const DELETE_CONFIRMATION = 'DELETE MY FITNESS DATA'

const WORKOUT_TABLES = [
  'fitness_workout_sets', 'fitness_workout_exercises', 'fitness_workout_sessions',
  'fitness_routine_items', 'fitness_routines', 'fitness_exercises',
] as const

/**
 * Deletion statements for the exercise tables (children first), each fenced
 * to the owned deletion attempt. Tables absent before migration 023 are
 * skipped so account deletion still works on pre-exercise databases.
 */
async function workoutDeletionStatements(
  db: D1Database,
  userId: string,
  deletionId: string,
) {
  const rows = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${WORKOUT_TABLES.map(() => '?').join(', ')})`)
    .bind(...WORKOUT_TABLES)
    .all<{ name: string }>()
  const present = new Set(rows.results.map((r) => r.name))
  const fence = `EXISTS (
    SELECT 1 FROM fitness_session_fences
    WHERE user_id = ? AND deleting = 1 AND deletion_id = ?
  )`
  const statements: D1PreparedStatement[] = []
  const bySession = (table: string) =>
    db.prepare(
      `DELETE FROM ${table} WHERE session_id IN (
         SELECT id FROM fitness_workout_sessions WHERE user_id = ?
       ) AND ${fence}`,
    ).bind(userId, userId, deletionId)

  if (present.has('fitness_workout_sets') && present.has('fitness_workout_sessions')) {
    statements.push(bySession('fitness_workout_sets'))
  }
  if (present.has('fitness_workout_exercises') && present.has('fitness_workout_sessions')) {
    statements.push(bySession('fitness_workout_exercises'))
  }
  if (present.has('fitness_routine_items') && present.has('fitness_routines')) {
    statements.push(
      db.prepare(
        `DELETE FROM fitness_routine_items WHERE routine_id IN (
           SELECT id FROM fitness_routines WHERE user_id = ?
         ) AND ${fence}`,
      ).bind(userId, userId, deletionId),
    )
  }
  for (const table of ['fitness_workout_sessions', 'fitness_routines', 'fitness_exercises'] as const) {
    if (present.has(table)) statements.push(deleteUserRowsForOwnedDeletion(db, table, userId, deletionId))
  }
  return statements
}

/** Export query for the exercise tables; empty when migration 023 hasn't run yet. */
async function optionalExportRows<T>(db: D1Database, sql: string, userId: string): Promise<T[]> {
  try {
    const result = await db.prepare(sql).bind(userId).all<T>()
    return result.results
  } catch (err) {
    if (/no such table/i.test(String(err))) return []
    throw err
  }
}

function deleteUserRowsForOwnedDeletion(
  db: D1Database,
  table: string,
  userId: string,
  deletionId: string,
) {
  // `table` is selected only from the fixed list below. Keeping the ownership
  // predicate on every statement makes the D1 batch safe if this attempt was
  // superseded after its preflight check.
  return db.prepare(
    `DELETE FROM ${table}
     WHERE user_id = ?
       AND EXISTS (
         SELECT 1 FROM fitness_session_fences
         WHERE user_id = ? AND deleting = 1 AND deletion_id = ?
       )`,
  ).bind(userId, userId, deletionId)
}

app.get('/api/fitness/data/export', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  const userId = session.userId
  const [logs, goals, streak, checkins, badges, profile, bodyProfile, measurements, habits, foods,
    scanUsage, scanLedger, coachUsage, preferences, preferenceUpdates, entitlement, events,
    notifications, notificationViews, leaderboardPreference, rewardBalances, rewardLedger] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM fitness_logs WHERE user_id = ? ORDER BY recorded_at, created_at').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_user_goals WHERE user_id = ? ORDER BY created_at').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM daily_streaks WHERE user_id = ?').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM daily_checkins WHERE user_id = ? ORDER BY date').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM user_badges WHERE user_id = ? ORDER BY awarded_at').bind(userId).all(),
    c.env.DB.prepare(
       `SELECT user_id, timezone, timezone_source, onboarding_complete, calorie_target,
               protein_target_g, carbs_target_g, fat_target_g, fiber_target_g,
               water_target_ml, exercise_target_min, staple_roti_count, staple_rice_cups,
               staple_other_g, staple_other_label, goal_type, sex, birth_year,
               height_cm, weight_kg, activity_level, created_at, updated_at
       FROM fitness_profiles WHERE user_id = ?`,
    ).bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_body_profile WHERE user_id = ?').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_measurements WHERE user_id = ? ORDER BY recorded_at').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_habits WHERE user_id = ? ORDER BY recorded_at, habit').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_foods WHERE user_id = ? ORDER BY name').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_scan_usage WHERE user_id = ? ORDER BY date').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_scan_ledger WHERE user_id = ? ORDER BY created_at').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_coach_usage WHERE user_id = ? ORDER BY date').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_preferences WHERE user_id = ?').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_preference_updates WHERE user_id = ? ORDER BY created_at').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_entitlements WHERE user_id = ?').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_events WHERE user_id = ? ORDER BY created_at').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_notifications WHERE user_id = ? ORDER BY created_at').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_notification_views WHERE user_id = ? ORDER BY notification_id').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_leaderboard_preferences WHERE user_id = ?').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_reward_balances WHERE user_id = ?').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_reward_ledger WHERE user_id = ? ORDER BY created_at').bind(userId).all(),
  ])

  const [workoutExercises, workoutSessions, workoutSets, routines, routineItems] = await Promise.all([
    optionalExportRows(c.env.DB, 'SELECT * FROM fitness_exercises WHERE user_id = ? ORDER BY name', userId),
    optionalExportRows(c.env.DB, 'SELECT * FROM fitness_workout_sessions WHERE user_id = ? ORDER BY recorded_at, created_at', userId),
    optionalExportRows(
      c.env.DB,
      `SELECT st.* FROM fitness_workout_sets st
       JOIN fitness_workout_sessions s ON s.id = st.session_id
       WHERE s.user_id = ? ORDER BY st.created_at`,
      userId,
    ),
    optionalExportRows(c.env.DB, 'SELECT * FROM fitness_routines WHERE user_id = ? ORDER BY name', userId),
    optionalExportRows(
      c.env.DB,
      `SELECT ri.* FROM fitness_routine_items ri
       JOIN fitness_routines r ON r.id = ri.routine_id
       WHERE r.user_id = ? ORDER BY ri.routine_id, ri.position`,
      userId,
    ),
  ])

  return c.json(
    {
      exportedAt: new Date().toISOString(),
      scope: 'fitness_application_data',
      data: {
        logs: logs.results,
        goals: goals.results,
        streaks: streak.results,
        checkins: checkins.results,
        badges: badges.results,
        profile: profile.results,
        bodyProfile: bodyProfile.results,
        measurements: measurements.results,
        habits: habits.results,
        savedFoods: foods.results,
        scanUsage: scanUsage.results,
        scanLedger: scanLedger.results,
        coachUsage: coachUsage.results,
        preferences: preferences.results,
        preferenceUpdates: preferenceUpdates.results,
        entitlement: entitlement.results,
        events: events.results,
        notifications: notifications.results,
        notificationViews: notificationViews.results,
        leaderboardPreference: leaderboardPreference.results,
        rewardBalances: rewardBalances.results,
        rewardLedger: rewardLedger.results,
        customExercises: workoutExercises,
        workoutSessions,
        workoutSets,
        routines,
        routineItems,
      },
    },
    200,
    {
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'attachment; filename="fitness-data-export.json"',
    },
  )
})

app.post('/api/fitness/data/delete', async (c) => {
  const cookie = c.req.header('cookie') ?? null
  const session = await getSession(c.env.fitness_sessions, cookie)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  const body = await c.req.json<{ confirmation?: unknown }>().catch(() => null)
  if (body?.confirmation !== DELETE_CONFIRMATION) {
    return c.json(
      { error: 'confirmation_required', message: `Type ${DELETE_CONFIRMATION} to continue.` },
      400,
    )
  }

  const userId = session.userId
  const deletionId = await beginSessionDeletion(c.env.DB, userId, session.revocationGeneration)
  if (!deletionId) {
    return c.json({ error: 'unauthorized' }, 401)
  }

  const revocationGeneration = crypto.randomUUID()
  const revokedAt = Date.now()
  try {
    if (!await waitForSessionRequests(c.env.DB, userId, deletionId)) {
      await abortSessionDeletion(c.env.DB, userId, deletionId)
      return c.json({ error: 'deletion_busy', message: 'Please try again in a moment.' }, 503)
    }
    if (!await ownsSessionDeletion(c.env.DB, userId, deletionId)) {
      return c.json({ error: 'deletion_superseded', message: 'Please retry the deletion.' }, 503)
    }

    const deletionBatch = await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO fitness_session_revocations (user_id, generation, revoked_at)
         SELECT ?, ?, ? WHERE EXISTS (
           SELECT 1 FROM fitness_session_fences
           WHERE user_id = ? AND deleting = 1 AND deletion_id = ?
         )
         ON CONFLICT(user_id) DO UPDATE SET generation = excluded.generation, revoked_at = excluded.revoked_at`,
      ).bind(userId, revocationGeneration, revokedAt, userId, deletionId),
      c.env.DB.prepare(
        `DELETE FROM freellm_api_tokens WHERE user_id = ? AND label = 'fitness'
         AND EXISTS (SELECT 1 FROM fitness_session_fences WHERE user_id = ? AND deleting = 1 AND deletion_id = ?)`,
      ).bind(userId, userId, deletionId),
      // Workout detail first: sets/exercises reference sessions, and routine
      // items reference routines. Guarded by table existence below so a
      // pre-migration-023 database still deletes cleanly.
      ...(await workoutDeletionStatements(c.env.DB, userId, deletionId)),
      ...[
        'fitness_notification_views', 'fitness_notifications', 'fitness_reward_ledger',
        'fitness_reward_balances', 'fitness_foods', 'fitness_events',
        'fitness_preference_updates', 'fitness_preferences', 'fitness_habits',
        'fitness_measurements', 'fitness_scan_ledger', 'fitness_scan_usage',
        'fitness_coach_usage', 'fitness_entitlements', 'fitness_body_profile',
        'fitness_leaderboard_preferences', 'fitness_profiles', 'fitness_user_goals',
        'daily_streaks', 'daily_checkins', 'user_badges', 'fitness_logs',
      ].map((table) => deleteUserRowsForOwnedDeletion(c.env.DB, table, userId, deletionId)),
      c.env.DB.prepare(
        `UPDATE fitness_session_fences
         SET generation = ?, deleting = 0, deleting_at = NULL,
             deletion_id = NULL, deletion_expires_at = NULL
         WHERE user_id = ? AND deleting = 1 AND deletion_id = ?`,
      ).bind(revocationGeneration, userId, deletionId),
    ])

    const firstResult = deletionBatch[0] as { meta?: { changes?: number }; changes?: number } | undefined
    if ((firstResult?.meta?.changes ?? firstResult?.changes ?? 0) === 0) {
      return c.json({ error: 'deletion_superseded', message: 'Please retry the deletion.' }, 503)
    }

    try {
      await destroySession(c.env.fitness_sessions, cookie)
    } catch {
      // The D1 transaction committed the deletion and revoked this session
      // generation. KV cleanup is best-effort; clearing the browser cookie and
      // retaining the revocation marker keep the request safe if KV is down.
      console.error('Fitness session KV cleanup failed after committed data deletion')
    }
    c.header('Set-Cookie', clearedSessionCookie())
    return c.json({ deleted: true, scope: 'fitness_application_data' })
  } catch (error) {
    await abortSessionDeletion(c.env.DB, userId, deletionId).catch(() => undefined)
    throw error
  }
})

export default app
