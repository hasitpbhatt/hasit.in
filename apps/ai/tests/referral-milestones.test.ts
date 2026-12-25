import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { D1Database } from '@cloudflare/workers-types'
import type { Bindings } from '../functions/lib/types'
import economyRoutes, {
  qualifyReferrals,
  REFERRAL_MILESTONES,
  REFERRAL_REWARD,
  REFERRAL_TENURE_DAYS,
  REFERRAL_TOKENS,
} from '../functions/routes/economy'
import { signJWT } from '../../../src/lib/auth/jwt'
import { createTestDb, testModel } from './helpers/db'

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

async function insertUser(input: {
  id: string
  email: string
  createdAt?: number
  verified?: number
  balance?: number
}): Promise<void> {
  const now = Date.now()
  const createdAt = input.createdAt ?? now
  await db.prepare('DELETE FROM freellm_users WHERE id = ?').bind(input.id).run()
  await db.prepare(
    `INSERT INTO freellm_users
     (id, email, username, password_hash, referral_code, balance_credits, role, tier,
      email_verified, created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, ?, 'user', 'free', ?, ?, ?)`,
  ).bind(
    input.id,
    input.email,
    input.id.slice(0, 24),
    `code${input.id}`.slice(0, 28),
    input.balance ?? 0,
    input.verified ?? 1,
    createdAt,
    now,
  ).run()
}

async function insertReferral(id: string, referrerId: string, referredId: string, createdAt: number): Promise<void> {
  await db.prepare(
    `INSERT INTO freellm_referrals (id, referrer_id, referred_id, status, created_at)
     VALUES (?, ?, ?, 'waiting', ?)`,
  ).bind(id, referrerId, referredId, createdAt).run()
}

async function balanceOf(userId: string): Promise<number> {
  const row = await db.prepare('SELECT balance_credits FROM freellm_users WHERE id = ?')
    .bind(userId).first<{ balance_credits: number }>()
  return row?.balance_credits ?? 0
}

async function signIn(email: string): Promise<string> {
  return signJWT({
    sub: `sub-${email}`,
    email,
    name: 'Referral Tester',
    picture: '',
    app: 'freellm',
    scope: 'freellm',
    email_verified: true,
  }, env as unknown as Parameters<typeof signJWT>[1])
}

test('referral milestones are additive, sum to the advertised reward, and use tenure not streak', () => {
  assert.equal(
    REFERRAL_MILESTONES.reduce((sum, milestone) => sum + milestone.referrer, 0),
    REFERRAL_REWARD,
  )
  assert.equal(
    REFERRAL_MILESTONES.reduce((sum, milestone) => sum + milestone.referred, 0),
    REFERRAL_REWARD,
  )
  assert.deepEqual(REFERRAL_MILESTONES.map((milestone) => milestone.type), [
    'signup', 'day1_checkin', 'tenure_7', 'tokens_200k',
  ])
  const tenure = REFERRAL_MILESTONES.find((milestone) => milestone.type === 'tenure_7')
  assert.ok(tenure)
  assert.doesNotMatch(tenure.label, /streak/i, 'tenure milestone is account age, not a check-in streak')
  assert.equal(REFERRAL_TENURE_DAYS, 7)
  assert.equal(REFERRAL_TOKENS, 200_000)
})

test('referrals pay milestones cumulatively as each condition is reached', async () => {
  const now = Date.now()
  const referrer = 'ref_owner_stage'
  const referred = 'ref_friend_stage'
  await insertUser({ id: referrer, email: 'ref-owner-stage@example.com', createdAt: now })
  await insertUser({ id: referred, email: 'ref-friend-stage@example.com', createdAt: now })
  await insertReferral('ref_stage_row', referrer, referred, now)

  assert.equal(await qualifyReferrals(db, referrer), 1, 'verified signup pays the first milestone')
  assert.equal(await balanceOf(referrer), 50_000)
  assert.equal(await balanceOf(referred), 50_000)

  // First check-in (even with a stored date that differs from the row timestamp)
  await db.prepare(
    `INSERT INTO freellm_checkins (user_id, checkin_date, streak, reward, created_at)
     VALUES (?, '2026-12-24', 1, 50000, ?)`,
  ).bind(referred, now + 1000).run()
  assert.equal(await qualifyReferrals(db, referrer), 1, 'first check-in pays day1_checkin')
  assert.equal(await balanceOf(referrer), 75_000)

  await db.prepare('UPDATE freellm_users SET created_at = ? WHERE id = ?')
    .bind(now - (REFERRAL_TENURE_DAYS * 86_400_000) - 1000, referred).run()
  assert.equal(await qualifyReferrals(db, referrer), 1, 'account age pays tenure_7')
  assert.equal(await balanceOf(referrer), 275_000)
  const waiting = await db.prepare('SELECT status FROM freellm_referrals WHERE id = ?')
    .bind('ref_stage_row').first<{ status: string }>()
  assert.equal(waiting?.status, 'waiting', 'partial milestones do not mark the referral fully paid')

  await db.prepare(
    `INSERT INTO freellm_usage_events
     (id, request_id, user_id, model, provider, source, input_tokens, output_tokens,
      total_tokens, credits_charged, status, key_mode, latency_ms, created_at)
     VALUES ('evt_stage', 'req_stage', ?, ?, 'p', 'reported', 100000, 100000, ?, ?, 'completed', 'pool', 10, ?)`,
  ).bind(referred, testModel.slug, REFERRAL_TOKENS, REFERRAL_TOKENS, now).run()
  assert.equal(await qualifyReferrals(db, referrer), 1, '200k Pool tokens pays the final milestone')
  assert.equal(await balanceOf(referrer), 500_000)
  assert.equal(await balanceOf(referred), 500_000)

  const paid = await db.prepare(
    `SELECT milestone_type, referrer_reward, referred_reward, paid_at
     FROM freellm_referral_milestones WHERE referral_id = ? ORDER BY milestone_type`,
  ).bind('ref_stage_row').all<{ milestone_type: string; referrer_reward: number; referred_reward: number; paid_at: number | null }>()
  assert.equal(paid.results.length, 4)
  assert.equal(paid.results.reduce((sum, row) => sum + row.referrer_reward, 0), REFERRAL_REWARD)
  assert.ok(paid.results.every((row) => row.paid_at !== null))

  const row = await db.prepare('SELECT status, reward, paid_at FROM freellm_referrals WHERE id = ?')
    .bind('ref_stage_row').first<{ status: string; reward: number | null; paid_at: number | null }>()
  assert.equal(row?.status, 'paid')
  assert.equal(row?.reward, REFERRAL_REWARD)
  assert.ok(row?.paid_at)

  const replay = await qualifyReferrals(db, referrer)
  assert.equal(replay, 0, 'already-paid milestones are never paid twice')
  assert.equal(await balanceOf(referrer), 500_000)
})

test('unverified referred accounts never unlock paid milestones', async () => {
  const now = Date.now()
  const referrer = 'ref_owner_unverified'
  const referred = 'ref_friend_unverified'
  await insertUser({ id: referrer, email: 'ref-owner-unverified@example.com' })
  await insertUser({
    id: referred,
    email: 'ref-friend-unverified@example.com',
    createdAt: now - (REFERRAL_TENURE_DAYS + 2) * 86_400_000,
    verified: 0,
  })
  await insertReferral('ref_unverified_row', referrer, referred, now - (REFERRAL_TENURE_DAYS + 2) * 86_400_000)
  await db.prepare(
    `INSERT INTO freellm_checkins (user_id, checkin_date, streak, reward, created_at)
     VALUES (?, '2026-12-25', 1, 50000, ?)`,
  ).bind(referred, now).run()
  await db.prepare(
    `INSERT INTO freellm_usage_events
     (id, request_id, user_id, model, provider, source, total_tokens, credits_charged,
      status, key_mode, latency_ms, created_at)
     VALUES ('evt_unverified', 'req_unverified', ?, ?, 'p', 'reported', ?, ?, 'completed', 'pool', 10, ?)`,
  ).bind(referred, testModel.slug, REFERRAL_TOKENS, REFERRAL_TOKENS, now).run()

  assert.equal(await qualifyReferrals(db, referrer), 0)
  assert.equal(await balanceOf(referrer), 0)
  assert.equal(await balanceOf(referred), 0)
  const milestones = await db.prepare(
    'SELECT COUNT(*) AS n FROM freellm_referral_milestones WHERE referral_id = ?',
  ).bind('ref_unverified_row').first<{ n: number }>()
  assert.equal(milestones?.n, 0)
})


test('earn and referrals APIs expose partial milestone breakdown and real total_earned', async () => {
  const now = Date.now()
  const referrer = 'ref_api_owner'
  const referred = 'ref_api_friend'
  const referrerEmail = 'ref-api-owner@example.com'
  await insertUser({ id: referrer, email: referrerEmail })
  await insertUser({ id: referred, email: 'ref-api-friend@example.com' })
  await insertReferral('ref_api_row', referrer, referred, now)
  await db.prepare(
    `INSERT INTO freellm_checkins (user_id, checkin_date, streak, reward, created_at)
     VALUES (?, '2026-12-25', 1, 50000, ?)`,
  ).bind(referred, now).run()

  // signup (50k) + first check-in (25k): 75k earned, not fully qualified yet.
  assert.equal(await qualifyReferrals(db, referrer), 2)
  const jwt = await signIn(referrerEmail)

  const earnResponse = await economyRoutes.request(
    '/api/earn',
    { headers: { Authorization: `Bearer ${jwt}` } },
    env,
  )
  assert.equal(earnResponse.status, 200)
  const earn = await earnResponse.json() as {
    referral: {
      qualified: number
      pending: number
      total_earned: number
      reward: number
      milestones: Array<{ type: string; referrer_reward: number; referred_reward: number }>
      rows: Array<{
        username: string
        earned: number
        progress_pct: number
        milestones: Array<{ type: string; paid: boolean; referrer_reward: number }>
      }>
    }
  }
  assert.equal(earn.referral.qualified, 0)
  assert.equal(earn.referral.pending, 1)
  assert.equal(earn.referral.total_earned, 75_000, 'partial milestone earnings are included')
  assert.equal(earn.referral.reward, REFERRAL_REWARD)
  assert.equal(earn.referral.milestones.length, 4)
  assert.equal(earn.referral.rows.length, 1)
  const row = earn.referral.rows[0]
  assert.equal(row.username, referred)
  assert.equal(row.earned, 75_000)
  assert.equal(row.progress_pct, 15)
  const paidTypes = row.milestones.filter((milestone) => milestone.paid).map((milestone) => milestone.type)
  assert.deepEqual(paidTypes, ['signup', 'day1_checkin'])
  assert.equal(row.milestones.find((milestone) => milestone.type === 'tenure_7')?.paid, false)

  const referralsResponse = await economyRoutes.request(
    '/api/referrals',
    { headers: { Authorization: `Bearer ${jwt}` } },
    env,
  )
  assert.equal(referralsResponse.status, 200)
  const referrals = await referralsResponse.json() as {
    code: string
    link: string
    reward: number
    milestone: { tenure_days: number; tokens: number }
    milestones: Array<{ type: string; referrer_reward: number; referred_reward: number }>
    qualified: number
    pending: number
    total_earned: number
  }
  assert.equal(referrals.reward, REFERRAL_REWARD)
  assert.deepEqual(referrals.milestone, { tenure_days: 7, tokens: 200_000 })
  assert.equal(referrals.milestones.length, 4)
  assert.deepEqual(referrals.milestones.map((milestone) => milestone.referrer_reward), [
    50_000, 25_000, 200_000, 225_000,
  ])
  assert.equal(referrals.qualified, 0)
  assert.equal(referrals.pending, 1)
  assert.equal(referrals.total_earned, 75_000)
  assert.ok(referrals.link.endsWith(`/r/${referrals.code}`))
})

test('referral UI copy describes the milestone total instead of an OR condition or streak', () => {
  const files = [
    './src/pages/Landing.tsx',
    './src/pages/ReferralLanding.tsx',
    './src/pages/Login.tsx',
    './src/pages/Earn.tsx',
    './src/components/EarnOnboarding.tsx',
    './src/components/InviteComposer.tsx',
  ]
  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    assert.ok(
      !/7-day streak\s+or\s+200k/i.test(source) && !/7 days\s+or\s+200K/i.test(source),
      `${file} must not claim an OR between 7-day streak and 200k tokens`,
    )
  }
  const earn = readFileSync('./src/pages/Earn.tsx', 'utf8')
  assert.ok(earn.includes('first check-in'), 'Earn lists the first check-in milestone')
  assert.ok(earn.includes('up to'), 'Earn frames 500k as the milestone total')
  const onboarding = readFileSync('./src/components/EarnOnboarding.tsx', 'utf8')
  assert.ok(onboarding.includes('up to 500,000'), 'onboarding frames 500k as the milestone total')
})
