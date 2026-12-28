import { Hono } from 'hono'
import adminMembersRoutes from './routes/adminMembers'
import analyticsRoutes from './routes/analytics'
import authRoutes from './routes/auth'
import coachRoutes from './routes/coach'
import entitlementRoutes from './routes/entitlements'
import fitnessRoutes from './routes/fitness'
import foodRoutes from './routes/foods'
import freellmKeyRoutes from './routes/freellmKey'
import habitRoutes from './routes/habits'
import mealPlanRoutes from './routes/mealPlan'
import measurementRoutes from './routes/measurements'
import notificationRoutes from './routes/notifications'
import preferenceRoutes from './routes/preferences'
import privacyRoutes from './routes/privacy'
import profileRoutes from './routes/profile'
import rewardsRoutes from './routes/rewards'
import scanRoutes from './routes/scan'
import workoutRoutes from './routes/workouts'
import { securityHeaders } from './lib/security'
import { beginSessionRequest, endSessionRequest, getSession } from './lib/session'
import type { Bindings, Variables } from './lib/types'

/**
 * Single source of truth for the API surface. Both the Pages entrypoint
 * (`functions/api/[[route]].ts`) and the verify harness use this, so a router
 * can never be mounted in tests but missing in production again.
 */
export function createFitnessApp() {
  const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()

  app.use('*', securityHeaders)

  app.use('/api/*', async (c, next) => {
    // Login callbacks must be able to replace an old cookie, and logout must
    // remain usable for clearing it. Data deletion owns the request-drain fence.
    if (
      c.req.path === '/api/auth/google'
      || c.req.path === '/api/auth/google/callback'
      || c.req.path === '/api/auth/logout'
      // This route owns the deletion fence and cannot count itself as an
      // active request while waiting for already-admitted requests to drain.
      || c.req.path === '/api/fitness/data/delete'
      // This route has its own generation-checked SQL writes and must be able
      // to finish with 503 while deletion is draining ordinary API traffic.
      || (c.req.path === '/api/fitness/freellm-key' && c.req.method === 'PUT')
    ) {
      return next()
    }

    const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
    if (!session) return next()
    const requestLeaseId = await beginSessionRequest(c.env.DB, session.userId, session.revocationGeneration)
    if (!requestLeaseId) {
      return c.json({ error: 'unauthorized' }, 401)
    }
    try {
      return await next()
    } finally {
      try {
        await endSessionRequest(c.env.DB, requestLeaseId)
      } catch {
        // The lease has a bounded expiry for isolate termination and D1
        // outages. Cleanup must not replace an already-completed mutation or
        // billable response with an error that invites an unsafe retry.
        console.error('Fitness request lease cleanup failed; lease will expire')
      }
    }
  })

  app.onError((err, c) => {
    console.error(`[api] ${c.req.method} ${c.req.path} failed:`, err)
    return c.json({ error: 'internal_error', message: 'Something broke on our side.' }, 500)
  })

  app.notFound((c) => c.json({ error: 'not_found', message: `No route for ${c.req.path}` }, 404))

  app.get('/api/health', async (c) => {
    let db: 'ok' | 'error' = 'error'
    try {
      await c.env.DB.prepare('SELECT 1 AS ping').first()
      db = 'ok'
    } catch {
      db = 'error'
    }
    return c.json({ ok: db === 'ok', env: c.env.ENVIRONMENT, db })
  })

  app.route('/', adminMembersRoutes)
  app.route('/', analyticsRoutes)
  app.route('/', authRoutes)
  app.route('/', coachRoutes)
  app.route('/', entitlementRoutes)
  app.route('/', fitnessRoutes)
  app.route('/', foodRoutes)
  app.route('/', freellmKeyRoutes)
  app.route('/', habitRoutes)
  app.route('/', mealPlanRoutes)
  app.route('/', measurementRoutes)
  app.route('/', notificationRoutes)
  app.route('/', preferenceRoutes)
  app.route('/', privacyRoutes)
  app.route('/', profileRoutes)
  app.route('/', rewardsRoutes)
  app.route('/', scanRoutes)
  app.route('/', workoutRoutes)

  return app
}
