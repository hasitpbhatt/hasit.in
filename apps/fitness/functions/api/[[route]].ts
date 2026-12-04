import { handle } from 'hono/cloudflare-pages'
import { createFitnessApp } from '../app'

/**
 * fitness.hasit.in API — Cloudflare Pages Functions (Workers runtime).
 *
 * Bindings (see wrangler.toml):
 *   DB                — D1 (SQLite): shared hasit-in database (freellm_users identity + fitness_* tables)
 *   fitness_sessions  — KV: session tokens, OAuth state, rate limits
 *   ENVIRONMENT       — 'development' | 'production'
 *   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET — OAuth
 *   ADMIN_EMAIL       — address that auto-gets the admin role at registration
 *
 * Route assembly lives in `functions/app.ts` so the verify harness exercises
 * exactly this composition.
 */
const app = createFitnessApp()

export const onRequest = handle(app)
