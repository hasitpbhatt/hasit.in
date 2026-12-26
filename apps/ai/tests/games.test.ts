import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { D1Database } from '@cloudflare/workers-types'
import type { Bindings } from '../functions/lib/types'
import gamesRoutes from '../functions/routes/games'
import { signJWT } from '../../../src/lib/auth/jwt'
import {
  ARCADE_MAX_LEVEL,
  ARCADE_GLOBAL_DAILY_BUDGET,
  MEMORY_PAIRS,
  MEMORY_MIN_SECONDS,
  MEMORY_MAX_SECONDS,
  MEMORY_MAX_MOVES,
  TYPING_MIN_SECONDS,
  TYPING_MAX_SECONDS,
  levelBonus,
  levelForXp,
  rewardForTyping,
  rewardForMemory,
  dealMemoryBoard,
} from '../functions/routes/games'
import { createTestDb, seedUser } from './helpers/db'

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
    { sub: 'game-test-subject', email: 'test@example.com', app: 'freellm', email_verified: true },
    env as unknown as Parameters<typeof signJWT>[1],
  )
  authHeader = `Bearer ${token}`
})

after(async () => {
  if (dispose) await dispose()
})

test('rewardForTyping: exact-match speed tiers with cheat windows', () => {
  // 60 chars in 30s = 24wpm → 2500; in 10s = 72wpm → 5000; in 5s = 144wpm → 10000
  assert.equal(rewardForTyping(60, 30), 2500)
  assert.equal(rewardForTyping(60, 10), 5000)
  assert.equal(rewardForTyping(60, 5), 10000)
  assert.equal(rewardForTyping(60, 1), null)
  assert.equal(rewardForTyping(60, 200), null)
  assert.equal(rewardForTyping(0, 10), null)
})

test('rewardForMemory: human move bands in the 10min window', () => {
  // 6 pairs: perfect=6, good=9, slow=30
  assert.equal(rewardForMemory(6), 12000)
  assert.equal(rewardForMemory(9), 8000)
  assert.equal(rewardForMemory(30), 4000)
  // outside human bounds
  assert.equal(rewardForMemory(5), null)
  assert.equal(rewardForMemory(31), null)
  assert.equal(rewardForMemory(6.5), null)
})

test('dealMemoryBoard: 12 cards, two of each glyph, properly shuffled', () => {
  const { board } = dealMemoryBoard()
  assert.ok(Array.isArray(board))
  assert.equal(board.length, 12)
  // each glyph appears exactly twice
  for (const glyph of ['♞', '♜', '♝', '♛', '♚', '♟']) {
    const count = board.filter((g) => g === glyph).length
    assert.equal(count, 2)
  }
  // two consecutive deals should almost never be identical (2.3e-9 chance)
  const { board: board2 } = dealMemoryBoard()
  assert.ok(board.some((g, i) => g !== board2[i]))
})

test('memory API refuses a forged claim after enough unmatched flips', async () => {
  const userId = await seedUser(db, { balanceCredits: 0 })
  const roundId = 'round-memory-unmatched'
  const board = ['♞', '♜', '♝', '♛', '♚', '♟', '♞', '♜', '♝', '♛', '♚', '♟']
  await db
    .prepare(
      `INSERT INTO freellm_game_rounds (id, user_id, game, detail, created_at, reward)
       VALUES (?, ?, 'memory', ?, ?, 0)`,
    )
    .bind(roundId, userId, JSON.stringify({ board }), Date.now() - 20_000)
    .run()

  // Repeat the same visible mismatch six times. The old server only counted
  // flips, so this was enough to claim a perfect-play reward without clearing
  // the board. The new server must keep the match mask empty and reject it.
  for (let attempt = 0; attempt < MEMORY_PAIRS; attempt += 1) {
    const first = await gamesRoutes.request('/api/games/memory/flip', {
      method: 'POST',
      headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ round_id: roundId, index: 0 }),
    }, env)
    assert.equal(first.status, 200)
    const second = await gamesRoutes.request('/api/games/memory/flip', {
      method: 'POST',
      headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ round_id: roundId, index: 1 }),
    }, env)
    assert.equal(second.status, 200)
    assert.equal((await second.json() as { matched: boolean }).matched, false)
  }

  const claim = await gamesRoutes.request('/api/games/memory/claim', {
    method: 'POST',
    headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ round_id: roundId }),
  }, env)
  assert.equal(claim.status, 409)
  assert.match((await claim.json() as { message: string }).message, /Match all six pairs/)
  const balance = await db.prepare('SELECT balance_credits FROM freellm_users WHERE id = ?').bind(userId).first<{ balance_credits: number }>()
  assert.equal(balance?.balance_credits, 0)
})

test('memory API blocks repeated flips of the same card and pays a server-verified clear', async () => {
  const userId = await seedUser(db, { balanceCredits: 0 })
  const board = ['♞', '♜', '♝', '♛', '♚', '♟', '♞', '♜', '♝', '♛', '♚', '♟']
  const roundId = 'round-memory-complete'
  await db
    .prepare(
      `INSERT INTO freellm_game_rounds (id, user_id, game, detail, created_at, reward)
       VALUES (?, ?, 'memory', ?, ?, 0)`,
    )
    .bind(roundId, userId, JSON.stringify({ board }), Date.now() - 20_000)
    .run()

  const flip = (index: number) => gamesRoutes.request('/api/games/memory/flip', {
    method: 'POST',
    headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ round_id: roundId, index }),
  }, env)
  assert.equal((await flip(0)).status, 200)
  assert.equal((await flip(0)).status, 422, 'same card cannot be used as both sides of one attempt')
  assert.equal((await flip(6)).status, 200)

  for (let first = 1; first < MEMORY_PAIRS; first += 1) {
    assert.equal((await flip(first)).status, 200)
    assert.equal((await flip(first + MEMORY_PAIRS)).status, 200)
  }

  const claim = await gamesRoutes.request('/api/games/memory/claim', {
    method: 'POST',
    headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ round_id: roundId }),
  }, env)
  assert.equal(claim.status, 200)
  assert.equal((await claim.json() as { reward: number }).reward, 12_000)
  const balance = await db.prepare('SELECT balance_credits FROM freellm_users WHERE id = ?').bind(userId).first<{ balance_credits: number }>()
  assert.equal(balance?.balance_credits, 12_000)
  const bucket = await db
    .prepare('SELECT source, remaining, expires_at, created_at FROM freellm_bonus_buckets WHERE user_id = ?')
    .bind(userId)
    .first<{ source: string; remaining: number; expires_at: number; created_at: number }>()
  assert.equal(bucket?.source, 'game_reward')
  assert.equal(bucket?.remaining, 12_000)
  assert.equal(bucket?.expires_at, (bucket?.created_at ?? 0) + 7 * 24 * 60 * 60 * 1000)
})

test('game rounds: one conditional claim per round, race-safe', async () => {
  const userId = await seedUser(db, { balanceCredits: 0 })
  const now = Date.now()
  await db
    .prepare('INSERT INTO freellm_game_rounds (id, user_id, created_at, reward) VALUES (?, ?, ?, 0)')
    .bind('round_1', userId, now)
    .run()
  const first = (await db
    .prepare('UPDATE freellm_game_rounds SET claimed_at = ?, reward = ? WHERE id = ? AND claimed_at IS NULL')
    .bind(now, 50, 'round_1')
    .run() as unknown as { meta?: { changes?: number } })
  assert.equal(first?.meta?.changes, 1)
  const second = (await db
    .prepare('UPDATE freellm_game_rounds SET claimed_at = ?, reward = ? WHERE id = ? AND claimed_at IS NULL')
    .bind(now, 50, 'round_1')
    .run() as unknown as { meta?: { changes?: number } })
  assert.equal(second?.meta?.changes, 0)
})

test('levels: thresholds rise, bonuses stay bounded, max level caps', () => {
  assert.equal(levelForXp(0), 1)
  assert.equal(levelForXp(5999), 1)
  assert.equal(levelForXp(6000), 2)
  assert.equal(levelForXp(17999), 2)
  assert.equal(levelForXp(18000), 3)
  assert.equal(levelForXp(90000), 6)
  assert.equal(levelForXp(9999999), 6)
  // Level bonuses from ARCADE_LEVELS: level 2 = 15000, level 6 = 300000
  assert.equal(levelBonus(2), 15000)
  assert.equal(levelBonus(6), 300000)
  assert.equal(ARCADE_MAX_LEVEL, 6)
})

test('constants: daily pot and game bounds are sane', () => {
  assert.ok(ARCADE_GLOBAL_DAILY_BUDGET === 1_000_000)
  assert.ok(MEMORY_PAIRS === 6)
  assert.ok(MEMORY_MIN_SECONDS === 15)
  assert.ok(MEMORY_MAX_SECONDS === 600)
  assert.ok(MEMORY_MAX_MOVES === 30)
  assert.ok(TYPING_MIN_SECONDS === 2)
  assert.ok(TYPING_MAX_SECONDS === 120)
})
