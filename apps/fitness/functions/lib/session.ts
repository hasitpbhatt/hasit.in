export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60
const DELETION_WAIT_MS = 10_000
const DELETION_POLL_MS = 10
// Longer than a Cloudflare request's maximum lifetime. Interrupted requests
// release their leases in finally; the expiry is recovery for abrupt isolates.
const SESSION_REQUEST_LEASE_MS = 20 * 60_000
const SESSION_DELETION_LEASE_MS = 20 * 60_000

/** Secure cookies are ignored by browsers unless the origin is HTTPS or localhost. */
export const OAUTH_STATE_COOKIE = 'fitness_oauth'
const OAUTH_STATE_TTL_SECONDS = 10 * 60

export async function createSession(
  kv: KVNamespace,
  userId: string,
  db?: D1Database,
): Promise<{ cookie: string }> {
  const id = crypto.randomUUID()
  const token = crypto.randomUUID()
  const revocation = db
    ? await db.prepare('SELECT generation FROM fitness_session_revocations WHERE user_id = ?')
      .bind(userId)
      .first<{ generation: string }>()
    : null
  await kv.put(`session:${id}`, JSON.stringify({ userId, token, revocationGeneration: revocation?.generation ?? null }), { expirationTtl: SESSION_TTL_SECONDS })
  const cookie = `fitness_session=${id}; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}; Path=/`
  return { cookie }
}

/** Reads a first-party cookie without parsing unrelated names. */
export function readCookie(cookieHeader: string | null | undefined, name: string): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return rest.join('=') || null
  }
  return null
}

export function oauthStateCookie(nonce: string): string {
  return `${OAUTH_STATE_COOKIE}=${nonce}; HttpOnly; Secure; SameSite=Lax; Max-Age=${OAUTH_STATE_TTL_SECONDS}; Path=/`
}

export function clearedOAuthStateCookie(): string {
  return `${OAUTH_STATE_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Max-Age=0; Path=/`
}

export async function destroySession(kv: KVNamespace, cookieHeader: string | null | undefined): Promise<void> {
  const match = cookieHeader?.match(/fitness_session=([^;]+)/)
  if (match) await kv.delete(`session:${match[1]}`)
}

export async function getSession(kv: KVNamespace, cookieHeader: string | null | undefined): Promise<{
  userId: string
  sessionId: string
  revocationGeneration: string | null
} | null> {
  const match = cookieHeader?.match(/fitness_session=([^;]+)/)
  if (!match) return null
  const raw = await kv.get(`session:${match[1]}`)
  if (!raw) return null
  try {
    const session = JSON.parse(raw) as { userId?: unknown; revocationGeneration?: unknown }
    return typeof session.userId === 'string'
      ? {
          userId: session.userId,
          sessionId: match[1],
          revocationGeneration: typeof session.revocationGeneration === 'string' ? session.revocationGeneration : null,
        }
      : null
  } catch {
    return null
  }
}

export async function isSessionRevoked(
  db: D1Database,
  userId: string,
  revocationGeneration: string | null,
): Promise<boolean> {
  const revocation = await db.prepare(
    'SELECT generation FROM fitness_session_revocations WHERE user_id = ? AND generation IS NOT ?',
  )
    .bind(userId, revocationGeneration)
    .first<{ generation: string }>()
  return revocation !== null
}

export async function isSessionBlocked(
  db: D1Database,
  userId: string,
  revocationGeneration: string | null,
): Promise<boolean> {
  const blocked = await db.prepare(
    `SELECT 1 AS blocked
     WHERE EXISTS (
       SELECT 1 FROM fitness_session_revocations
       WHERE user_id = ? AND generation IS NOT ?
     ) OR EXISTS (
       SELECT 1 FROM fitness_session_fences
       WHERE user_id = ? AND deleting = 1
     )`,
  )
    .bind(userId, revocationGeneration, userId)
    .first<{ blocked: number }>()
  return blocked !== null
}

/**
 * Atomically admits a request for this session generation. Privacy deletion
 * flips `deleting` before waiting for admitted requests, so no new request can
 * begin while the deletion transaction is draining the old ones.
 */
export async function beginSessionRequest(
  db: D1Database,
  userId: string,
  revocationGeneration: string | null,
): Promise<string | null> {
  const requestId = crypto.randomUUID()
  const admitted = await db.prepare(
    `INSERT INTO fitness_session_request_leases (id, user_id, generation, expires_at)
     SELECT ?, ?, ?, ?
     WHERE NOT EXISTS (
       SELECT 1 FROM fitness_session_revocations
       WHERE user_id = ? AND generation IS NOT ?
     )
       AND NOT EXISTS (
         SELECT 1 FROM fitness_session_fences
         WHERE user_id = ? AND deleting = 1
       )
     RETURNING id`,
  )
    .bind(
      requestId,
      userId,
      revocationGeneration,
      Date.now() + SESSION_REQUEST_LEASE_MS,
      userId,
      revocationGeneration,
      userId,
    )
    .first<{ id: string }>()
  return admitted?.id ?? null
}

export async function endSessionRequest(
  db: D1Database,
  requestId: string,
): Promise<void> {
  await db.prepare(
    'DELETE FROM fitness_session_request_leases WHERE id = ?',
  )
    .bind(requestId)
    .run()
}

/** Marks a deletion in progress only for a currently valid session. */
export async function beginSessionDeletion(
  db: D1Database,
  userId: string,
  revocationGeneration: string | null,
): Promise<string | null> {
  const deletionId = crypto.randomUUID()
  const started = Date.now()
  const result = await db.prepare(
    `INSERT INTO fitness_session_fences
       (user_id, generation, deleting, deleting_at, deletion_id, deletion_expires_at)
     SELECT ?, ?, 1, ?, ?, ?
     WHERE NOT EXISTS (
       SELECT 1 FROM fitness_session_revocations
       WHERE user_id = ? AND generation IS NOT ?
     )
     ON CONFLICT(user_id) DO UPDATE SET
       deleting = 1,
       deleting_at = excluded.deleting_at,
       deletion_id = excluded.deletion_id,
       deletion_expires_at = excluded.deletion_expires_at
       WHERE (fitness_session_fences.deleting = 0
          OR fitness_session_fences.deletion_id IS NULL
          OR fitness_session_fences.deletion_expires_at <= ?)
       AND fitness_session_fences.generation IS ?
       AND NOT EXISTS (
         SELECT 1 FROM fitness_session_revocations
         WHERE user_id = ? AND generation IS NOT ?
       )
     RETURNING user_id`,
  )
    .bind(
      userId,
      revocationGeneration,
      started,
      deletionId,
      started + SESSION_DELETION_LEASE_MS,
      userId,
      revocationGeneration,
      started,
      revocationGeneration,
      userId,
      revocationGeneration,
    )
    .first<{ user_id: string }>()
  return result ? deletionId : null
}

/** Confirm this deletion still owns the fence before committing destructive work. */
export async function ownsSessionDeletion(
  db: D1Database,
  userId: string,
  deletionId: string,
): Promise<boolean> {
  const row = await db.prepare(
    `SELECT 1 AS owned FROM fitness_session_fences
     WHERE user_id = ? AND deleting = 1 AND deletion_id = ? AND deletion_expires_at > ?`,
  )
    .bind(userId, deletionId, Date.now())
    .first<{ owned: number }>()
  return row !== null
}

export async function waitForSessionRequests(
  db: D1Database,
  userId: string,
  deletionId: string,
): Promise<boolean> {
  const deadline = Date.now() + DELETION_WAIT_MS
  while (Date.now() < deadline) {
    const renewed = await db.prepare(
      `UPDATE fitness_session_fences
       SET deletion_expires_at = ?
       WHERE user_id = ? AND deleting = 1 AND deletion_id = ? AND deletion_expires_at > ?`,
    )
      .bind(Date.now() + SESSION_DELETION_LEASE_MS, userId, deletionId, Date.now())
      .run()
    if ((renewed.meta.changes ?? 0) === 0) return false
    const now = Date.now()
    await db.prepare(
      'DELETE FROM fitness_session_request_leases WHERE user_id = ? AND expires_at <= ?',
    )
      .bind(userId, now)
      .run()
    const row = await db.prepare(
      'SELECT COUNT(*) AS active_requests FROM fitness_session_request_leases WHERE user_id = ?',
    )
      .bind(userId)
      .first<{ active_requests: number }>()
    if (!row || row.active_requests === 0) return true
    await new Promise((resolve) => setTimeout(resolve, DELETION_POLL_MS))
  }
  return false
}

export async function abortSessionDeletion(db: D1Database, userId: string, deletionId: string): Promise<void> {
  await db.prepare(
    `UPDATE fitness_session_fences
     SET deleting = 0, deleting_at = NULL, deletion_id = NULL, deletion_expires_at = NULL
     WHERE user_id = ? AND deleting = 1 AND deletion_id = ?`,
  )
    .bind(userId, deletionId)
    .run()
}

export function clearedSessionCookie(): string {
  return 'fitness_session=; HttpOnly; Secure; SameSite=Lax; Max-Age=0; Path=/'
}
