import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { D1Database } from '@cloudflare/workers-types'
import type { Bindings } from '../functions/lib/types'
import economyRoutes from '../functions/routes/economy'
import {
  LEADERBOARD_REFRESH_TTL_MS,
  refreshLeaderboards,
  weekBounds,
} from '../functions/lib/leaderboards'
import { signJWT } from '../../../src/lib/auth/jwt'
import { createTestDb } from './helpers/db'

let db: D1Database
let dispose: () => Promise<void>
let env: Bindings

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
})

after(async () => {
  if (dispose) await dispose()
})

async function insertUser(id: string, opts: { role?: string } = {}): Promise<void> {
  const now = Date.now()
  await db.prepare('DELETE FROM freellm_users WHERE id = ?').bind(id).run()
  await db.prepare(
    `INSERT INTO freellm_users
     (id, email, username, password_hash, referral_code, balance_credits, role, tier,
      email_verified, created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, 0, ?, 'free', 1, ?, ?)`,
  ).bind(id, `${id}@example.com`, id.slice(0, 24), `code${id}`.slice(0, 28), opts.role ?? 'user', now, now).run()
}

async function signIn(email: string): Promise<string> {
  return signJWT({
    sub: `sub-${email}`,
    email,
    name: 'Leaderboard Tester',
    picture: '',
    app: 'freellm',
    scope: 'freellm',
    email_verified: true,
  }, env as unknown as Parameters<typeof signJWT>[1])
}

async function seedTypingRound(userId: string, roundId: string, wpm: number, createdAt: number): Promise<void> {
  await db.batch([
    db.prepare(
      `INSERT INTO freellm_game_rounds (id, user_id, game, detail, created_at, claimed_at, reward)
       VALUES (?, ?, 'typing', 'phrase', ?, ?, 10000)`,
    ).bind(roundId, userId, createdAt, createdAt),
    db.prepare(
      `INSERT INTO freellm_credit_ledger (id, user_id, delta, reason, meta, created_at)
       VALUES (?, ?, 10000, 'game_reward', ?, ?)`,
    ).bind(
      `ledger:${roundId}`,
      userId,
      JSON.stringify({ game: 'typing', round_id: roundId, detail: `wpm:${wpm.toFixed(1)}` }),
      createdAt,
    ),
  ])
}

async function seedMemoryRound(userId: string, roundId: string, moves: number, createdAt: number): Promise<void> {
  await db.batch([
    db.prepare(
      `INSERT INTO freellm_game_rounds (id, user_id, game, detail, created_at, claimed_at, reward)
       VALUES (?, ?, 'memory', '{}', ?, ?, 12000)`,
    ).bind(roundId, userId, createdAt, createdAt),
    db.prepare(
      `INSERT INTO freellm_credit_ledger (id, user_id, delta, reason, meta, created_at)
       VALUES (?, ?, 12000, 'game_reward', ?, ?)`,
    ).bind(
      `ledger:${roundId}`,
      userId,
      JSON.stringify({ game: 'memory', round_id: roundId, detail: `moves:${moves} flips:${moves * 2}` }),
      createdAt,
    ),
  ])
}

test('leaderboard reads refresh missing snapshots for all four boards', async () => {
  const now = Date.now()
  const userId = 'lb_user_auto'
  const friendId = 'lb_user_friend'
  await insertUser(userId)
  await insertUser(friendId)
  await seedTypingRound(userId, '11111111-1111-1111-1111-111111111111', 90, now)
  await seedMemoryRound(userId, '22222222-2222-2222-2222-222222222222', 7, now)
  await db.prepare(
    `INSERT INTO freellm_checkins (user_id, checkin_date, streak, reward, created_at)
     VALUES (?, '2026-12-25', 4, 50000, ?)`,
  ).bind(userId, now).run()
  await db.prepare(
    `INSERT INTO freellm_referrals (id, referrer_id, referred_id, status, created_at)
     VALUES ('ref_lb_auto', ?, ?, 'paid', ?)`,
  ).bind(userId, friendId, now).run()

  for (const table of [
    'freellm_leaderboard_typing',
    'freellm_leaderboard_memory',
    'freellm_leaderboard_streak',
    'freellm_leaderboard_referrals',
    'freellm_leaderboard_meta',
  ]) {
    await db.prepare(`DELETE FROM ${table}`).run()
  }

  const typingResponse = await economyRoutes.request('/api/leaderboards/typing', {}, env)
  assert.equal(typingResponse.status, 200)
  const typing = await typingResponse.json() as {
    week_start: number
    entries: Array<{ user_id: string; best_wpm: number }>
  }
  assert.equal(typing.entries.length, 1)
  assert.equal(typing.entries[0].user_id, userId)
  assert.equal(typing.entries[0].best_wpm, 90)

  const memoryResponse = await economyRoutes.request('/api/leaderboards/memory', {}, env)
  assert.equal(memoryResponse.status, 200)
  const memory = await memoryResponse.json() as { entries: Array<{ user_id: string; best_moves: number }> }
  assert.equal(memory.entries.length, 1)
  assert.equal(memory.entries[0].best_moves, 7)

  const streakResponse = await economyRoutes.request('/api/leaderboards/streak', {}, env)
  assert.equal(streakResponse.status, 200)
  const streak = await streakResponse.json() as { entries: Array<{ user_id: string; streak: number }> }
  assert.equal(streak.entries.length, 1)
  assert.equal(streak.entries[0].streak, 4)

  const referralsResponse = await economyRoutes.request('/api/leaderboards/referrals', {}, env)
  assert.equal(referralsResponse.status, 200)
  const referrals = await referralsResponse.json() as {
    entries: Array<{ user_id: string; qualified_count: number }>
  }
  assert.equal(referrals.entries.length, 1)
  assert.equal(referrals.entries[0].qualified_count, 1)

  const metas = await db.prepare(
    'SELECT leaderboard_id, last_refresh FROM freellm_leaderboard_meta ORDER BY leaderboard_id',
  ).all<{ leaderboard_id: string; last_refresh: number }>()
  assert.deepEqual(metas.results.map((row) => row.leaderboard_id), ['memory', 'referrals', 'streak', 'typing'])
  assert.ok(metas.results.every((row) => row.last_refresh > 0))
})

test('fresh leaderboard snapshots are served as-is, stale ones refresh automatically', async () => {
  const now = Date.now()
  const userId = 'lb_user_fresh'
  await insertUser(userId)
  await db.prepare(
    `INSERT INTO freellm_checkins (user_id, checkin_date, streak, reward, created_at)
     VALUES (?, '2026-12-25', 9, 50000, ?)`,
  ).bind(userId, now).run()

  // Snapshot says 1 while the source says 9: a fresh snapshot must win.
  await db.batch([
    db.prepare('DELETE FROM freellm_leaderboard_streak'),
    db.prepare(
      `INSERT INTO freellm_leaderboard_streak (user_id, username, avatar_url, streak, updated_at)
       VALUES (?, ?, NULL, 1, ?)`,
    ).bind(userId, userId, now),
    db.prepare(
      `INSERT OR REPLACE INTO freellm_leaderboard_meta (leaderboard_id, last_refresh) VALUES ('streak', ?)`,
    ).bind(now),
  ])

  const freshResponse = await economyRoutes.request('/api/leaderboards/streak', {}, env)
  const fresh = await freshResponse.json() as { entries: Array<{ streak: number }> }
  assert.equal(fresh.entries[0].streak, 1, 'fresh snapshot is not recomputed')

  await db.prepare(
    `UPDATE freellm_leaderboard_meta SET last_refresh = ? WHERE leaderboard_id = 'streak'`,
  ).bind(now - LEADERBOARD_REFRESH_TTL_MS - 1).run()
  const staleResponse = await economyRoutes.request('/api/leaderboards/streak', {}, env)
  const stale = await staleResponse.json() as { entries: Array<{ streak: number }> }
  assert.equal(stale.entries[0].streak, 9, 'stale snapshot is refreshed from source data')
})

test('weekly boards roll over cleanly even when the previous week snapshot used the same user PK', async () => {
  const now = Date.now()
  const { weekStart } = weekBounds(now)
  const userId = 'lb_user_week'
  await insertUser(userId)
  await seedTypingRound(userId, '33333333-3333-3333-3333-333333333333', 77, now)

  await db.batch([
    db.prepare('DELETE FROM freellm_leaderboard_typing'),
    db.prepare(
      `INSERT INTO freellm_leaderboard_typing
       (user_id, username, avatar_url, best_wpm, achieved_at, week_start, created_at)
       VALUES (?, ?, NULL, 150, ?, ?, ?)`,
    ).bind(userId, userId, now - 7 * 86_400_000, weekStart - 7 * 86_400_000, now - 7 * 86_400_000),
    db.prepare(
      `INSERT OR REPLACE INTO freellm_leaderboard_meta (leaderboard_id, last_refresh) VALUES ('typing', ?)`,
    ).bind(now - LEADERBOARD_REFRESH_TTL_MS - 1),
  ])

  const response = await economyRoutes.request('/api/leaderboards/typing', {}, env)
  assert.equal(response.status, 200)
  const body = await response.json() as {
    week_start: number
    entries: Array<{ user_id: string; best_wpm: number }>
  }
  assert.equal(body.week_start, weekStart)
  const entry = body.entries.find((row) => row.user_id === userId)
  assert.ok(entry, 'current week snapshot contains the user')
  assert.equal(entry.best_wpm, 77)
  assert.ok(body.entries.every((row) => row.user_id !== userId || row.best_wpm === 77))
})

test('admin refresh route and shared helper refresh every leaderboard', async () => {
  const adminId = 'lb_admin'
  await insertUser(adminId, { role: 'admin' })
  const jwt = await signIn(`${adminId}@example.com`)
  const timestamp = Date.now()
  const response = await economyRoutes.request(
    '/api/leaderboards/refresh',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}` },
    },
    env,
  )
  assert.equal(response.status, 200)
  const body = await response.json() as { ok: boolean; refreshed_at: number }
  assert.equal(body.ok, true)
  assert.ok(body.refreshed_at >= timestamp)

  const metas = await db.prepare(
    'SELECT last_refresh FROM freellm_leaderboard_meta',
  ).all<{ last_refresh: number }>()
  assert.equal(metas.results.length, 4)
  assert.ok(metas.results.every((row) => row.last_refresh === body.refreshed_at))

  const forcedAt = body.refreshed_at + 1000
  await refreshLeaderboards(db, forcedAt)
  const forced = await db.prepare(
    "SELECT last_refresh FROM freellm_leaderboard_meta WHERE leaderboard_id = 'typing'",
  ).first<{ last_refresh: number }>()
  assert.equal(forced?.last_refresh, forcedAt)
})

test('leaderboard UI resets week per tab, refreshes on reward events, and Earn tiles derive status', () => {
  const leaderboards = readFileSync('./src/components/Leaderboards.tsx', 'utf8')
  const earn = readFileSync('./src/pages/Earn.tsx', 'utf8')
  const arcadePanel = readFileSync('./src/components/ArcadePanel.tsx', 'utf8')
  const onboarding = readFileSync('./src/components/EarnOnboarding.tsx', 'utf8')

  assert.ok(leaderboards.includes("window.addEventListener('earn-reward'"), 'leaderboards refresh on shared reward events')
  assert.ok(leaderboards.includes('weekStartRef'), 'week start is tracked per tab')
  assert.ok(leaderboards.includes('setWeekStart(weekStartRef.current[activeTab] ?? null)'), 'weekStart resets for every active tab')
  assert.ok(leaderboards.includes('Leaderboards refresh automatically'), 'footer describes automatic refresh')

  assert.ok(!earn.includes('status="ready"'), 'no secondary Earn tile hardcodes status="ready"')
  assert.ok(earn.includes('secondaryStatus'), 'secondary tiles derive status from session/verification state')
  assert.ok(earn.includes('up to 61k/day'), 'arcade tile states the real daily maximum')
  assert.ok(arcadePanel.includes('You played both games today'), 'clear-bonus copy matches the one-play-each rule')
  assert.ok(onboarding.includes('up to 10k/play') && onboarding.includes('up to 12k/play'), 'onboarding distinguishes per-play caps from daily caps')
})
