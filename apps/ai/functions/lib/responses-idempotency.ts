function newResponsesRequestId(): string {
  return crypto.randomUUID()
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Chat-completions errors returned before a request can be billed are safe to
 * retry with the same Responses Idempotency-Key. Other errors need a usage
 * event lookup because the completion may already have settled.
 */
export function isResponsesPreSettlementErrorStatus(status: number): boolean {
  return [400, 401, 402, 403, 404, 413, 429].includes(status)
}

/**
 * A reservation can be released after an unsuccessful downstream call only
 * when billing is known not to have happened. A failed lookup is ambiguous:
 * keep the reservation rather than risk dispatching and charging twice.
 */
export function canRetryResponsesReservationAfterFailure(
  status: number,
  settlement: { status: string } | null,
  settlementLookupSucceeded: boolean,
): boolean {
  if (isResponsesPreSettlementErrorStatus(status)) return true
  if (!settlementLookupSucceeded) return false
  return settlement === null || settlement.status === 'failed'
}

export type ResponsesReservation = {
  request_hash: string
  status: string
  response_json: string | null
}

export function inspectResponsesReservation(
  reservation: ResponsesReservation | null,
  requestHash: string,
): 'missing' | 'conflict' | 'replay' | 'in_progress' {
  if (!reservation) return 'missing'
  if (reservation.request_hash !== requestHash) return 'conflict'
  if (reservation.status === 'complete' && reservation.response_json) return 'replay'
  return 'in_progress'
}

type ReservationDb = Pick<D1Database, 'prepare'>

export type ResponsesReservationResult =
  | { kind: 'inserted'; requestId: string }
  | { kind: 'conflict' }
  | { kind: 'replay'; responseJson: string }
  | { kind: 'in_progress' }

/** Atomically claims a cache key and resolves a competing insert safely. */
export async function reserveResponsesIdempotency(
  db: ReservationDb,
  input: {
    userId: string
    cacheKey: string
    requestHash: string
    createdAt: number
    expiresAt: number
  },
): Promise<ResponsesReservationResult> {
  const { userId, cacheKey, requestHash, createdAt, expiresAt } = input
  await db.prepare(
    'DELETE FROM freellm_responses_cache WHERE user_id = ? AND idempotency_key = ? AND expires_at <= ?',
  ).bind(userId, cacheKey, createdAt).run()

  const readActive = () => db.prepare(
    `SELECT request_hash, status, response_json FROM freellm_responses_cache
     WHERE user_id = ? AND idempotency_key = ? AND expires_at > ?`,
  ).bind(userId, cacheKey, createdAt).first<ResponsesReservation>()

  const current = await readActive()
  const currentDecision = inspectResponsesReservation(current, requestHash)
  if (currentDecision === 'conflict') return { kind: 'conflict' }
  if (currentDecision === 'replay' && current?.response_json) {
    return { kind: 'replay', responseJson: current.response_json }
  }
  if (currentDecision === 'in_progress') return { kind: 'in_progress' }

  const requestId = newResponsesRequestId()
  const inserted = await db.prepare(
    `INSERT OR IGNORE INTO freellm_responses_cache
     (user_id, idempotency_key, request_hash, request_id, status, response_json, created_at, expires_at)
     VALUES (?, ?, ?, ?, 'pending', NULL, ?, ?)`,
  ).bind(userId, cacheKey, requestHash, requestId, createdAt, expiresAt).run()
  if ((inserted.meta?.changes ?? 0) > 0) return { kind: 'inserted', requestId }

  const raced = await readActive()
  const racedDecision = inspectResponsesReservation(raced, requestHash)
  if (racedDecision === 'conflict') return { kind: 'conflict' }
  if (racedDecision === 'replay' && raced?.response_json) {
    return { kind: 'replay', responseJson: raced.response_json }
  }
  return { kind: 'in_progress' }
}

/** The metered chat endpoint's stable, user-scoped billing request ID. */
export async function responsesBillingRequestId(userId: string, requestId: string): Promise<string> {
  return `req-${(await sha256Hex(`${userId}\u0000${requestId}`)).slice(0, 24)}`
}
