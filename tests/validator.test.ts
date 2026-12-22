import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { validatorApp } from '../src/apps/validator/index.ts'
import { formatSatoshi, formatTRX } from '../src/lib/validator.ts'
import type { Env } from '../src/env.ts'

const realFetch = globalThis.fetch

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
    ...overrides,
  } as unknown as Env
}

function proxy(query: string, method = 'GET', headers: Record<string, string> = {}, body?: BodyInit) {
  return validatorApp.request(`https://validate-llm.hasit.in/api/models${query}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body }),
  }, env())
}

afterEach(() => {
  globalThis.fetch = realFetch
})

for (const { amount, expected } of [
  { amount: 12_000, expected: '0.00012 TRX' },
  { amount: 580_576_839, expected: '5.80576839 TRX' },
  { amount: 200_000_000, expected: '2 TRX' },
]) {
  test(`formats ${amount} FaucetPay units as ${expected}`, () => {
    assert.equal(formatTRX(amount), expected)
    assert.equal(formatSatoshi(amount), expected)
  })
}

test('TRX formatter labels unavailable balances safely', () => {
  assert.equal(formatTRX(Number.NaN), 'Unavailable')
})

test('validator requires a target', async () => {
  const response = await proxy('')
  assert.equal(response.status, 400)
})

test('validator rejects unsupported methods', async () => {
  const response = await proxy('?target=https://api.example.com/v1', 'DELETE')
  assert.equal(response.status, 405)
})

test('validator blocks private targets before any fetch', async () => {
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response('metadata')
  }) as typeof fetch

  const response = await proxy('?target=http://169.254.169.254/latest/meta-data')
  assert.equal(response.status, 403)
  assert.equal(calls, 0)
})

test('validator forwards a public request and keeps JSON content type', async () => {
  let seen = ''
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    seen = String(input)
    return new Response(JSON.stringify({ data: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    })
  }) as typeof fetch

  const response = await proxy('?target=https://api.example.com/v1&foo=bar')
  assert.equal(response.status, 200)
  assert.equal(await response.text(), '{"data":[]}')
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(seen, 'https://api.example.com/v1/models?foo=bar')
})

test('validator never lets a target choose a scriptable content type', async () => {
  globalThis.fetch = (async () =>
    new Response('<script>alert(1)</script>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })) as typeof fetch

  const response = await proxy('?target=https://api.example.com/v1')
  assert.equal(response.headers.get('content-type'), 'application/octet-stream')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(response.headers.get('content-security-policy'), "default-src 'none'")
})

test('validator returns 429 when the shared limiter is exhausted', async () => {
  const limited = {
    fetch: async () =>
      Response.json({ allowed: false, retryAfter: 30, remaining: 0, reset: 0 }),
  }
  const response = await validatorApp.request(
    'https://validate-llm.hasit.in/api/models?target=https://api.example.com/v1',
    { method: 'GET' },
    { ...env(), RATE_LIMITER: { idFromName: () => 'global', get: () => limited } } as unknown as Env,
  )
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('retry-after'), '30')
})
