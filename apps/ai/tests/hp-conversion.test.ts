import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { D1Database } from '@cloudflare/workers-types'
import hpRoutes from '../functions/routes/hp'
import type { Bindings } from '../functions/lib/types'
import { signJWT } from '../../../src/lib/auth/jwt'
import { creditHpWallet, ensureHpWallet, HP_WALLET_COOKIE, type HpWallet } from '../../../src/lib/hp'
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
    {
      sub: 'hp-test-subject', email: 'test@example.com', name: 'Test', picture: '',
      app: 'freellm', scope: 'test', email_verified: true,
    },
    env as unknown as Parameters<typeof signJWT>[1],
  )
  authHeader = `Bearer ${token}`
})

after(async () => {
  if (dispose) await dispose()
})

function cookieFor(wallet: HpWallet): string {
  return `${HP_WALLET_COOKIE}=${wallet.token}`
}

async function walletWithHp(hp: number, reference: string): Promise<HpWallet> {
  const wallet = await ensureHpWallet(db, null)
  if (hp > 0) {
    const result = await creditHpWallet(db, cookieFor(wallet), {
      amount: hp,
      reason: 'trx_claim',
      ref: reference,
    })
    assert.equal(result.applied, true)
  }
  return wallet
}

async function postConversion(wallet: HpWallet, hpAmount: number, key: string): Promise<Response> {
  return hpRoutes.request('/api/hp/convert', {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      Cookie: cookieFor(wallet),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ hp_amount: hpAmount, idempotency_key: key }),
  }, env)
}

async function balances(wallet: HpWallet): Promise<{ hp: number; ai: number }> {
  const hp = await db.prepare('SELECT balance_hp FROM hasit_hp_wallets WHERE id = ?').bind(wallet.id).first<{ balance_hp: number }>()
  const ai = await db.prepare('SELECT balance_credits FROM freellm_users WHERE id = ?').bind('user_test').first<{ balance_credits: number }>()
  return { hp: Number(hp?.balance_hp ?? -1), ai: Number(ai?.balance_credits ?? -1) }
}

test('anonymous HP preview uses the shared wallet without requiring AI auth', async () => {
  const wallet = await walletWithHp(1_000, 'trx_claim:preview')
  const response = await hpRoutes.request('/api/hp/conversion', {
    headers: { Cookie: cookieFor(wallet) },
  }, env)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { wallet: true, hp_balance: 1_000, ai_credits_per_hp: 1 })

  const anonymous = await hpRoutes.request('/api/hp/conversion', {}, env)
  assert.equal(anonymous.status, 200)
  assert.deepEqual(await anonymous.json(), { wallet: false, hp_balance: 0, ai_credits_per_hp: 1 })
})

test('HP conversion debits once, credits AI, and returns the same receipt on retry', async () => {
  await seedUser(db, { balanceCredits: 100 })
  const wallet = await walletWithHp(1_000, 'trx_claim:success')
  const first = await postConversion(wallet, 250, 'success-key-0001')
  assert.equal(first.status, 200)
  const body = await first.json() as {
    hp_balance: number
    ai_balance: number
    already_redeemed: boolean
    redemption: { id: string; hp_amount: number; ai_credits: number }
  }
  assert.equal(body.hp_balance, 750)
  assert.equal(body.ai_balance, 350)
  assert.equal(body.already_redeemed, false)
  assert.equal(body.redemption.hp_amount, 250)
  assert.equal(body.redemption.ai_credits, 250)
  assert.ok(body.redemption.id)
  assert.deepEqual(await balances(wallet), { hp: 750, ai: 350 })

  const retry = await postConversion(wallet, 250, 'success-key-0001')
  assert.equal(retry.status, 200)
  assert.equal((await retry.json() as { already_redeemed: boolean }).already_redeemed, true)
  assert.deepEqual(await balances(wallet), { hp: 750, ai: 350 })
  const ledger = await db.prepare("SELECT delta, reason FROM freellm_credit_ledger WHERE user_id = 'user_test' AND reason = 'hp_conversion'").all()
  assert.equal(ledger.results.length, 1)
  assert.equal(ledger.results[0]?.delta, 250)
})

test('insufficient HP cannot mint credits and a changed retry key cannot hijack a pending request', async () => {
  await seedUser(db, { balanceCredits: 100 })
  const wallet = await walletWithHp(100, 'trx_claim:insufficient')
  const response = await postConversion(wallet, 250, 'pending-key-0001')
  assert.equal(response.status, 409)
  assert.equal((await response.json() as { error: string }).error, 'insufficient_hp')
  assert.deepEqual(await balances(wallet), { hp: 100, ai: 100 })

  const changed = await postConversion(wallet, 50, 'pending-key-0001')
  assert.equal(changed.status, 409)
  assert.equal((await changed.json() as { error: string }).error, 'idempotency_conflict')
  const retry = await postConversion(wallet, 50, 'pending-key-0002')
  assert.equal(retry.status, 200)
  assert.deepEqual(await balances(wallet), { hp: 50, ai: 150 })
})

test('concurrent retries with one key produce exactly one AI credit grant', async () => {
  await seedUser(db, { balanceCredits: 0 })
  const wallet = await walletWithHp(500, 'trx_claim:concurrent')
  const responses = await Promise.all([
    postConversion(wallet, 250, 'concurrent-key-001'),
    postConversion(wallet, 250, 'concurrent-key-001'),
  ])
  assert.ok(responses.every((response) => response.status === 200 || response.status === 409))
  assert.deepEqual(await balances(wallet), { hp: 250, ai: 250 })
  const grants = await db.prepare("SELECT COUNT(*) AS n FROM freellm_credit_ledger WHERE user_id = 'user_test' AND reason = 'hp_conversion'").first<{ n: number }>()
  assert.equal(Number(grants?.n ?? -1), 1)
})

test('the forward ledger migration preserves later reward reasons', async () => {
  await seedUser(db, { balanceCredits: 0 })
  await db.prepare(
    "INSERT INTO freellm_credit_ledger (id, user_id, delta, reason, meta, created_at) VALUES ('hp_reason_check', 'user_test', 1, 'weekly_quest', NULL, 1)",
  ).run()
  const row = await db.prepare("SELECT reason FROM freellm_credit_ledger WHERE id = 'hp_reason_check'").first<{ reason: string }>()
  assert.equal(row?.reason, 'weekly_quest')
})

test('HP activity returns wallet-scoped local receipts without inventing payout confirmation', async () => {
  await seedUser(db, { balanceCredits: 100 })
  const wallet = await walletWithHp(1_000, 'trx_claim:activity')
  await walletWithHp(500, 'trx_claim:activity-other-wallet')
  const conversion = await postConversion(wallet, 250, 'activity-key-0001')
  assert.equal(conversion.status, 200)

  const response = await hpRoutes.request('/api/hp/activity', {
    headers: { Cookie: cookieFor(wallet) },
  }, env)
  assert.equal(response.status, 200)
  const body = await response.json() as {
    wallet: boolean
    hp_balance: number
    events: Array<{
      type: string
      status: string
      hp_amount: number
      ai_credits?: number
      payout_confirmation?: string
    }>
  }
  assert.equal(body.wallet, true)
  assert.equal(body.hp_balance, 750)
  assert.equal(body.events.length, 2)
  const claim = body.events.find((event) => event.type === 'trx_claim')
  assert.equal(claim?.hp_amount, 1_000)
  assert.equal(claim?.status, 'submitted')
  assert.equal(claim?.payout_confirmation, 'not_tracked')
  const receipt = body.events.find((event) => event.type === 'conversion')
  assert.equal(receipt?.status, 'completed')
  assert.equal(receipt?.hp_amount, 250)
  assert.equal(receipt?.ai_credits, 250)
  assert.ok(!body.events.some((event) => event.hp_amount === 500))

  const anonymous = await hpRoutes.request('/api/hp/activity', {}, env)
  assert.equal(anonymous.status, 200)
  assert.deepEqual(await anonymous.json(), { wallet: false, hp_balance: 0, events: [] })
})

test('verified users can explicitly link a wallet and retry without duplicating the link', async () => {
  await seedUser(db, { balanceCredits: 100 })
  const wallet = await walletWithHp(100, 'trx_claim:link')
  const link = () => hpRoutes.request('/api/hp/wallet/link', {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      Cookie: cookieFor(wallet),
      'Content-Type': 'application/json',
    },
    body: '{}',
  }, env)

  const first = await link()
  assert.equal(first.status, 200)
  const firstBody = await first.json() as { linked: boolean; wallet_id: string; already_linked: boolean }
  assert.equal(firstBody.linked, true)
  assert.equal(firstBody.wallet_id, wallet.id)
  assert.equal(firstBody.already_linked, false)

  const retry = await link()
  assert.equal(retry.status, 200)
  assert.equal((await retry.json() as { already_linked: boolean }).already_linked, true)
  const row = await db.prepare('SELECT ai_user_id FROM hasit_hp_wallet_links WHERE wallet_id = ?')
    .bind(wallet.id).first<{ ai_user_id: string }>()
  assert.equal(row?.ai_user_id, 'user_test')

  const missingWallet = await hpRoutes.request('/api/hp/wallet/link', {
    method: 'POST',
    headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
    body: '{}',
  }, env)
  assert.equal(missingWallet.status, 400)
  assert.equal((await missingWallet.json() as { error: string }).error, 'wallet_required')
})

test('linked wallets can be recovered and converted without the original cookie', async () => {
  await seedUser(db, { balanceCredits: 100 })
  const wallet = await walletWithHp(500, 'trx_claim:recovery')
  const linked = await hpRoutes.request('/api/hp/wallet/link', {
    method: 'POST',
    headers: { Authorization: authHeader, Cookie: cookieFor(wallet), 'Content-Type': 'application/json' },
    body: '{}',
  }, env)
  assert.equal(linked.status, 200)

  const overview = await hpRoutes.request('/api/hp/wallet', {
    headers: { Authorization: authHeader },
  }, env)
  assert.equal(overview.status, 200)
  const overviewBody = await overview.json() as {
    hp_balance: number
    wallets: Array<{ id: string; balance_hp: number }>
  }
  assert.equal(overviewBody.hp_balance, 500)
  assert.deepEqual(overviewBody.wallets.map((row) => row.id), [wallet.id])
  assert.equal(overviewBody.wallets[0]?.balance_hp, 500)

  const conversion = await hpRoutes.request('/api/hp/convert', {
    method: 'POST',
    headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      hp_amount: 200,
      idempotency_key: 'recovery-key-0001',
      wallet_id: wallet.id,
    }),
  }, env)
  assert.equal(conversion.status, 200)
  const conversionBody = await conversion.json() as { hp_balance: number; ai_balance: number }
  assert.equal(conversionBody.hp_balance, 300)
  assert.equal(conversionBody.ai_balance, 300)

  const activity = await hpRoutes.request(`/api/hp/linked/activity?wallet_id=${encodeURIComponent(wallet.id)}`, {
    headers: { Authorization: authHeader },
  }, env)
  assert.equal(activity.status, 200)
  const activityBody = await activity.json() as { events: Array<{ type: string; hp_amount: number }> }
  assert.ok(activityBody.events.some((event) => event.type === 'conversion' && event.hp_amount === 200))
})

test('two accounts cannot race to convert the same unlinked wallet', async () => {
  await seedUser(db, { balanceCredits: 0 })
  const now = Date.now()
  await db.prepare(
    `INSERT INTO freellm_users
      (id, email, username, password_hash, referral_code, balance_credits, role, email_verified, created_at, updated_at)
     VALUES ('user_race_other', 'race-other@example.com', 'raceother', NULL, 'racecode1', 0, 'user', 1, ?, ?)`,
  ).bind(now, now).run()
  const otherToken = await signJWT({
    sub: 'hp-test-race-other', email: 'race-other@example.com', name: 'Race Other', picture: '',
    app: 'freellm', scope: 'test', email_verified: true,
  }, env as unknown as Parameters<typeof signJWT>[1])
  const wallet = await walletWithHp(500, 'trx_claim:race')
  const request = (token: string, key: string) => hpRoutes.request('/api/hp/convert', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Cookie: cookieFor(wallet),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ hp_amount: 100, idempotency_key: key }),
  }, env)
  const responses = await Promise.all([
    request(authHeader.replace('Bearer ', ''), 'race-key-primary'),
    request(otherToken, 'race-key-other'),
  ])
  assert.equal(responses.filter((response) => response.status === 200).length, 1)
  assert.equal(responses.filter((response) => response.status !== 200).length, 1)
  const hp = await db.prepare('SELECT balance_hp FROM hasit_hp_wallets WHERE id = ?').bind(wallet.id).first<{ balance_hp: number }>()
  assert.equal(Number(hp?.balance_hp), 400)
  const completed = await db.prepare(
    "SELECT COUNT(*) AS n FROM hasit_hp_redemptions WHERE wallet_id = ? AND status = 'completed'",
  ).bind(wallet.id).first<{ n: number }>()
  assert.equal(Number(completed?.n), 1)
})

test('a wallet with another user’s conversion history cannot be reused by a second account', async () => {
  await seedUser(db, { balanceCredits: 100 })
  const wallet = await walletWithHp(500, 'trx_claim:prior-owner')
  const first = await postConversion(wallet, 100, 'prior-owner-key-001')
  assert.equal(first.status, 200)

  const token = await signJWT({
    sub: 'hp-test-other-prior', email: 'other-prior@example.com', name: 'Other', picture: '',
    app: 'freellm', scope: 'test', email_verified: true,
  }, env as unknown as Parameters<typeof signJWT>[1])
  const response = await hpRoutes.request('/api/hp/convert', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Cookie: cookieFor(wallet),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ hp_amount: 50, idempotency_key: 'other-prior-key-001' }),
  }, env)
  assert.equal(response.status, 403)
  assert.equal((await response.json() as { error: string }).error, 'wallet_history_conflict')
  assert.deepEqual(await balances(wallet), { hp: 400, ai: 200 })
})
