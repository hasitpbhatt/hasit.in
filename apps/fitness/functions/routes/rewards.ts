// Reward scrip: balance query, recent ledger, and redemption for AI days.
// Tokens are non-transferable scrip; redemption extends entitlement via
// fitness_entitlements (tier 'plus', AI tools unlocked).

import { Hono } from 'hono'
import { getSession } from '../lib/session'
import { getRewardBalance, rewardConfig, redeemAIDays } from '../lib/rewards'
import type { Bindings } from '../lib/types'

const app = new Hono<{ Bindings: Bindings }>()

const MAX_DAYS = 365
const MIN_DAYS = 1

app.get('/api/fitness/rewards', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)
  const userId = session.userId

  const [balance, tokensPerDay, tokensPerAIDay, recent] = await Promise.all([
    getRewardBalance(c.env, userId),
    rewardConfig(c.env, 'max_earn_per_day', 10),
    rewardConfig(c.env, 'tokens_per_ai_day', 20),
    c.env.DB
      .prepare(
        `SELECT id, kind, delta, balance_after, ref_type, note, created_at
         FROM fitness_reward_ledger
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 50`,
      )
      .bind(userId)
      .all(),
  ])

  return c.json({
    balance,
    config: {
      tokens_per_ai_day: tokensPerAIDay,
      max_earn_per_day: tokensPerDay,
    },
    recent: recent.results,
  })
})

app.post('/api/fitness/rewards/redeem', async (c) => {
  const session = await getSession(c.env.fitness_sessions, c.req.header('cookie') ?? null)
  if (!session) return c.json({ error: 'unauthorized' }, 401)
  const userId = session.userId

  const body = await c.req.json<{ days?: unknown }>().catch(() => null)
  const rawDays = Number(body?.days)

  if (!Number.isInteger(rawDays) || rawDays < MIN_DAYS || rawDays > MAX_DAYS) {
    return c.json(
      { error: 'invalid_days', message: `'days' must be an integer from ${MIN_DAYS} to ${MAX_DAYS}.` },
      400,
    )
  }

  try {
    const { newBalance } = await redeemAIDays(c.env, userId, rawDays)
    return c.json({ ok: true, balance: newBalance })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unknown'
    if (msg === 'insufficient_balance') {
      const balance = await getRewardBalance(c.env, userId)
      const cost = rawDays * (await rewardConfig(c.env, 'tokens_per_ai_day', 20))
      return c.json(
        { error: 'insufficient_balance', message: `Need ${cost} tokens but you have ${balance}.` },
        402,
      )
    }
    console.error('[rewards] redeem failed', err)
    return c.json({ error: 'redeem_failed', message: 'Could not redeem. Try again.' }, 500)
  }
})

export default app
