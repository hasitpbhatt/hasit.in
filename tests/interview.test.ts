import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'

import { interviewApp } from '../src/apps/interview/index.ts'
import { interviewUsernameFromEmail } from '../src/apps/interview/auth.ts'
import { signJWT } from '../src/lib/auth/jwt.ts'
import type { Env } from '../src/env.ts'

const realFetch = globalThis.fetch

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

function call(path: string, init: RequestInit = {}, overrides: Partial<Env> = {}) {
  return interviewApp.request(`https://interview.hasit.in${path}`, init, env(overrides))
}

afterEach(() => {
  globalThis.fetch = realFetch
})

test('health reports the app', async () => {
  const response = await call('/health')
  assert.deepEqual(await response.json(), { status: 'ok', app: 'interview' })
})

test('Google addresses become stable usernames', () => {
  assert.equal(interviewUsernameFromEmail('hasit.p.bhatt@gmail.com'), 'hasit.p.bhatt')
  assert.equal(interviewUsernameFromEmail('Hasit+interview@gmail.com'), 'hasit')
  assert.equal(interviewUsernameFromEmail('monika.bhatt@gmail.com'), 'monika.bhatt')
  assert.equal(interviewUsernameFromEmail('stranger@example.com'), 'stranger')
  assert.equal(interviewUsernameFromEmail('..odd--name..@example.com'), 'odd--name')
  assert.equal(interviewUsernameFromEmail('not-an-email'), null)
  assert.equal(interviewUsernameFromEmail(undefined), null)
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
  assert.deepEqual(body, { ok: true, username: 'hasit.p.bhatt' })

  const cookie = response.headers.get('set-cookie') ?? ''
  assert.match(cookie, /interview_session=/)
  assert.match(cookie, /HttpOnly/)

  const me = await call('/api/auth/me', { headers: { Cookie: cookie.split(';')[0] } })
  assert.equal(me.status, 200)
  assert.deepEqual(await me.json(), { ok: true, user: { username: 'hasit.p.bhatt' } })
})

test('Google login accepts any verified account', async () => {
  const response = await googleCall(await googleToken({ email: 'stranger@example.com' }))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, username: 'stranger' })
})

test('Google login rejects a token minted for another app', async () => {
  const token = await googleToken({ app: 'freellm' })
  const response = await googleCall(token)
  assert.equal(response.status, 401)
})

test('Google login rejects an unverified address', async () => {
  assert.equal((await googleCall(await googleToken({ email_verified: false }))).status, 401)
})

test('Google login requires a bearer token', async () => {
  const response = await call('/api/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  assert.equal(response.status, 401)
})

test('the password login route is gone', async () => {
  const response = await call('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'hasit', password: 'whatever' }),
  })
  assert.equal(response.status, 404)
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
