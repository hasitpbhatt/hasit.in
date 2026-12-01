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
import { securityHeaders } from './lib/security'
import type { Bindings, Variables } from './lib/types'

/**
 * Single source of truth for the API surface. Both the Pages entrypoint
 * (`functions/api/[[route]].ts`) and the verify harness use this, so a router
 * can never be mounted in tests but missing in production again.
 */
export function createFitnessApp() {
  const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()

  app.use('*', securityHeaders)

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

  return app
}
