import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { D1Database } from '@cloudflare/workers-types'
import type { Bindings } from '../functions/lib/types'
import economyRoutes from '../functions/routes/economy'
import { signJWT } from '../../../src/lib/auth/jwt'
import { createTestDb, seedUser, testModel } from './helpers/db'

let db: D1Database
let dispose: () => Promise<void>
let env: Bindings
let jwt: string

function pem(label: string, bytes: ArrayBuffer): string {
  const binary = Array.from(new Uint8Array(bytes), (byte) => String.fromCharCode(byte)).join('')
  const base64 = btoa(binary)
  const lines = base64.match(/.{1,64}/g)?.join('\n') ?? base64
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----`
}

before(async () => {
  const created = await createTestDb()
  db = created.db
  dispose = created.dispose
  const keys = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )
  env = {
    DB: db,
    RATE_LIMITER: {} as never,
    freellm_sessions: {
      get: async () => null,
      put: async () => undefined,
      delete: async () => undefined,
    },
    ENVIRONMENT: 'test',
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    JWT_PRIVATE_KEY: pem('PRIVATE KEY', await crypto.subtle.exportKey('pkcs8', keys.privateKey)),
    JWT_PUBLIC_KEY: pem('PUBLIC KEY', await crypto.subtle.exportKey('spki', keys.publicKey)),
  }
  jwt = await signJWT({
    sub: 'burn-rate-subject',
    email: 'test@example.com',
    name: 'Burn Rate Tester',
    picture: '',
    scope: 'freellm',
    app: 'freellm',
    email_verified: true,
  }, env as unknown as Parameters<typeof signJWT>[1])
})

after(async () => {
  if (dispose) await dispose()
})

test('burn rate averages spend over 7 calendar days, including zero-spend days', async () => {
  const userId = await seedUser(db, { balanceCredits: 10_000 })
  const now = Date.now()
  const todayStart = new Date(now)
  todayStart.setUTCHours(0, 0, 0, 0)
  const sevenDayStart = todayStart.getTime() - 6 * 86_400_000

  const insert = db.prepare(
    `INSERT INTO freellm_usage_events
     (id, request_id, user_id, model, provider, source, input_tokens, output_tokens,
      total_tokens, credits_charged, status, key_mode, latency_ms, created_at)
     VALUES (?, ?, ?, ?, 'Provider', 'reported', ?, ?, ?, ?, 'completed', 'pool', 10, ?)`,
  )
  await db.batch([
    // Inside the 7-day calendar window: 700 + 700 = 1,400 credits.
    insert.bind('burn_1', 'req_burn_1', userId, testModel.slug, 300, 400, 700, 700, now - 2 * 86_400_000),
    insert.bind('burn_2', 'req_burn_2', userId, testModel.slug, 300, 400, 700, 700, now - 60_000),
    // Outside the 7-day window (still inside 14 days).
    insert.bind('burn_old', 'req_burn_old', userId, testModel.slug, 3000, 4000, 7000, 7000, sevenDayStart - 3_600_000),
  ])

  const response = await economyRoutes.request(
    '/api/usage',
    { headers: { Authorization: `Bearer ${jwt}` } },
    env,
  )
  assert.equal(response.status, 200)
  const body = await response.json() as {
    burn: { avg_daily: number; days_remaining: number | null; window_days: number }
    balance: { global: number; scoped: number; total: number }
  }
  assert.equal(body.burn.window_days, 7)
  assert.equal(body.burn.avg_daily, 200, '1400 credits / 7 calendar days = 200/day')
  assert.equal(body.burn.days_remaining, 50, '10,000 / 200 = 50 days')
  assert.deepEqual(body.balance, { global: 10_000, scoped: 0, total: 10_000 })
})

test('burn rate is zero when all activity is outside the last 7 calendar days', async () => {
  const userId = await seedUser(db, { balanceCredits: 5_000 })
  const now = Date.now()
  const todayStart = new Date(now)
  todayStart.setUTCHours(0, 0, 0, 0)
  const sevenDayStart = todayStart.getTime() - 6 * 86_400_000
  const insert = db.prepare(
    `INSERT INTO freellm_usage_events
     (id, request_id, user_id, model, provider, source, total_tokens, credits_charged,
      status, key_mode, latency_ms, created_at)
     VALUES (?, ?, ?, ?, 'Provider', 'reported', ?, ?, 'completed', 'pool', 10, ?)`,
  )
  await db.batch([
    insert.bind('burn_outside_1', 'req_burn_outside_1', userId, testModel.slug, 1000, 1000, sevenDayStart - 3_600_000),
    insert.bind('burn_outside_2', 'req_burn_outside_2', userId, testModel.slug, 500, 500, sevenDayStart - 2 * 86_400_000),
  ])

  const response = await economyRoutes.request(
    '/api/usage',
    { headers: { Authorization: `Bearer ${jwt}` } },
    env,
  )
  const body = await response.json() as {
    burn: { avg_daily: number; days_remaining: number | null }
    balance: { total: number }
  }
  assert.equal(body.burn.avg_daily, 0, 'older activity does not inflate the 7-day rate')
  assert.equal(body.burn.days_remaining, null)
  assert.equal(body.balance.total, 5_000)
})
