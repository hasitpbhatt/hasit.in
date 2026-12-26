// Expiring bonus buckets: 7-day expiry for daily check-in and game rewards.
// Runs against the real migrated D1 (miniflare). Time is passed explicitly.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createTestDb } from './helpers/db'
import type { D1Database } from '@cloudflare/workers-types'

let db: D1Database
let dispose: () => Promise<void>

before(async () => {
  const created = await createTestDb()
  db = created.db
  dispose = created.dispose
})

after(async () => {
  if (dispose) await dispose()
})

const DAY = 24 * 60 * 60 * 1000
let seq = 0
async function seedUser(balance: number): Promise<string> {
  seq += 1
  const id = `bonus_user_${seq}`
  const now = Date.now()
  await db
    .prepare(
      `INSERT INTO freellm_users (id, email, username, password_hash, referral_code, balance_credits, tier, role, email_verified, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?, 'free', 'user', 1, ?, ?)`,
    )
    .bind(id, `${id}@test.com`, id, `ref_${id}`, balance, now, now)
    .run()
  return id
}

async function balanceOf(userId: string): Promise<number> {
  const row = await db.prepare('SELECT balance_credits FROM freellm_users WHERE id = ?').bind(userId).first<{ balance_credits: number }>()
  return row?.balance_credits ?? -1
}

async function credit(userId: string, credits: number, timestamp: number, source = 'daily_checkin') {
  const { bonusCreditStatements } = await import('../functions/lib/bonus-buckets.ts')
  await db.batch(bonusCreditStatements(db, { userId, credits, source, timestamp }))
}

test('bonus credit writes a 7-day bucket and adds to the balance together', async () => {
  const userId = await seedUser(0)
  const t0 = Date.parse('2026-12-01T00:00:00Z')
  await credit(userId, 50_000, t0)
  assert.equal(await balanceOf(userId), 50_000)
  const { liveBonusCredits } = await import('../functions/lib/bonus-buckets.ts')
  assert.equal(await liveBonusCredits(db, userId, t0 + DAY), 50_000)
  const row = await db
    .prepare('SELECT expires_at, remaining FROM freellm_bonus_buckets WHERE user_id = ?')
    .bind(userId)
    .first<{ expires_at: number; remaining: number }>()
  assert.equal(row?.expires_at, t0 + 7 * DAY)
  assert.equal(row?.remaining, 50_000)
})

test('zero or negative bonus writes nothing', async () => {
  const { bonusCreditStatements } = await import('../functions/lib/bonus-buckets.ts')
  assert.deepEqual(bonusCreditStatements(db, { userId: 'x', credits: 0, source: 'daily_checkin', timestamp: 1 }), [])
  assert.deepEqual(bonusCreditStatements(db, { userId: 'x', credits: -5, source: 'daily_checkin', timestamp: 1 }), [])
})

test('expiry claws back only the unspent bonus and leaves signup credits alone', async () => {
  const userId = await seedUser(1_000) // signup credits, never expire
  const t0 = Date.parse('2026-12-01T00:00:00Z')
  await credit(userId, 500, t0) // balance 1500
  const { drawBonusBuckets, expireBonusBuckets } = await import('../functions/lib/bonus-buckets.ts')
  await drawBonusBuckets(db, userId, 200, t0 + DAY) // spend 200 of the bonus
  await db.prepare('UPDATE freellm_users SET balance_credits = balance_credits - 200 WHERE id = ?').bind(userId).run()
  assert.equal(await balanceOf(userId), 1_300)

  const clawed = await expireBonusBuckets(db, userId, t0 + 7 * DAY + 1)
  assert.equal(clawed, 300)
  assert.equal(await balanceOf(userId), 1_000)
})

test('expiry is idempotent: a second sweep claws nothing', async () => {
  const userId = await seedUser(0)
  const t0 = Date.parse('2026-12-01T00:00:00Z')
  await credit(userId, 400, t0)
  const { expireBonusBuckets } = await import('../functions/lib/bonus-buckets.ts')
  assert.equal(await expireBonusBuckets(db, userId, t0 + 8 * DAY), 400)
  assert.equal(await expireBonusBuckets(db, userId, t0 + 8 * DAY), 0)
  assert.equal(await balanceOf(userId), 0)
})

test('spend draws the oldest-expiring bucket first and skips expired ones', async () => {
  const userId = await seedUser(0)
  const t0 = Date.parse('2026-12-01T00:00:00Z')
  await credit(userId, 100, t0)
  await credit(userId, 100, t0 + 3 * DAY)
  const { drawBonusBuckets, liveBonusCredits } = await import('../functions/lib/bonus-buckets.ts')

  const drawn = await drawBonusBuckets(db, userId, 150, t0 + 4 * DAY)
  assert.deepEqual(drawn.map((d) => d.take), [100, 50])
  const rows = await db
    .prepare('SELECT remaining FROM freellm_bonus_buckets WHERE user_id = ? ORDER BY created_at')
    .bind(userId)
    .all<{ remaining: number }>()
  assert.deepEqual(rows.results.map((r) => r.remaining), [0, 50])
  assert.equal(await liveBonusCredits(db, userId, t0 + 4 * DAY), 50)

  // Past the first bucket's expiry, only the second remains drawable.
  // The second bucket still has 50 left (100 granted, 50 drawn above).
  assert.equal(await liveBonusCredits(db, userId, t0 + 8 * DAY), 50)
  const late = await drawBonusBuckets(db, userId, 500, t0 + 8 * DAY)
  assert.deepEqual(late.map((d) => d.take), [50])
})

test('restoreBonusDraws puts a failed spend back on live buckets', async () => {
  const userId = await seedUser(0)
  const t0 = Date.parse('2026-12-01T00:00:00Z')
  await credit(userId, 80, t0)
  const { drawBonusBuckets, restoreBonusDraws, liveBonusCredits } = await import('../functions/lib/bonus-buckets.ts')
  const drawn = await drawBonusBuckets(db, userId, 80, t0 + DAY)
  assert.equal(await liveBonusCredits(db, userId, t0 + DAY), 0)
  await restoreBonusDraws(db, drawn)
  assert.equal(await liveBonusCredits(db, userId, t0 + DAY), 80)
})

test('non-bonus credits are never touched by the expiry sweep', async () => {
  const userId = await seedUser(700)
  const { expireBonusBuckets } = await import('../functions/lib/bonus-buckets.ts')
  assert.equal(await expireBonusBuckets(db, userId, Date.now() + 365 * DAY), 0)
  assert.equal(await balanceOf(userId), 700)
})

test('the check-in bucket statement copies the settled check-in reward and does nothing without one', async () => {
  const userId = await seedUser(0)
  const t0 = Date.parse('2026-12-01T00:00:00Z')
  const { bonusBucketForCheckinStatement } = await import('../functions/lib/bonus-buckets.ts')

  const withoutRow = bonusBucketForCheckinStatement(db, {
    userId,
    checkinDate: '2026-12-01',
    source: 'daily_checkin',
    timestamp: t0,
  })
  await withoutRow.run()
  const none = await db
    .prepare('SELECT COUNT(*) AS n FROM freellm_bonus_buckets WHERE user_id = ?')
    .bind(userId)
    .first<{ n: number }>()
  assert.equal(none?.n, 0)

  await db
    .prepare(
      `INSERT INTO freellm_checkins (user_id, checkin_date, streak, reward, created_at)
       VALUES (?, '2026-12-01', 1, 50000, ?)`,
    )
    .bind(userId, t0)
    .run()
  const withRow = bonusBucketForCheckinStatement(db, {
    userId,
    checkinDate: '2026-12-01',
    source: 'daily_checkin',
    timestamp: t0,
  })
  await withRow.run()
  const row = await db
    .prepare('SELECT source, remaining, expires_at, created_at FROM freellm_bonus_buckets WHERE user_id = ?')
    .bind(userId)
    .first<{ source: string; remaining: number; expires_at: number; created_at: number }>()
  assert.equal(row?.source, 'daily_checkin')
  assert.equal(row?.remaining, 50_000)
  assert.equal(row?.expires_at, t0 + 7 * DAY)
  assert.equal(row?.created_at, t0)
})
