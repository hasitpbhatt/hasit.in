// Hono middleware: session resolution + role guards.

import { createMiddleware } from 'hono/factory'
import type { Bindings, UserRow, Variables } from './types'
import { getSession } from './session'
import { sha256Hex } from './crypto'
import { verifyJWT, type HasitJWTPayload } from '../../../../src/lib/auth/jwt'
import { resolveFreellmUser } from './central-identity'
import { isGatewayApp } from './gateway-auth'

type Env = { Bindings: Bindings; Variables: Variables }

async function loadUser(db: D1Database, userId: string): Promise<UserRow | null> {
  return db.prepare('SELECT * FROM freellm_users WHERE id = ?').bind(userId).first<UserRow>()
}

/**
 * Resolves a `fl_…` API token (Bearer header or suffix) to its user, refreshing
 * last_used_at. Returns null when the token is unknown or malformed.
 */
async function loadUserByApiToken(db: D1Database, token: string): Promise<(UserRow & { token_id: string }) | null> {
  const row = await db
    .prepare(
      `SELECT u.*, t.id AS token_id FROM freellm_api_tokens t JOIN freellm_users u ON u.id = t.user_id WHERE t.token_hash = ?`,
    )
    .bind(await sha256Hex(token))
    .first<UserRow & { token_id: string }>()
  if (!row) return null
  // Best-effort freshness marker; a stale write must not block the request.
  await db.prepare('UPDATE freellm_api_tokens SET last_used_at = ? WHERE id = ?').bind(Date.now(), row.token_id).run().catch(() => {})
  return row
}

/** 401s unless a valid session exists. */
export const requireAuth = createMiddleware<Env>(async (c, next) => {
  const cookieHeader = c.req.header('cookie')
  const session = await getSession(c.env.freellm_sessions, cookieHeader)
  const user = session ? await loadUser(c.env.DB, session.userId) : null
  if (!user) {
    if (session) {
      const { sessionTokenFromCookies } = await import('./session')
      const token = sessionTokenFromCookies(cookieHeader)
      if (token) {
        const { sha256Hex: hash } = await import('./crypto')
        await c.env.freellm_sessions.delete(`sess:${await hash(token)}`).catch(() => {})
      }
    }
    return c.json({ error: 'unauthorized', message: 'Sign in to continue.' }, 401)
  }
  c.set('user', user)
  c.set('tokenId', null)
  await next()
})

/** 403s unless the session user has the admin role (re-fetched, never stale). */
export const requireAdmin = createMiddleware<Env>(async (c, next) => {
  const cached = c.get('user')
  if (!cached) return c.json({ error: 'unauthorized', message: 'Sign in to continue.' }, 401)
  const fresh = await loadUser(c.env.DB, cached.id)
  if (!fresh) return c.json({ error: 'unauthorized', message: 'Sign in to continue.' }, 401)
  if (fresh.role !== 'admin') {
    return c.json({ error: 'forbidden', message: 'Admin access required.' }, 403)
  }
  c.set('user', fresh)
  await next()
})

function centralizedAuthForApps(allowedApps: (payload: HasitJWTPayload) => boolean) {
  return createMiddleware<Env>(async (c, next) => {
    const authHeader = c.req.header('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return c.json({ error: 'unauthorized', message: 'Sign in to continue.' }, 401)
    }

    try {
      const payload = await verifyJWT(authHeader.slice(7), c.env as any)
      if (!payload || !allowedApps(payload) || !payload.sub || !payload.email) {
        return c.json({ error: 'unauthorized', message: 'Sign in to continue.' }, 401)
      }

      const user = await resolveFreellmUser(c.env.DB, payload as HasitJWTPayload, c.env.ADMIN_EMAIL)
      c.set('user', user)
      c.set('tokenId', null)
      await next()
    } catch (error) {
      console.error('[freellm] central auth failed:', error)
      return c.json({ error: 'unauthorized', message: 'Sign in to continue.' }, 401)
    }
  })
}

/** Central Hasit AI app routes accept only Hasit AI scoped JWTs. */
export const centralAuthMiddleware = centralizedAuthForApps((payload) => payload.app === 'freellm')

const INVALID_TOKEN = {
  error: 'unauthorized',
  message: 'That API token is not valid. Create one on /developers.',
} as const
const SIGN_IN = { error: 'unauthorized', message: 'Sign in to continue.' } as const

/**
 * Shared AI gateway auth for `/v1/*`.
 *
 * Two credentials are accepted, and both resolve to the same `freellm_users`
 * row, so metering, rate limits and the tier gate cannot tell them apart:
 *   - `Authorization: Bearer fl_…` — an API token billed to its owner.
 *   - `Authorization: Bearer <Hasit JWT>` — a short-lived token scoped to a
 *     gateway app (`freellm`, `study` or `quizify`), minted by auth.hasit.in.
 *
 * `fl_` tokens were dropped here when the gateway moved to central JWTs, which
 * silently broke every BYOK caller (Fitness provisions `fl_` tokens and sends
 * them to this endpoint). The native `/api/*` surface keeps JWT-only auth;
 * only `/v1` takes API tokens.
 */
export const aiGatewayAuthMiddleware = createMiddleware<Env>(async (c, next) => {
  const auth = c.req.header('Authorization') ?? ''
  // Anthropic-shaped clients authenticate with `x-api-key` instead of a
  // bearer token. Both are the same fl_ token / Hasit JWT.
  const bearer = auth.startsWith('Bearer ')
    ? auth.slice(7).trim()
    : (c.req.header('x-api-key') ?? '').trim()
  if (!bearer) return c.json(SIGN_IN, 401)

  if (bearer.startsWith('fl_')) {
    const row = await loadUserByApiToken(c.env.DB, bearer)
    if (!row) return c.json(INVALID_TOKEN, 401)
    const { token_id, ...user } = row
    c.set('user', user)
    c.set('tokenId', token_id)
    return next()
  }

  const payload = await verifyJWT(bearer, c.env as any)
  if (!payload || !isGatewayApp(payload.app) || !payload.sub || !payload.email) {
    return c.json(SIGN_IN, 401)
  }
  try {
    c.set('user', await resolveFreellmUser(c.env.DB, payload, c.env.ADMIN_EMAIL))
    c.set('tokenId', null)
    return next()
  } catch (error) {
    console.error('[freellm] gateway auth failed:', error)
    return c.json(SIGN_IN, 401)
  }
})

// Re-export for convenience
export { centralAuthMiddleware as authMiddleware }
export { getCentralUser as getUser }

/**
 * Get user from centralized auth - returns the freellm UserRow.
 * Must be called after centralAuthMiddleware has run.
 */
export const getCentralUser = (c: { get(key: string): unknown }): UserRow => {
  const user = c.get('user') as UserRow | undefined
  if (!user) throw new Error('User not set - centralAuthMiddleware must run first')
  return user
}

/** API token id for the current request, when authenticated with `fl_…`. */
export const getTokenId = (c: { get(key: string): unknown }): string | null => {
  const tokenId = c.get('tokenId')
  return typeof tokenId === 'string' && tokenId.length > 0 ? tokenId : null
}

/**
 * Centralized auth admin middleware - checks admin role on the user
 * already set by centralAuthMiddleware.
 */
export const requireCentralAuthAdmin = createMiddleware<Env>(async (c, next) => {
  const user = c.get('user') as UserRow | undefined
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in to continue.' }, 401)
  if (user.role !== 'admin') {
    return c.json({ error: 'forbidden', message: 'Admin access required.' }, 403)
  }
  await next()
})

/**
 * Wrapper for canAccessModel that works with centralized auth user.
 * The centralized user has 'tier' from freellm_users via the admin lookup,
 * but for non-admin users we default to 'free' tier.
 */
import { canAccessModel as coreCanAccessModel } from './tiers'

export function canAccessCentralUserModel(
  user: UserRow,
  model: { access_tier?: unknown }
): boolean {
  // For centralized auth users, we need to look up their tier from freellm_users
  // This is handled by requireCentralAuthAdmin which sets the full UserRow
  // For now, default to free tier (can be enhanced to fetch tier from DB)
  return coreCanAccessModel({ tier: user.tier, role: user.role }, model)
}
