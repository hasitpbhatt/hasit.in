const MAX_PER_HOUR = 5
const RATE_WINDOW_MS = 3_600_000

/** Rate-limit successful token creation against the tokens already in D1. */
export async function tokenCreationRateLimited(
  db: D1Database,
  userId: string,
  timestamp = Date.now(),
): Promise<boolean> {
  const recent = await db.prepare(
    'SELECT COUNT(*) AS count FROM freellm_api_tokens WHERE user_id = ? AND created_at > ?',
  ).bind(userId, timestamp - RATE_WINDOW_MS).first<{ count: number }>()
  return Number(recent?.count ?? 0) >= MAX_PER_HOUR
}
