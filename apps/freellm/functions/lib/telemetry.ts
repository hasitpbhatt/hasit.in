import { newId } from './crypto'
import type { Bindings } from './types'

export type ProviderAttemptTelemetry = {
  providerId: string
  modelId: string
  keyId?: string
  attemptNumber: number
  ok: boolean
  status?: number
  errorCategory: string
  latencyMs: number
  streaming?: boolean
  fallback?: boolean
}

const SAFE_ERROR_CATEGORIES = new Set([
  'success', 'authentication_error', 'authorization_error', 'rate_limit',
  'quota_exceeded', 'model_unavailable', 'invalid_request', 'timeout',
  'connection_error', 'invalid_response', 'stream_interrupted',
  'upstream_server_error', 'internal_error', 'unknown',
])

function safeIdentifier(value: string): string {
  return /^[A-Za-z0-9_-]{1,100}$/.test(value) ? value : 'unknown'
}

export function normalizeProviderError(status: number | undefined, error?: string): string {
  if (status === 401) return 'authentication_error'
  if (status === 403) return 'authorization_error'
  if (status === 429) return 'rate_limit'
  if (status === 404) return 'model_unavailable'
  if (status !== undefined && status >= 500) return 'upstream_server_error'
  if (/timeout|timed out/i.test(error ?? '')) return 'timeout'
  if (/network|fetch|connection|dns|enotfound/i.test(error ?? '')) return 'connection_error'
  if (/json|response/i.test(error ?? '')) return 'invalid_response'
  return 'unknown'
}

export function recordProviderAttempt(env: Bindings, event: ProviderAttemptTelemetry): void {
  try {
    const category = SAFE_ERROR_CATEGORIES.has(event.errorCategory) ? event.errorCategory : 'unknown'
    const statement = env.DB.prepare(
      `INSERT INTO freellm_provider_attempts
        (id, provider_id, model_id, key_id, attempt_number, outcome,
         status_code, error_category, latency_ms, streaming, fallback, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      newId(),
      safeIdentifier(event.providerId),
      safeIdentifier(event.modelId),
      event.keyId ? safeIdentifier(event.keyId) : null,
      Math.max(1, Math.floor(event.attemptNumber)),
      event.ok ? 'success' : 'failure',
      event.status ?? null,
      category,
      Math.max(0, Math.min(Math.floor(event.latencyMs), 3_600_000)),
      event.streaming ? 1 : 0,
      event.fallback ? 1 : 0,
      Date.now(),
    )
    // Telemetry is best effort and must never affect routing, billing, or the
    // response already being delivered to the user.
    void statement.run().catch(() => {})
  } catch {
    // Includes synchronous D1 preparation failures.
  }
}

/** Records a post-acceptance stream lifecycle failure separately from the
 * provider attempt's initial HTTP acceptance/success event. */
export function recordProviderStreamLifecycleFailure(
  env: Bindings,
  event: Pick<ProviderAttemptTelemetry, 'providerId' | 'modelId' | 'keyId' | 'latencyMs'> & {
    outcome: 'aborted' | 'failed'
  },
): void {
  recordProviderAttempt(env, {
    providerId: event.providerId,
    modelId: event.modelId,
    keyId: event.keyId,
    attemptNumber: 1,
    ok: false,
    errorCategory: event.outcome === 'aborted' ? 'stream_interrupted' : 'upstream_server_error',
    latencyMs: event.latencyMs,
    streaming: true,
  })
}

export type ProviderMonitoringSummary = {
  generatedAt: number
  since: number
  providers: Array<{
    provider_id: string
    attempts: number
    successes: number
    failures: number
    fallback_attempts: number
    avg_latency_ms: number
    p95_latency_ms: number
    last_attempt_at: number
    error_categories: string | null
  }>
  recentFailures: Array<{
    provider_id: string
    model_id: string
    error_category: string
    status_code: number | null
    latency_ms: number
    created_at: number
  }>
}

export async function readProviderMonitoring(
  env: Bindings,
  rangeHours = 24,
): Promise<ProviderMonitoringSummary> {
  const hours = Number.isFinite(rangeHours) ? Math.max(1, Math.min(Math.floor(rangeHours), 24 * 30)) : 24
  const since = Date.now() - hours * 3_600_000
  const rows = await env.DB.prepare(
    `SELECT provider_id,
            COUNT(*) AS attempts,
            SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) AS successes,
            SUM(CASE WHEN outcome = 'failure' THEN 1 ELSE 0 END) AS failures,
            SUM(fallback) AS fallback_attempts,
            AVG(latency_ms) AS avg_latency_ms,
            MAX(created_at) AS last_attempt_at,
            GROUP_CONCAT(DISTINCT CASE WHEN outcome = 'failure' THEN error_category END) AS error_categories
       FROM freellm_provider_attempts
      WHERE created_at >= ?
      GROUP BY provider_id
      ORDER BY attempts DESC
      LIMIT 100`,
  ).bind(since).all<ProviderMonitoringSummary['providers'][number]>()

  const providers = await Promise.all(rows.results.map(async (provider) => {
    const samples = await env.DB.prepare(
      `SELECT latency_ms FROM freellm_provider_attempts
        WHERE provider_id = ? AND created_at >= ?
        ORDER BY latency_ms LIMIT 10000`,
    ).bind(provider.provider_id, since).all<{ latency_ms: number }>()
    const ordered = samples.results.map((sample) => sample.latency_ms).sort((a, b) => a - b)
    const percentile = ordered.length > 0 ? ordered[Math.min(ordered.length - 1, Math.ceil(ordered.length * 0.95) - 1)] : 0
    return { ...provider, p95_latency_ms: percentile }
  }))

  const recentFailures = await env.DB.prepare(
    `SELECT provider_id, model_id, error_category, status_code, latency_ms, created_at
       FROM freellm_provider_attempts
      WHERE outcome = 'failure' AND created_at >= ?
      ORDER BY created_at DESC LIMIT 50`,
  ).bind(since).all<ProviderMonitoringSummary['recentFailures'][number]>()

  return { generatedAt: Date.now(), since, providers, recentFailures: recentFailures.results }
}
