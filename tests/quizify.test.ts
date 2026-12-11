import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { signJWT, signRefreshToken } from '../src/lib/auth/jwt.ts'

import { quizifyApp } from '../src/apps/quizify/index.ts'
import type { Env } from '../src/env.ts'

const realFetch = globalThis.fetch
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()

async function learnerHeaders(app = 'quizify') {
  const jwt = await signJWT({ sub: 'learner', email: 'learner@example.test', app }, env())
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` }
}

function env(overrides: Partial<Env> = {}): Env {
  const limiterStub = {
    fetch: async () =>
      Response.json({ allowed: true, retryAfter: 0, remaining: 59, reset: Math.floor(Date.now() / 1000) + 60 }),
  }
  return {
    RATE_LIMITER: {
      idFromName: () => 'global',
      get: () => limiterStub,
    },
    ENVIRONMENT: 'test',
    ALLOWED_TARGETS: '',
    AI_KEY_QUIZIFY: 'fl_test',
    JWT_PRIVATE_KEY: privatePem,
    ...overrides,
  } as unknown as Env
}

function call(path: string, init: RequestInit = {}, overrides: Partial<Env> = {}) {
  return quizifyApp.request(`https://quizify.hasit.in${path}`, init, env(overrides))
}

afterEach(() => {
  globalThis.fetch = realFetch
})

test('chat requires a learner even when a legacy app key is configured', async () => {
  for (const stream of [false, true]) {
    const response = await call('/api/chat', {
      method: 'POST', body: JSON.stringify({ stream, messages: [{ role: 'user', content: 'hello' }] }),
    })
    assert.equal(response.status, 401)
  }
})

test('chat rejects a session issued to another app', async () => {
  const response = await call('/api/chat', { method: 'POST', headers: await learnerHeaders('study') })
  assert.equal(response.status, 403)
})

test('chat rejects expired access tokens and refresh tokens before processing the payload', async () => {
  const identity = { sub: 'learner', app: 'quizify', email: 'learner@example.test' }
  const refreshToken = await signRefreshToken({ sub: identity.sub, app: identity.app }, env())
  for (const token of [await signJWT(identity, env(), '-1m'), refreshToken]) {
    const response = await call('/api/chat', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
    assert.equal(response.status, 401)
  }
})

test('chat rejects a payload without messages before calling the model', async () => {
  const response = await call('/api/chat', {
    method: 'POST',
    headers: await learnerHeaders(),
    body: JSON.stringify({ messages: [] }),
  })
  assert.equal(response.status, 400)
})

test('chat rejects an overlong conversation', async () => {
  const messages = Array.from({ length: 41 }, () => ({ role: 'user', content: 'hi' }))
  const response = await call('/api/chat', {
    method: 'POST',
    headers: await learnerHeaders(),
    body: JSON.stringify({ messages }),
  })
  assert.equal(response.status, 400)
})

test('fetch requires a url', async () => {
  const response = await call('/api/fetch')
  assert.equal(response.status, 400)
})

test('fetch blocks private targets before any request', async () => {
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response('metadata')
  }) as typeof fetch

  const response = await call('/api/fetch?url=http://169.254.169.254/latest/meta-data')
  assert.equal(response.status, 403)
  assert.equal(calls, 0)
})

test('fetch returns upstream text as plain text', async () => {
  globalThis.fetch = (async () =>
    new Response('<html>article</html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })) as typeof fetch

  const response = await call('/api/fetch?url=https://example.com/article')
  assert.equal(response.status, 200)
  assert.equal(await response.text(), '<html>article</html>')
  assert.match(response.headers.get('content-type') ?? '', /^text\/plain/)
})

test('book summary requires a title', async () => {
  const response = await call('/api/book-summary')
  assert.equal(response.status, 400)
})

test('health reports the app', async () => {
  const response = await call('/health')
  assert.deepEqual(await response.json(), { status: 'ok', app: 'quizify' })
})
