export type HpActivityEvent = {
  id: string
  type: 'trx_claim' | 'fitness_reward' | 'adjustment' | 'conversion'
  status: 'submitted' | 'applied' | 'pending' | 'completed'
  created_at: number
  completed_at: number | null
  hp_amount: number
  ai_credits?: number
  reward_units?: number
  payout_id?: string
  payout_confirmation?: 'not_tracked'
}

export type HpActivity = {
  wallet: boolean
  hp_balance: number
  events: HpActivityEvent[]
}

type LedgerRow = {
  id: string
  reason: string
  delta: number
  meta: string | null
  created_at: number
}

type RedemptionRow = {
  id: string
  status: 'pending' | 'completed'
  hp_amount: number
  ai_credits: number
  created_at: number
  completed_at: number | null
}

function metadata(value: string | null): Record<string, unknown> {
  if (!value) return {}
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
  } catch {
    return {}
  }
}

function optionalPositiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined
}

/** Build a read-only timeline from the existing HP audit rows. */
export async function getHpActivity(
  db: D1Database,
  wallet: { id: string; balanceHp: number } | null,
): Promise<HpActivity> {
  if (!wallet) return { wallet: false, hp_balance: 0, events: [] }

  const [ledgerResult, redemptionResult] = await Promise.all([
    db.prepare(
      `SELECT id, reason, delta, meta, created_at
       FROM hasit_hp_ledger
       WHERE wallet_id = ?
       ORDER BY created_at DESC
       LIMIT 50`,
    ).bind(wallet.id).all<LedgerRow>(),
    db.prepare(
      `SELECT id, status, hp_amount, ai_credits, created_at, completed_at
       FROM hasit_hp_redemptions
       WHERE wallet_id = ?
       ORDER BY created_at DESC
       LIMIT 50`,
    ).bind(wallet.id).all<RedemptionRow>(),
  ])

  const events: HpActivityEvent[] = []
  for (const row of ledgerResult.results) {
    // A redemption already represents both sides of a conversion. Including
    // its negative ledger row as well would duplicate the timeline event.
    if (row.reason === 'ai_conversion') continue
    const meta = metadata(row.meta)
    const type = row.reason === 'trx_claim'
      ? 'trx_claim'
      : row.reason === 'fitness_reward' ? 'fitness_reward' : 'adjustment'
    const rewardUnits = optionalPositiveInteger(meta.reward_units)
    const payoutId = typeof meta.payout_id === 'string' || typeof meta.payout_id === 'number'
      ? String(meta.payout_id)
      : undefined
    events.push({
      id: row.id,
      type,
      status: type === 'trx_claim' ? 'submitted' : 'applied',
      created_at: Number(row.created_at),
      completed_at: null,
      hp_amount: Number(row.delta),
      ...(rewardUnits !== undefined ? { reward_units: rewardUnits } : {}),
      ...(payoutId !== undefined ? { payout_id: payoutId } : {}),
      ...(type === 'trx_claim' ? { payout_confirmation: 'not_tracked' as const } : {}),
    })
  }

  for (const row of redemptionResult.results) {
    events.push({
      id: row.id,
      type: 'conversion',
      status: row.status,
      created_at: Number(row.created_at),
      completed_at: row.completed_at == null ? null : Number(row.completed_at),
      hp_amount: Number(row.hp_amount),
      ai_credits: Number(row.ai_credits),
    })
  }

  events.sort((left, right) => right.created_at - left.created_at || left.id.localeCompare(right.id))
  return { wallet: true, hp_balance: wallet.balanceHp, events: events.slice(0, 20) }
}
