import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { D1Database } from '@cloudflare/workers-types'
import type { Bindings } from '../functions/lib/types'
import economyRoutes from '../functions/routes/economy'
import { signJWT } from '../../../src/lib/auth/jwt'
import { createTestDb, seedUser } from './helpers/db'

const DAY = 24 * 60 * 60 * 1000

let db: D1Database
let dispose: () => Promise<void>
let env: Bindings
let authHeader: string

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

  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  env = {
    DB: db,
    RATE_LIMITER: {} as never,
    freellm_sessions: {} as never,
    ENVIRONMENT: 'test',
    ENCRYPTION_KEY: 'test-only-encryption-key',
    JWT_PRIVATE_KEY: pem('PRIVATE KEY', await crypto.subtle.exportKey('pkcs8', keys.privateKey)),
    JWT_PUBLIC_KEY: pem('PUBLIC KEY', await crypto.subtle.exportKey('spki', keys.publicKey)),
  } as Bindings
  const token = await signJWT(
    { sub: 'checkin-test-subject', email: 'test@example.com', app: 'freellm', email_verified: true },
    env as unknown as Parameters<typeof signJWT>[1],
  )
  authHeader = `Bearer ${token}`
})

after(async () => {
  if (dispose) await dispose()
})

async function balanceOf(userId: string): Promise<number> {
  const row = await db.prepare('SELECT balance_credits FROM freellm_users WHERE id = ?').bind(userId).first<{ balance_credits: number }>()
  return row?.balance_credits ?? -1
}

test('POST /api/checkin writes a 7-day expiring bucket matching the settled reward', async () => {
  const userId = await seedUser(db, { balanceCredits: 0 })
  const response = await economyRoutes.request(
    '/api/checkin',
    { method: 'POST', headers: { Authorization: authHeader } },
    env,
  )
  assert.equal(response.status, 200)
  const body = (await response.json()) as { reward: number; day_reward: number; budget_capped: boolean; balance: number }
  assert.equal(body.reward, 50_000)
  assert.equal(body.day_reward, 50_000)
  assert.equal(body.budget_capped, false)
  assert.equal(body.balance, 50_000)
  assert.equal(await balanceOf(userId), 50_000)

  const bucket = await db
    .prepare('SELECT source, remaining, expires_at, created_at FROM freellm_bonus_buckets WHERE user_id = ?')
    .bind(userId)
    .first<{ source: string; remaining: number; expires_at: number; created_at: number }>()
  assert.equal(bucket?.source, 'daily_checkin')
  assert.equal(bucket?.remaining, 50_000)
  assert.equal(bucket?.expires_at, (bucket?.created_at ?? 0) + 7 * DAY)
})

test('POST /api/checkin caps the base reward at the shared daily budget and buckets the capped amount', async () => {
  const userId = await seedUser(db, { balanceCredits: 0 })
  const today = new Date().toISOString().slice(0, 10)
  const now = Date.now()
  await db
    .prepare(
      `INSERT INTO freellm_credit_ledger (id, user_id, delta, reason, meta, created_at)
       VALUES (?, ?, ?, 'daily_checkin', ?, ?)`,
    )
    .bind('checkin_budget_seed', userId, 4_980_000, JSON.stringify({ day_reward: 4_980_000 }), now)
    .run()

  const response = await economyRoutes.request(
    '/api/checkin',
    { method: 'POST', headers: { Authorization: authHeader } },
    env,
  )
  assert.equal(response.status, 200)
  const body = (await response.json()) as { reward: number; day_reward: number; budget_capped: boolean }
  assert.equal(body.day_reward, 20_000)
  assert.equal(body.reward, 20_000)
  assert.equal(body.budget_capped, true)

  const bucket = await db
    .prepare('SELECT remaining FROM freellm_bonus_buckets WHERE user_id = ?')
    .bind(userId)
    .first<{ remaining: number }>()
  assert.equal(bucket?.remaining, 20_000, 'the bucket mirrors the capped reward, not the uncapped base')
  const checkin = await db
    .prepare('SELECT reward FROM freellm_checkins WHERE user_id = ? AND checkin_date = ?')
    .bind(userId, today)
    .first<{ reward: number }>()
  assert.equal(checkin?.reward, 20_000)
})
