// Leaderboard materialization and freshness.
//
// The four leaderboard tables are read-optimized snapshots. They used to
// refresh only when an admin posted /api/leaderboards/refresh, so users saw
// empty or stale boards. Each read now refreshes its own board when the
// snapshot is missing or older than LEADERBOARD_REFRESH_TTL_MS, while the
// admin route can still force a full refresh. Every refresh is one atomic D1
// batch (delete + insert + metadata), so concurrent readers never observe an
// emptied table.

import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'

export const LEADERBOARD_IDS = ['typing', 'memory', 'streak', 'referrals'] as const
export type LeaderboardId = (typeof LEADERBOARD_IDS)[number]

/** Snapshots older than this are recomputed lazily on the next read. */
export const LEADERBOARD_REFRESH_TTL_MS = 5 * 60 * 1000

export function weekBounds(timestamp: number): { weekStart: number; weekEnd: number; weekKey: string } {
  const d = new Date(timestamp)
  const day = d.getUTCDay() // 0 = Sunday, 1 = Monday
  const diff = day === 0 ? -6 : 1 - day // days to last Monday
  const weekStart = new Date(d.getTime() + diff * 86_400_000)
  weekStart.setUTCHours(0, 0, 0, 0)
  const weekEnd = new Date(weekStart.getTime() + 7 * 86_400_000)
  const year = weekStart.getUTCFullYear()
  const weekNum = Math.ceil((weekStart.getTime() - new Date(year, 0, 1).getTime()) / 604_800_000)
  return { weekStart: weekStart.getTime(), weekEnd: weekEnd.getTime(), weekKey: `${year}:${weekNum}` }
}

function metaStatement(db: D1Database, id: LeaderboardId, timestamp: number): D1PreparedStatement {
  return db
    .prepare('INSERT OR REPLACE INTO freellm_leaderboard_meta (leaderboard_id, last_refresh) VALUES (?, ?)')
    .bind(id, timestamp)
}

export function leaderboardRefreshStatements(
  db: D1Database,
  id: LeaderboardId,
  timestamp: number,
): D1PreparedStatement[] {
  const meta = metaStatement(db, id, timestamp)

  if (id === 'typing') {
    const { weekStart } = weekBounds(timestamp)
    return [
      // PK is user_id, so the table holds only the current week's snapshot.
      db.prepare('DELETE FROM freellm_leaderboard_typing'),
      db.prepare(
        `INSERT INTO freellm_leaderboard_typing
           (user_id, username, avatar_url, best_wpm, achieved_at, week_start, created_at)
         SELECT
           gr.user_id,
           u.username,
           u.avatar_url,
           MAX(CAST(SUBSTR(l.meta, INSTR(l.meta, 'wpm:') + 4) AS INTEGER)) AS best_wpm,
           MAX(l.created_at) AS achieved_at,
           ? AS week_start,
           ? AS created_at
         FROM freellm_credit_ledger l
         JOIN freellm_game_rounds gr
           ON gr.id = SUBSTR(l.meta, INSTR(l.meta, '"round_id":"') + 12, 36)
         JOIN freellm_users u ON u.id = gr.user_id
         WHERE l.reason = 'game_reward'
           AND l.meta LIKE '%"game":"typing"%'
           AND l.created_at >= ?
           AND l.created_at < ?
         GROUP BY gr.user_id, u.username, u.avatar_url
         HAVING best_wpm > 0`,
      ).bind(weekStart, timestamp, weekStart, weekStart + 7 * 86_400_000),
      meta,
    ]
  }

  if (id === 'memory') {
    const { weekStart } = weekBounds(timestamp)
    return [
      db.prepare('DELETE FROM freellm_leaderboard_memory'),
      db.prepare(
        `INSERT INTO freellm_leaderboard_memory
           (user_id, username, avatar_url, best_moves, achieved_at, week_start, created_at)
         SELECT
           gr.user_id,
           u.username,
           u.avatar_url,
           MIN(CAST(SUBSTR(l.meta, INSTR(l.meta, 'moves:') + 6) AS INTEGER)) AS best_moves,
           MIN(l.created_at) AS achieved_at,
           ? AS week_start,
           ? AS created_at
         FROM freellm_credit_ledger l
         JOIN freellm_game_rounds gr
           ON gr.id = SUBSTR(l.meta, INSTR(l.meta, '"round_id":"') + 12, 36)
         JOIN freellm_users u ON u.id = gr.user_id
         WHERE l.reason = 'game_reward'
           AND l.meta LIKE '%"game":"memory"%'
           AND l.created_at >= ?
           AND l.created_at < ?
         GROUP BY gr.user_id, u.username, u.avatar_url
         HAVING best_moves > 0`,
      ).bind(weekStart, timestamp, weekStart, weekStart + 7 * 86_400_000),
      meta,
    ]
  }

  if (id === 'streak') {
    return [
      db.prepare('DELETE FROM freellm_leaderboard_streak'),
      db.prepare(
        `INSERT INTO freellm_leaderboard_streak (user_id, username, avatar_url, streak, updated_at)
         SELECT user_id, username, avatar_url, streak, updated_at
         FROM (
           SELECT
             u.id AS user_id,
             u.username,
             u.avatar_url,
             COALESCE((
               SELECT streak FROM freellm_checkins c
               WHERE c.user_id = u.id
               ORDER BY c.checkin_date DESC LIMIT 1
             ), 0) AS streak,
             ? AS updated_at
           FROM freellm_users u
           WHERE u.email_verified = 1
         )
         WHERE streak > 0`,
      ).bind(timestamp),
      meta,
    ]
  }

  return [
    db.prepare('DELETE FROM freellm_leaderboard_referrals'),
    db.prepare(
      `INSERT INTO freellm_leaderboard_referrals
         (user_id, username, avatar_url, qualified_count, updated_at)
       SELECT
         r.referrer_id,
         u.username,
         u.avatar_url,
         COUNT(*) AS qualified_count,
         ? AS updated_at
       FROM freellm_referrals r
       JOIN freellm_users u ON u.id = r.referrer_id
       WHERE r.status = 'paid'
       GROUP BY r.referrer_id, u.username, u.avatar_url`,
    ).bind(timestamp),
    meta,
  ]
}

export async function refreshLeaderboard(
  db: D1Database,
  id: LeaderboardId,
  timestamp: number = Date.now(),
): Promise<void> {
  await db.batch(leaderboardRefreshStatements(db, id, timestamp))
}

export async function refreshLeaderboards(
  db: D1Database,
  timestamp: number = Date.now(),
): Promise<void> {
  const statements = LEADERBOARD_IDS.flatMap((id) => leaderboardRefreshStatements(db, id, timestamp))
  await db.batch(statements)
}

/** Refreshes the board when its snapshot is missing or stale. Returns whether it refreshed. */
export async function ensureLeaderboardFresh(
  db: D1Database,
  id: LeaderboardId,
  timestamp: number = Date.now(),
): Promise<boolean> {
  const row = await db
    .prepare('SELECT last_refresh FROM freellm_leaderboard_meta WHERE leaderboard_id = ?')
    .bind(id)
    .first<{ last_refresh: number }>()
  if (row && timestamp - row.last_refresh < LEADERBOARD_REFRESH_TTL_MS) return false
  await refreshLeaderboard(db, id, timestamp)
  return true
}
