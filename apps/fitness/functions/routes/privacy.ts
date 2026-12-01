import { Hono } from 'hono'
import { clearedSessionCookie, destroySession, getSession } from '../lib/session'
import type { Bindings } from '../lib/types'

const app = new Hono<{ Bindings: Bindings }>()
const DELETE_CONFIRMATION = 'DELETE MY FITNESS DATA'

app.get('/api/fitness/data/export', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)

  const userId = session.userId
  const [logs, goals, streak, checkins, badges, profile, bodyProfile, measurements, habits, foods,
    scanUsage, scanLedger, coachUsage, preferences, preferenceUpdates, entitlement, events,
    notifications, notificationViews, leaderboardPreference] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM fitness_logs WHERE user_id = ? ORDER BY recorded_at, created_at').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM fitness_goals WHERE user_id = ? ORDER BY created_at').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM daily_streaks WHERE user_id = ?').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM daily_checkins WHERE user_id = ? ORDER BY date').bind(userId).all(),
    c.env.DB.prepare('SELECT * FROM user_badges WHERE user_id = ? ORDER BY awarded_at').bind(userId).all(),
    c.env.DB.prepare(
      `SELECT user_id, timezone, timezone_source, onboarding_complete, calorie_target,
              protein_target_g, carbs_target_g, fat_target_g, fiber_target_g,
              water_target_ml, exercise_target_min, goal_type, sex, birth_year,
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
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM fitness_notification_views WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_notifications WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_foods WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_events WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_preference_updates WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_preferences WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_habits WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_measurements WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_scan_ledger WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_scan_usage WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_coach_usage WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_entitlements WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_body_profile WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_leaderboard_preferences WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_profiles WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_goals WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM daily_streaks WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM daily_checkins WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM user_badges WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM fitness_logs WHERE user_id = ?').bind(userId),
  ])

  await destroySession(c.env.fitness_sessions, cookie)
  c.header('Set-Cookie', clearedSessionCookie())
  return c.json({ deleted: true, scope: 'fitness_application_data' })
})

export default app
