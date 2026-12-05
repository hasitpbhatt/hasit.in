import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'

import { interviewApp } from '../src/apps/interview/index.ts'
import { hashPassword, interviewUserForEmail, verifyPasswordHash } from '../src/apps/interview/auth.ts'
import { signJWT } from '../src/lib/auth/jwt.ts'
import type { Env } from '../src/env.ts'

const realFetch = globalThis.fetch
const password = 'correct horse battery staple'

const JWT_PRIVATE_KEY = (() => {
  const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return pair.privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString()
    .replace(/-----(BEGIN|END) [A-Z ]+-----/g, '')
    .replace(/\s+/g, '')
})()

function env(overrides: Partial<Env> = {}): Env {
  const limiterStub = {
    fetch: async () =>
      Response.json({
        allowed: true,
        retryAfter: 0,
        remaining: 59,
        reset: Math.floor(Date.now() / 1000) + 60,
      }),
  }
  return {
    RATE_LIMITER: {
      idFromName: () => 'global',
      get: () => limiterStub,
    },
    ENVIRONMENT: 'test',
    JWT_PRIVATE_KEY,
    JWT_PUBLIC_KEY: '',
    AI_KEY_INTERVIEW: 'fl_test',
    ...overrides,
  } as unknown as Env
}

/** Minimal D1 stand-in for the one query the auth layer makes. */
function dbWith(hash: string | null): D1Database {
  return {
    prepare: () => ({
      bind: (username: string) => ({
        first: async () =>
          hash && username === 'hasit' ? { password_hash: hash } : null,
      }),
    }),
  } as unknown as D1Database
}

function call(path: string, init: RequestInit = {}, overrides: Partial<Env> = {}) {
  return interviewApp.request(`https://interview.hasit.in${path}`, init, env(overrides))
}

function loginBody(username: string, value: string): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: value }),
  }
}

afterEach(() => {
  globalThis.fetch = realFetch
})

test('health reports the app', async () => {
  const response = await call('/health')
  assert.deepEqual(await response.json(), { status: 'ok', app: 'interview' })
})

test('password hashes are PBKDF2 and round-trip', async () => {
  const hash = await hashPassword(password, 10_000)
  assert.match(hash, /^pbkdf2\$10000\$[^$]+\$[^$]+$/)
  assert.equal(await verifyPasswordHash(password, hash), true)
  assert.equal(await verifyPasswordHash('wrong password here', hash), false)
})

test('login requires both fields', async () => {
  const response = await call('/api/auth/login', loginBody('hasit', ''), {
    DB: dbWith(null),
  })
  assert.equal(response.status, 400)
})

test('login rejects an unknown username without touching the database', async () => {
  const response = await call('/api/auth/login', loginBody('someone', password), {
    DB: dbWith(null),
  })
  assert.equal(response.status, 400)
})

test('login rejects a wrong password', async () => {
  const hash = await hashPassword(password, 10_000)
  const response = await call('/api/auth/login', loginBody('hasit', 'not the password'), {
    DB: {
      prepare: () => ({
        bind: () => ({ first: async () => ({ password_hash: hash }) }),
      }),
    } as unknown as D1Database,
  })
  assert.equal(response.status, 401)
})

test('login issues a cookie that /api/auth/me accepts', async () => {
  const hash = await hashPassword(password, 10_000)
  const testEnv = { DB: dbWith(hash) }

  const session = await call('/api/auth/login', loginBody('hasit', password), testEnv)
  assert.equal(session.status, 200)
  const cookie = session.headers.get('set-cookie') ?? ''
  assert.match(cookie, /interview_session=/)
  assert.match(cookie, /HttpOnly/)

  const me = await call('/api/auth/me', { headers: { Cookie: cookie.split(';')[0] } }, testEnv)
  assert.equal(me.status, 200)
  assert.deepEqual(await me.json(), { ok: true, user: { username: 'hasit' } })
})

test('model calls require a session', async () => {
  let upstreamCalls = 0
  globalThis.fetch = (async () => {
    upstreamCalls += 1
    return Response.json({})
  }) as typeof fetch

  const response = await call('/api/llm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task: 'questions', jd: 'jd', role: 'pm', rounds: ['all'] }),
  })
  assert.equal(response.status, 401)
  assert.equal(upstreamCalls, 0)
})

test('JD fetch requires a session', async () => {
  const response = await call('/api/jd/fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://example.com/job' }),
  })
  assert.equal(response.status, 401)
})

test('Google addresses map onto the two workspace users', () => {
  const testEnv = env()
  assert.equal(interviewUserForEmail(testEnv, 'hasit.p.bhatt@gmail.com'), 'hasit')
  assert.equal(interviewUserForEmail(testEnv, 'Hasit+interview@gmail.com'), 'hasit')
  assert.equal(interviewUserForEmail(testEnv, 'monika.bhatt@gmail.com'), 'monika')
  assert.equal(interviewUserForEmail(testEnv, 'stranger@example.com'), null)
  assert.equal(interviewUserForEmail(testEnv, 'not-an-email'), null)
})

test('Google allowlist narrows the door when configured', () => {
  const allowed = env({ INTERVIEW_ALLOWED_EMAILS: 'hasit.p.bhatt@gmail.com, monika.work@gmail.com' })
  assert.equal(interviewUserForEmail(allowed, 'hasit.p.bhatt@gmail.com'), 'hasit')
  assert.equal(interviewUserForEmail(allowed, 'monika.work@gmail.com'), 'monika')

  const locked = env({ INTERVIEW_ALLOWED_EMAILS: 'someone.else@gmail.com' })
  assert.equal(interviewUserForEmail(locked, 'hasit.p.bhatt@gmail.com'), null)
  assert.equal(interviewUserForEmail(env({ INTERVIEW_ALLOWED_EMAILS: '' }), 'hasit.p.bhatt@gmail.com'), 'hasit')
})

async function googleToken(overrides: Partial<Record<string, unknown>> = {}): Promise<string> {
  return signJWT(
    {
      sub: 'google-123',
      email: 'hasit.p.bhatt@gmail.com',
      name: 'Hasit Bhatt',
      picture: '',
      app: 'interview',
      scope: 'openid email profile',
      email_verified: true,
      ...overrides,
    } as Parameters<typeof signJWT>[0],
    env(),
    '15m',
  )
}

function googleCall(token: string) {
  return call('/api/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: '{}',
  })
}

test('Google login issues a session accepted by /api/auth/me', async () => {
  const token = await googleToken()
  const response = await googleCall(token)
  assert.equal(response.status, 200)
  const body = (await response.json()) as { ok: boolean; username: string }
  assert.deepEqual(body, { ok: true, username: 'hasit' })

  const cookie = response.headers.get('set-cookie') ?? ''
  assert.match(cookie, /interview_session=/)
  assert.match(cookie, /HttpOnly/)

  const me = await call('/api/auth/me', { headers: { Cookie: cookie.split(';')[0] } })
  assert.equal(me.status, 200)
  assert.deepEqual(await me.json(), { ok: true, user: { username: 'hasit' } })
})

test('Google login rejects a token minted for another app', async () => {
  const token = await googleToken({ app: 'freellm' })
  const response = await googleCall(token)
  assert.equal(response.status, 401)
})

test('Google login rejects an unverified address and strangers', async () => {
  assert.equal((await googleCall(await googleToken({ email_verified: false }))).status, 401)

  const stranger = await googleCall(await googleToken({ email: 'stranger@example.com' }))
  assert.equal(stranger.status, 403)
  assert.deepEqual(await stranger.json(), {
    ok: false,
    error: 'This workspace is limited to its two members.',
  })
})

test('Google login requires a bearer token', async () => {
  const response = await call('/api/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  assert.equal(response.status, 401)
})
