import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { generateKeyPairSync } from 'node:crypto'
import { Miniflare } from 'miniflare'
import { AuthState } from '../../../src/lib/auth/auth-state'
import { authRoutes } from '../../../src/lib/auth/routes'
import type { Env } from '../../../src/env'
import { fetchWithAuthRetry } from '../src/lib/auth-fetch'
import { isSessionExpired, SESSION_EXPIRED_EVENT } from '../src/lib/session-refresh'

test('an expired access token whose refresh fails is recognized as expired, not a network error', () => {
  assert.equal(isSessionExpired('unauthorized', null), true)
  assert.equal(isSessionExpired('unauthorized', 'fresh-token'), false)
  assert.equal(isSessionExpired('error', null), false)
  assert.equal(isSessionExpired('ok', null), false)
})

test('fetchWithAuthRetry announces session expiry when the refresh attempt fails', async () => {
  const originalFetch = globalThis.fetch
  const originalWindow = (globalThis as { window?: unknown }).window
  const target = new EventTarget()
  ;(globalThis as { window?: unknown }).window = target
  let expired = 0
  target.addEventListener(SESSION_EXPIRED_EVENT, () => { expired += 1 })
  globalThis.fetch = (async () => new Response('unauthorized', { status: 401 })) as typeof fetch
  try {
    const response = await fetchWithAuthRetry('https://example.test/api/chat', {}, {
      currentToken: 'expired-token',
      refresh: async () => null,
    })
    assert.equal(response.status, 401)
    assert.equal(expired, 1)
  } finally {
    globalThis.fetch = originalFetch
    ;(globalThis as { window?: unknown }).window = originalWindow
  }
})

test('freellm OAuth failures redirect to the AI login route with the attempted route preserved', async (t) => {
  const mf = new Miniflare({
    modules: true,
    script: 'export default {}',
    d1Databases: { DB: 'session-expiry-db' },
    compatibilityDate: '2026-05-03',
  })
  t.after(() => mf.dispose())
  const db = await mf.getD1Database('DB')
  const entries = new Map()
  const state = new AuthState({
    storage: {
      get: entries.get.bind(entries),
      put: entries.set.bind(entries),
      delete: entries.delete.bind(entries),
    },
  } as unknown as never)
  const env = {
    DB: db,
    GOOGLE_CLIENT_ID: 'test-client',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    JWT_PRIVATE_KEY: generateKeyPairSync('ec', { namedCurve: 'P-256' })
      .privateKey.export({ type: 'pkcs8', format: 'pem' }),
    AUTH_STATE: {
      idFromName: () => 'test',
      get: () => ({ fetch: (url: string, init?: RequestInit) => state.fetch(new Request(url, init)) }),
    },
  } as unknown as Env

  const start = await authRoutes.request('/login/freellm?return=%2Fchat%3Fmodel%3Dx', {}, env)
  assert.equal(start.status, 302)
  const oauthState = new URL(start.headers.get('location')!).searchParams.get('state')
  assert.ok(oauthState, 'login redirect carries the OAuth state')
  const denied = await authRoutes.request(`/callback?state=${oauthState}&error=access_denied`, {}, env)
  assert.equal(denied.status, 302)
  assert.equal(
    denied.headers.get('location'),
    'https://ai.hasit.in/login?error=access_denied&next=%2Fchat%3Fmodel%3Dx',
  )

  const start2 = await authRoutes.request('/login/freellm?return=https://ai.hasit.in/usage', {}, env)
  const oauthState2 = new URL(start2.headers.get('location')!).searchParams.get('state')
  assert.ok(oauthState2)
  t.mock.method(globalThis, 'fetch', async () => new Response('nope', { status: 400 }))
  const failed = await authRoutes.request(`/callback?state=${oauthState2}&code=bad-code`, {}, env)
  assert.equal(failed.status, 302)
  assert.equal(
    failed.headers.get('location'),
    'https://ai.hasit.in/login?error=auth_failed&next=%2Fusage',
  )
})

test('session-expiry and sign-out states are wired through the shell, chat, and login', () => {
  const read = (path: string) => readFileSync(path, 'utf8')
  const authContext = read('./src/lib/authContext.ts')
  const auth = read('./src/lib/auth.tsx')
  const shell = read('./src/components/AppShell.tsx')
  const menu = read('./src/components/nav/MobileMenu.tsx')
  const chat = read('./src/pages/Chat.tsx')
  const login = read('./src/pages/Login.tsx')
  const redirect = read('./src/lib/login-redirect.ts')
  const session = read('./src/lib/session-refresh.ts')

  assert.ok(authContext.includes('sessionExpired: boolean'), 'auth context exposes sessionExpired')
  assert.ok(session.includes("SESSION_EXPIRED_EVENT = 'hasit:session-expired'"), 'shared expiry event name')
  assert.ok(auth.includes('isSessionExpired('), 'AuthProvider distinguishes expiry from network errors')
  assert.ok(auth.includes('window.addEventListener(SESSION_EXPIRED_EVENT'), 'AuthProvider listens for mid-session expiry')
  assert.ok(auth.includes('setSessionExpired(false)'), 'new tokens and logout clear the expired state')

  assert.ok(shell.includes('sessionExpired'), 'AppShell renders the session-expired notice')
  assert.ok(shell.includes('Session expired — sign in again'), 'explicit session-expired copy')
  assert.ok(
    shell.includes('loginHref(location.pathname, location.search, location.hash)'),
    'the re-auth action preserves the current route',
  )

  assert.ok(chat.includes('result.status === 401'), 'Chat handles a failed refresh mid-chat')
  assert.ok(chat.includes('Session expired'), 'Chat explains that the session expired')
  assert.ok(
    chat.includes('loginHref(location.pathname, location.search, location.hash)'),
    'Chat re-auth action preserves the current route',
  )

  assert.ok(redirect.includes("SIGNED_OUT_ROUTE = '/login?signed_out=1'"), 'predictable signed-out route')
  assert.ok(shell.includes('SIGNED_OUT_ROUTE'), 'desktop sign-out navigates to the signed-out route')
  assert.ok(menu.includes('SIGNED_OUT_ROUTE'), 'mobile sign-out navigates to the signed-out route')
  assert.ok(login.includes('signed_out'), 'Login reads the signed-out confirmation')
  assert.ok(login.includes('You have been signed out.'), 'Login confirms sign-out')
})
