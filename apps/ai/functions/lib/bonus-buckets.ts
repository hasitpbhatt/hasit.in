// Expiring bonus credits (daily check-in and game rewards).
//
// Each reward writes a bucket row with a 7-day expiry AND adds the same amount
// to freellm_users.balance_credits, in one batch. Spend draws buckets oldest
// expiry first and decrements `remaining`; the expiry sweep claws back only the
// unspent `remaining` of expired buckets. Credits that did not come from a
// bucket (signup, purchases, admin, tasks, quests) never expire here.

import { newId } from './crypto'

export const BONUS_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** Statement that records an already-credited reward as an expiring bucket. */
export function bonusBucketStatement(
  db: D1Database,
  params: { userId: string; credits: number; source: string; timestamp: number },
): D1PreparedStatement | null {
  if (!(params.credits > 0)) return null
  return db
    .prepare(
      `INSERT INTO freellm_bonus_buckets (id, user_id, source, remaining, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(newId(), params.userId, params.source, params.credits, params.timestamp + BONUS_TTL_MS, params.timestamp)
}

/** Statements that credit an expiring bonus. Empty when credits <= 0. */
export function bonusCreditStatements(
  db: D1Database,
  params: { userId: string; credits: number; source: string; timestamp: number },
): D1PreparedStatement[] {
  const bucket = bonusBucketStatement(db, params)
  if (!bucket) return []
  return [
    bucket,
    db
      .prepare('UPDATE freellm_users SET balance_credits = balance_credits + ?, updated_at = ? WHERE id = ?')
      .bind(params.credits, params.timestamp, params.userId),
  ]
}

/**
 * Bucket statement for the atomic check-in batch: the inserted check-in row is
 * the source of truth for the reward, so the bucket always matches the exact
 * reward the adjacent ledger and balance statements paid (even under races).
 */
export function bonusBucketForCheckinStatement(
  db: D1Database,
  params: { userId: string; checkinDate: string; source: string; timestamp: number },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO freellm_bonus_buckets (id, user_id, source, remaining, expires_at, created_at)
       SELECT ?, user_id, ?, reward, ?, created_at
         FROM freellm_checkins
        WHERE user_id = ? AND checkin_date = ? AND created_at = ? AND reward > 0`,
    )
    .bind(
      newId(),
      params.source,
      params.timestamp + BONUS_TTL_MS,
      params.userId,
      params.checkinDate,
      params.timestamp,
    )
}

type LiveBucket = { id: string; remaining: number }

/** Sum of live (unexpired, unspent) bonus credits for a user. */
export async function liveBonusCredits(db: D1Database, userId: string, nowMs = Date.now()): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(remaining), 0) AS total FROM freellm_bonus_buckets
       WHERE user_id = ? AND expired_at IS NULL AND expires_at > ? AND remaining > 0`,
    )
    .bind(userId, nowMs)
    .first<{ total: number }>()
  return Number(row?.total ?? 0)
}

/**
 * Draws up to `amount` from live buckets, oldest expiry first. Returns the
 * draws so a caller can restore them if the surrounding spend fails. Throws
 * (after restoring what it already drew) if a concurrent spend moved a bucket.
 */
export async function drawBonusBuckets(
  db: D1Database,
  userId: string,
  amount: number,
  nowMs = Date.now(),
): Promise<Array<{ id: string; take: number }>> {
  if (!(amount > 0)) return []
  const rows = await db
    .prepare(
      `SELECT id, remaining FROM freellm_bonus_buckets
       WHERE user_id = ? AND expired_at IS NULL AND expires_at > ? AND remaining > 0
       ORDER BY expires_at ASC, created_at ASC`,
    )
    .bind(userId, nowMs)
    .all<LiveBucket>()

  const drawn: Array<{ id: string; take: number }> = []
  let need = amount
  for (const row of rows.results) {
    if (need <= 0) break
    const take = Math.min(row.remaining, need)
    const res = await db
      .prepare(
        `UPDATE freellm_bonus_buckets SET remaining = remaining - ?
         WHERE id = ? AND remaining >= ? AND expired_at IS NULL AND expires_at > ?`,
      )
      .bind(take, row.id, take, nowMs)
      .run()
    if ((res?.meta?.changes ?? 0) === 0) {
      await restoreBonusDraws(db, drawn).catch(() => {})
      throw new Error('bonus bucket changed during settlement')
    }
    drawn.push({ id: row.id, take })
    need -= take
  }
  return drawn
}

/** Puts drawn credits back on buckets that have not expired. */
export async function restoreBonusDraws(db: D1Database, drawn: Array<{ id: string; take: number }>): Promise<void> {
  for (const d of drawn) {
    await db
      .prepare('UPDATE freellm_bonus_buckets SET remaining = remaining + ? WHERE id = ? AND expired_at IS NULL')
      .bind(d.take, d.id)
      .run()
  }
}

type ExpiredBucket = { id: string; remaining: number }

/**
 * Claws back the unspent remainder of expired bonus buckets. The flip of
 * `expired_at` is the race gate: the balance deduction is conditioned on it in
 * the same batch, so two concurrent sweeps claw back exactly once. A bucket
 * whose `remaining` changed under us is skipped and retried by the next sweep.
 */
export async function expireBonusBuckets(db: D1Database, userId: string, nowMs = Date.now()): Promise<number> {
  const expired = await db
    .prepare(
      `SELECT id, remaining FROM freellm_bonus_buckets
       WHERE user_id = ? AND expired_at IS NULL AND expires_at <= ? AND remaining > 0`,
    )
    .bind(userId, nowMs)
    .all<ExpiredBucket>()

  let clawed = 0
  for (const row of expired.results) {
    const flip = db
      .prepare(
        'UPDATE freellm_bonus_buckets SET expired_at = ?, remaining = 0 WHERE id = ? AND expired_at IS NULL AND remaining = ?',
      )
      .bind(nowMs, row.id, row.remaining)
    const deduct = db
      .prepare(
        `UPDATE freellm_users SET balance_credits = balance_credits - MIN(?, balance_credits), updated_at = ?
         WHERE id = ? AND EXISTS (SELECT 1 FROM freellm_bonus_buckets WHERE id = ? AND expired_at = ?)`,
      )
      .bind(row.remaining, nowMs, userId, row.id, nowMs)
    // No credit_ledger row: its reason CHECK would need a table rebuild. The
    // bucket row (expired_at set, remaining 0) is the audit record.
    try {
      const [flipped] = await db.batch([flip, deduct])
      if ((flipped?.meta?.changes ?? 0) > 0) clawed += row.remaining
    } catch (err) {
      // Surfaced for logs; the batch is atomic, so nothing was half-applied.
      console.error('bonus expiry sweep failed', err instanceof Error ? err.message : err)
    }
  }
  return clawed
}
