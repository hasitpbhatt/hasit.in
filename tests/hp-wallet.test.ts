import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import {
  aiCreditsForHp,
  creditHpWallet,
  ensureHpWallet,
  findHpWallet,
  hpAiCreditsPerHp,
  hpForTrxReward,
  hpTrxUnitsPerHp,
  recordTrxHpClaim,
  setHpWalletCookie,
  HP_WALLET_COOKIE,
} from '../src/lib/hp.ts'
import type { Env } from '../src/env'

function statements(sql: string): string[] {
  return sql
    .split('\n')
    .map((line) => line.replace(/\r$/, '').replace(/--.*$/, ''))
    .join('\n')
    .split(';')
    .map((statement) => statement.trim())
    .filter((statement) => statement && !/^PRAGMA\b/i.test(statement))
}

test('HP ratios and cookie scope are explicit and safe', () => {
  assert.equal(hpTrxUnitsPerHp(), 10)
  assert.equal(hpAiCreditsPerHp(), 1)
  assert.equal(hpForTrxReward(12_000), 1_200)
  assert.equal(hpForTrxReward(9), 0)
  assert.equal(aiCreditsForHp(1_200, 1), 1_200)
  assert.equal(aiCreditsForHp(Number.MAX_SAFE_INTEGER, 2), null)
  assert.equal(aiCreditsForHp(Number.MAX_SAFE_INTEGER - 1, 2), null)
  assert.equal(hpForTrxReward(Number.MAX_SAFE_INTEGER, 10), Number(BigInt(Number.MAX_SAFE_INTEGER) / 10n))
  assert.match(setHpWalletCookie('a'.repeat(64), { ENVIRONMENT: 'production' } as Env), /Domain=\.hasit\.in/)
  assert.doesNotMatch(setHpWalletCookie('a'.repeat(64), { ENVIRONMENT: 'development' } as Env), /Domain=/)
})

test('anonymous HP claims persist once and unknown wallet tokens cannot reclaim them', async (t) => {
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: 'export default {}',
    d1Databases: ['DB'],
    compatibilityDate: '2026-05-03',
  }))
  t.after(() => mf.dispose())
  const db = await mf.getD1Database('DB')
  await db.batch([
    db.prepare('CREATE TABLE freellm_users (id TEXT PRIMARY KEY, balance_credits INTEGER NOT NULL DEFAULT 0)'),
    db.prepare(`CREATE TABLE freellm_credit_ledger (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, delta INTEGER NOT NULL,
      reason TEXT NOT NULL, meta TEXT, created_at INTEGER NOT NULL
    )`),
  ])
  const migration = statements(readFileSync(new URL('../migrations/020_shared_hp_wallet.sql', import.meta.url), 'utf8'))
  await db.batch(migration.map((sql) => db.prepare(sql)))
  // The repository runner invokes every root migration on each invocation.
  await db.batch(migration.map((sql) => db.prepare(sql)))

  const wallet = await ensureHpWallet(db, null)
  assert.match(wallet.token, /^[a-f0-9]{64}$/)
  const cookie = `${HP_WALLET_COOKIE}=${wallet.token}`
  assert.equal((await findHpWallet(db, cookie))?.id, wallet.id)
  assert.equal((await findHpWallet(db, `${HP_WALLET_COOKIE}=${'0'.repeat(64)}`)), null)

  const first = await recordTrxHpClaim(db, cookie, 12_000, 'claim-one', { HP_TRX_UNITS_PER_HP: '10' } as Env, { id: 'fp-activity-1' })
  assert.equal(first.hpEarned, 1_200)
  assert.equal(first.applied, true)
  const retry = await recordTrxHpClaim(db, cookie, 12_000, 'claim-one', { HP_TRX_UNITS_PER_HP: '10' } as Env)
  assert.equal(retry.applied, false)
  assert.equal(retry.hpEarned, 0)
  const balance = await db.prepare('SELECT balance_hp FROM hasit_hp_wallets WHERE id = ?').bind(wallet.id).first<{ balance_hp: number }>()
  assert.equal(balance?.balance_hp, 1_200)
  const claimMeta = await db.prepare('SELECT meta FROM hasit_hp_ledger WHERE ref = ?').bind('trx_claim:claim-one').first<{ meta: string }>()
  assert.deepEqual(JSON.parse(claimMeta?.meta ?? '{}'), {
    source: 'trx_faucet',
    reward_units: 12_000,
    payout_id: 'fp-activity-1',
  })

  // A replaced cookie creates a different wallet, but the globally unique claim
  // reference still prevents a second HP award for the same payout.
  const replaced = await ensureHpWallet(db, `${HP_WALLET_COOKIE}=${'0'.repeat(64)}`)
  const replacedResult = await creditHpWallet(db, `${HP_WALLET_COOKIE}=${replaced.token}`, {
    amount: 1_200,
    reason: 'trx_claim',
    ref: 'trx_claim:claim-one',
  })
  assert.equal(replacedResult.applied, false)
  const replacedBalance = await db.prepare('SELECT balance_hp FROM hasit_hp_wallets WHERE id = ?').bind(replaced.id).first<{ balance_hp: number }>()
  assert.equal(replacedBalance?.balance_hp, 0)

  // Recovering a pending reference must not apply a different operation to it.
  const mismatchWallet = await ensureHpWallet(db, null)
  const mismatchCookie = `${HP_WALLET_COOKIE}=${mismatchWallet.token}`
  const mismatchRef = 'trx_claim:mismatch'
  await db.prepare(
    `INSERT INTO hasit_hp_ledger
      (id, wallet_id, delta, reason, ref, meta, applied_at, created_at)
     VALUES (?, ?, 50, 'trx_claim', ?, '{}', NULL, ?)`,
  ).bind(`hp:${mismatchRef}`, mismatchWallet.id, mismatchRef, Date.now()).run()
  const mismatch = await creditHpWallet(db, mismatchCookie, {
    amount: 75,
    reason: 'trx_claim',
    ref: mismatchRef,
  })
  assert.equal(mismatch.applied, false)
  assert.equal(mismatch.hpEarned, 0)
  const mismatchBalance = await db.prepare('SELECT balance_hp FROM hasit_hp_wallets WHERE id = ?').bind(mismatchWallet.id).first<{ balance_hp: number }>()
  assert.equal(mismatchBalance?.balance_hp, 0)
  const mismatchLedger = await db.prepare('SELECT delta FROM hasit_hp_ledger WHERE ref = ?').bind(mismatchRef).first<{ delta: number }>()
  assert.equal(mismatchLedger?.delta, 50)
})

test('HP bookkeeping stays after the established claim and referral payouts', () => {
  const source = readFileSync(new URL('../src/apps/trx/routes/claim.ts', import.meta.url), 'utf8')
  const payout = source.indexOf('await faucetpay.sendCoins')
  const referral = source.indexOf('await faucetpay.sendReferralEarnings')
  const hp = source.indexOf('hpClaim = await recordTrxHpClaim')
  assert.ok(payout >= 0 && referral > payout && hp > referral)
})
