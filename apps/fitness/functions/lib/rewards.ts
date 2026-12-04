// Reward scrip helpers: read balance, grant earn, redeem for AI days.
// Tokens are non-transferable scrip. Redemption extends the member's
// entitlement tier via the existing fitness_entitlements engine.

import { newId } from './crypto'
import type { Bindings } from './types'

export const DAY_MS = 24 * 60 * 60 * 1000

export async function rewardConfig(env: Bindings, key: string, fallback: number): Promise<number> {
  const row = await env.DB.prepare('SELECT value FROM fitness_reward_config WHERE key = ?')
    .bind(key)
    .first<{ value: number }>()
  return row?.value ?? fallback
}

export async function getRewardBalance(env: Bindings, userId: string): Promise<number> {
  const row = await env.DB.prepare('SELECT balance FROM fitness_reward_balances WHERE user_id = ?')
    .bind(userId)
    .first<{ balance: number }>()
  return row?.balance ?? 0
}

async function upsertRewardBalance(
  env: Bindings,
  userId: string,
  delta: number,
): Promise<number> {
  const now = Date.now()
  const res = await env.DB.prepare(
    'UPDATE fitness_reward_balances SET balance = balance + ?, updated_at = ? WHERE user_id = ?',
  )
    .bind(delta, now, userId)
    .run()
  if (res.meta.changes === 0) {
    // First entry for this user — INSERT the starting balance.
    await env.DB.prepare(
      'INSERT INTO fitness_reward_balances (user_id, balance, updated_at) VALUES (?, ?, ?)',
    )
      .bind(userId, delta, now)
      .run()
    return delta
  }
  return (await getRewardBalance(env, userId)) ?? 0
}

export async function appendRewardLedger(
  env: Bindings,
  userId: string,
  kind: 'ad' | 'task' | 'grant' | 'redeem' | 'expire',
  delta: number,
  refType: string | null,
  refId: string | null,
  note: string | null,
): Promise<number> {
  const balanceAfter = await upsertRewardBalance(env, userId, delta)
  const now = Date.now()
  await env.DB.prepare(
    `INSERT INTO fitness_reward_ledger
       (id, user_id, kind, delta, balance_after, ref_type, ref_id, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(newId(), userId, kind, delta, balanceAfter, refType ?? null, refId ?? null, note ?? null, now)
    .run()
  return balanceAfter
}

/**
 * Redeem scrip tokens for `days` AI-support days, spending from the reward
 * balance and extending entitlement to tier 'plus' (AI tools unlocked).
 * Atomic on the balance row; a concurrent double-spend cannot both win.
 */
export async function redeemAIDays(
  env: Bindings,
  userId: string,
  days: number,
): Promise<{ newBalance: number; entitlementUpdated: boolean }> {
  const cost = days * (await rewardConfig(env, 'tokens_per_ai_day', 20))
  const now = Date.now()

  const spend = await env.DB.prepare(
    `UPDATE fitness_reward_balances
     SET balance = balance - ?, updated_at = ?
     WHERE user_id = ? AND balance >= ?
     RETURNING balance`,
  )
    .bind(cost, now, userId, cost)
    .first<{ balance: number }>()
  if (!spend) throw new Error('insufficient_balance')

  const newBalance = spend.balance
  const existing = await env.DB.prepare(
    'SELECT ends_at FROM fitness_entitlements WHERE user_id = ?',
  )
    .bind(userId)
    .first<{ ends_at: number | null }>()
  const effectiveNow = existing?.ends_at ? Math.max(now, existing.ends_at) : now
  const newEndsAt = effectiveNow + days * DAY_MS

  await env.DB.prepare(
    `INSERT INTO fitness_entitlements
       (user_id, tier, status, ends_at, granted_by, note, created_at, updated_at)
     VALUES (?, 'plus', 'active', ?, NULL, 'reward-redeemed', ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       tier = excluded.tier,
       status = excluded.status,
       ends_at = excluded.ends_at,
       note = excluded.note,
       updated_at = excluded.updated_at`,
  )
    .bind(userId, newEndsAt, now, now)
    .run()

  await env.DB.prepare(
    `INSERT INTO fitness_reward_ledger
       (id, user_id, kind, delta, balance_after, ref_type, ref_id, note, created_at)
     VALUES (?, ?, 'redeem', ?, ?, 'entitlement', ?, ?, ?)`,
  )
    .bind(newId(), userId, -cost, newBalance, `${days}d AI support`, `${newEndsAt}`, now)
    .run()

  return { newBalance, entitlementUpdated: true }
}
