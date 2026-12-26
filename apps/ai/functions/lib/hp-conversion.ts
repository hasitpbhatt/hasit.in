import { aiCreditsForHp } from '../../../../src/lib/hp.ts'

export type HpRedemptionRow = {
  id: string
  wallet_id: string
  ai_user_id: string
  idempotency_key: string
  hp_amount: number
  ai_credits: number
  status: 'pending' | 'completed'
  created_at: number
  completed_at: number | null
}

export type HpConversionInput = {
  walletId: string
  aiUserId: string
  idempotencyKey: string
  hpAmount: number
  aiCredits: number
  creditsPerHp: number
  now?: number
}

export type HpConversionResult =
  | {
      ok: true
      redemptionId: string
      hpAmount: number
      aiCredits: number
      hpBalance: number
      aiBalance: number
      alreadyRedeemed: boolean
    }
  | { ok: false; reason: 'insufficient_hp' | 'conflict' | 'in_progress' | 'wallet_conflict'; hpBalance: number }

async function redemptionForKey(
  db: D1Database,
  walletId: string,
  idempotencyKey: string,
): Promise<HpRedemptionRow | null> {
  return db
    .prepare('SELECT * FROM hasit_hp_redemptions WHERE wallet_id = ? AND idempotency_key = ?')
    .bind(walletId, idempotencyKey)
    .first<HpRedemptionRow>()
}

async function walletState(
  db: D1Database,
  walletId: string,
): Promise<{ balanceHp: number; operationGuard: string | null } | null> {
  const row = await db
    .prepare('SELECT balance_hp, operation_guard FROM hasit_hp_wallets WHERE id = ?')
    .bind(walletId)
    .first<{ balance_hp: number; operation_guard: string | null }>()
  return row ? { balanceHp: Number(row.balance_hp), operationGuard: row.operation_guard } : null
}

async function hpBalance(db: D1Database, walletId: string): Promise<number> {
  return (await walletState(db, walletId))?.balanceHp ?? 0
}

async function walletHasConflict(db: D1Database, walletId: string, aiUserId: string): Promise<boolean> {
  const [link, redemption] = await Promise.all([
    db.prepare(
      'SELECT 1 AS found FROM hasit_hp_wallet_links WHERE wallet_id = ? AND ai_user_id != ? LIMIT 1',
    ).bind(walletId, aiUserId).first<{ found: number }>(),
    db.prepare(
      'SELECT 1 AS found FROM hasit_hp_redemptions WHERE wallet_id = ? AND ai_user_id != ? LIMIT 1',
    ).bind(walletId, aiUserId).first<{ found: number }>(),
  ])
  return Boolean(link || redemption)
}

async function aiBalance(db: D1Database, aiUserId: string): Promise<number> {
  const row = await db
    .prepare('SELECT balance_credits FROM freellm_users WHERE id = ?')
    .bind(aiUserId)
    .first<{ balance_credits: number }>()
  return Number(row?.balance_credits ?? 0)
}

function sameRequest(row: HpRedemptionRow, input: HpConversionInput): boolean {
  return row.ai_user_id === input.aiUserId
    && Number(row.hp_amount) === input.hpAmount
    && Number(row.ai_credits) === input.aiCredits
}

function completedResult(
  row: HpRedemptionRow,
  hpBalance: number,
  aiBalance: number,
  alreadyRedeemed: boolean,
): HpConversionResult {
  return {
    ok: true,
    redemptionId: row.id,
    hpAmount: Number(row.hp_amount),
    aiCredits: Number(row.ai_credits),
    hpBalance,
    aiBalance,
    alreadyRedeemed,
  }
}

function uniqueConstraint(error: unknown): boolean {
  return error instanceof Error
    && (error.message.includes('UNIQUE constraint failed: hasit_hp_redemptions')
      || error.message.includes('UNIQUE constraint failed: freellm_credit_ledger'))
}

/**
 * Atomically convert HP into the authenticated AI user's global credits.
 *
 * The pending row is the idempotency reservation. The wallet update is guarded
 * by both sufficient HP and `operation_guard IS NOT this redemption`; the AI
 * credit and HP audit rows are conditioned on that exact debit. If any later
 * statement fails, D1 rolls the batch back. A pending row left by an
 * insufficient-balance attempt can be retried with the same key.
 */
export async function redeemHpForAiCredits(
  db: D1Database,
  input: HpConversionInput,
): Promise<HpConversionResult> {
  // Validate here as well as at the route boundary so direct callers cannot
  // create an unsafe or zero-value ledger entry.
  if (aiCreditsForHp(input.hpAmount, input.creditsPerHp) !== input.aiCredits) {
    return { ok: false, reason: 'conflict', hpBalance: await hpBalance(db, input.walletId) }
  }

  const existing = await redemptionForKey(db, input.walletId, input.idempotencyKey)
  if (existing && !sameRequest(existing, input)) {
    return { ok: false, reason: 'conflict', hpBalance: await hpBalance(db, input.walletId) }
  }
  if (existing?.status === 'completed') {
    return completedResult(
      existing,
      await hpBalance(db, input.walletId),
      await aiBalance(db, input.aiUserId),
      true,
    )
  }
  if (existing && existing.status !== 'pending') {
    return { ok: false, reason: 'in_progress', hpBalance: await hpBalance(db, input.walletId) }
  }

  const state = await walletState(db, input.walletId)
  if (!state) return { ok: false, reason: 'insufficient_hp', hpBalance: 0 }
  const expectedOperationGuard = state.operationGuard
  const redemptionId = existing?.id ?? crypto.randomUUID()
  const now = input.now ?? Date.now()
  const aiLedgerId = `hp_credit:${redemptionId}`
  const hpLedgerRef = `ai_conversion:${redemptionId}`
  const hpLedgerId = `hp:${hpLedgerRef}`
  const meta = JSON.stringify({ source: 'hasit_hp', redemption_id: redemptionId, hp_amount: input.hpAmount })

  const statements = [
    // Reservation / race gate. OR IGNORE lets a concurrent retry reach the
    // post-batch receipt lookup instead of minting a second operation.
    db.prepare(
      `INSERT OR IGNORE INTO hasit_hp_redemptions
        (id, wallet_id, ai_user_id, idempotency_key, hp_amount, ai_credits, status, created_at)
       SELECT ?, ?, ?, ?, ?, ?, 'pending', ?
       WHERE NOT EXISTS (
         SELECT 1 FROM hasit_hp_wallet_links l
          WHERE l.wallet_id = ? AND l.ai_user_id != ?
       ) AND NOT EXISTS (
         SELECT 1 FROM hasit_hp_redemptions r
          WHERE r.wallet_id = ? AND r.ai_user_id != ?
       )`,
    ).bind(
      redemptionId, input.walletId, input.aiUserId, input.idempotencyKey,
      input.hpAmount, input.aiCredits, now,
      input.walletId, input.aiUserId, input.walletId, input.aiUserId,
    ),
    // Debit only while this exact pending operation owns the wallet guard.
    db.prepare(
      `UPDATE hasit_hp_wallets
          SET balance_hp = balance_hp - ?, operation_guard = ?, updated_at = ?
        WHERE id = ? AND balance_hp >= ? AND operation_guard IS ?
          AND EXISTS (
            SELECT 1 FROM hasit_hp_redemptions
             WHERE id = ? AND wallet_id = ? AND ai_user_id = ? AND status = 'pending'
          )
          AND NOT EXISTS (
            SELECT 1 FROM hasit_hp_wallet_links l
             WHERE l.wallet_id = ? AND l.ai_user_id != ?
          )
          AND NOT EXISTS (
            SELECT 1 FROM hasit_hp_redemptions r
             WHERE r.wallet_id = ? AND r.ai_user_id != ?
          )`,
    ).bind(
      input.hpAmount, redemptionId, now, input.walletId, input.hpAmount, expectedOperationGuard,
      redemptionId, input.walletId, input.aiUserId,
      input.walletId, input.aiUserId, input.walletId, input.aiUserId,
    ),
    // The AI balance update is conditioned on the wallet guard just written.
    db.prepare(
      `UPDATE freellm_users
          SET balance_credits = balance_credits + ?, updated_at = ?
        WHERE id = ? AND EXISTS (
          SELECT 1 FROM hasit_hp_redemptions r
          JOIN hasit_hp_wallets w ON w.id = r.wallet_id
          WHERE r.id = ? AND r.status = 'pending' AND r.ai_user_id = ?
            AND w.operation_guard = ?
        )`,
    ).bind(input.aiCredits, now, input.aiUserId, redemptionId, input.aiUserId, redemptionId),
    // This plain INSERT is intentional: if the AI user disappeared, its FK
    // rejects the batch and rolls back the HP debit instead of stranding it.
    db.prepare(
      `INSERT INTO freellm_credit_ledger (id, user_id, delta, reason, meta, created_at)
       SELECT ?, ?, ?, 'hp_conversion', ?, ?
       WHERE EXISTS (
         SELECT 1 FROM hasit_hp_redemptions r
         JOIN hasit_hp_wallets w ON w.id = r.wallet_id
         WHERE r.id = ? AND r.status = 'pending' AND r.ai_user_id = ?
           AND w.operation_guard = ?
       )`,
    ).bind(aiLedgerId, input.aiUserId, input.aiCredits, meta, now, redemptionId, input.aiUserId, redemptionId),
    db.prepare(
      `UPDATE hasit_hp_redemptions
          SET status = 'completed', completed_at = ?
        WHERE id = ? AND status = 'pending' AND EXISTS (
          SELECT 1 FROM freellm_credit_ledger WHERE id = ? AND user_id = ?
        ) AND EXISTS (
          SELECT 1 FROM hasit_hp_wallets WHERE id = ? AND operation_guard = ?
        )`,
    ).bind(now, redemptionId, aiLedgerId, input.aiUserId, input.walletId, redemptionId),
    db.prepare(
      `INSERT INTO hasit_hp_ledger
        (id, wallet_id, delta, reason, ref, meta, applied_at, created_at)
       SELECT ?, ?, ?, 'ai_conversion', ?, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM hasit_hp_redemptions
          WHERE id = ? AND wallet_id = ? AND status = 'completed'
       )`,
    ).bind(
      hpLedgerId, input.walletId, -input.hpAmount, hpLedgerRef, meta, now, now,
      redemptionId, input.walletId,
    ),
  ]

  try {
    await db.batch(statements)
  } catch (error) {
    // A concurrent request may have won the same idempotency key. Return its
    // completed receipt when it is the same operation; never retry the debit
    // blindly after a database error.
    if (uniqueConstraint(error)) {
      const concurrent = await redemptionForKey(db, input.walletId, input.idempotencyKey)
      if (concurrent && sameRequest(concurrent, input) && concurrent.status === 'completed') {
        return completedResult(
          concurrent,
          await hpBalance(db, input.walletId),
          await aiBalance(db, input.aiUserId),
          true,
        )
      }
      if (concurrent) return { ok: false, reason: 'in_progress', hpBalance: await hpBalance(db, input.walletId) }
    }
    throw error
  }

  const completed = await redemptionForKey(db, input.walletId, input.idempotencyKey)
  if (completed?.status === 'completed' && sameRequest(completed, input)) {
    return completedResult(
      completed,
      await hpBalance(db, input.walletId),
      await aiBalance(db, input.aiUserId),
      completed.id !== redemptionId,
    )
  }
  if (completed && !sameRequest(completed, input)) {
    return { ok: false, reason: 'conflict', hpBalance: await hpBalance(db, input.walletId) }
  }
  if (await walletHasConflict(db, input.walletId, input.aiUserId)) {
    // A losing race can leave a pending reservation even though its debit was
    // rejected. Remove only that invalid pending row; never delete a valid
    // pending operation or a completed receipt.
    if (completed?.status === 'pending' && sameRequest(completed, input)) {
      await db.prepare(
        `DELETE FROM hasit_hp_redemptions
         WHERE id = ? AND status = 'pending' AND ai_user_id = ?
           AND (
             EXISTS (SELECT 1 FROM hasit_hp_wallet_links l
                      WHERE l.wallet_id = ? AND l.ai_user_id != ?)
             OR EXISTS (SELECT 1 FROM hasit_hp_redemptions r
                         WHERE r.wallet_id = ? AND r.ai_user_id != ? AND r.status = 'completed')
           )`,
      ).bind(
        completed.id, input.aiUserId,
        input.walletId, input.aiUserId, input.walletId, input.aiUserId,
      ).run()
    }
    return { ok: false, reason: 'wallet_conflict', hpBalance: await hpBalance(db, input.walletId) }
  }
  if (completed && completed.status !== 'pending') {
    return { ok: false, reason: 'in_progress', hpBalance: await hpBalance(db, input.walletId) }
  }

  const balance = await hpBalance(db, input.walletId)
  return {
    ok: false,
    reason: balance < input.hpAmount ? 'insufficient_hp' : 'in_progress',
    hpBalance: balance,
  }
}
