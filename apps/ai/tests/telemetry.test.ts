import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { D1Database } from '@cloudflare/workers-types'
import { readProviderMonitoring, recordProviderAttempt, recordProviderStreamLifecycleFailure } from '../functions/lib/telemetry'
import type { Bindings } from '../functions/lib/types'
import { createTestDb } from './helpers/db'

let db: D1Database
let dispose: () => Promise<void>

before(async () => {
  const created = await createTestDb()
  db = created.db
  dispose = created.dispose
})

after(async () => dispose?.())

test('attempt telemetry stores only bounded normalized operational fields', async () => {
  const env = { DB: db } as unknown as Bindings
  recordProviderAttempt(env, {
    providerId: 'provider-a',
    modelId: 'model-a',
    keyId: 'key-reference-a',
    attemptNumber: 1,
    ok: false,
    status: 429,
    errorCategory: 'rate_limit',
    latencyMs: 42,
  })
  await new Promise((resolve) => setTimeout(resolve, 5))

  const row = await db.prepare('SELECT * FROM freellm_provider_attempts').first<Record<string, unknown>>()
  assert.equal(row?.error_category, 'rate_limit')
  assert.equal(row?.outcome, 'failure')
  assert.equal(row?.status_code, 429)
  assert.equal(Object.values(row ?? {}).some((value) => String(value).includes('Authorization')), false)
})

test('telemetry identifiers reject arbitrary potentially identifying strings', async () => {
  recordProviderAttempt({ DB: db } as unknown as Bindings, {
    providerId: 'person@example.com',
    modelId: 'model-a',
    attemptNumber: 1,
    ok: true,
    errorCategory: 'success',
    latencyMs: 2,
  })
  await new Promise((resolve) => setTimeout(resolve, 5))
  const row = await db.prepare('SELECT provider_id FROM freellm_provider_attempts ORDER BY created_at DESC LIMIT 1').first<{ provider_id: string }>()
  assert.equal(row?.provider_id, 'unknown')
})

test('accepted stream lifecycle failures are distinct normalized attempts', async () => {
  const env = { DB: db } as unknown as Bindings
  recordProviderStreamLifecycleFailure(env, {
    providerId: 'provider-a', modelId: 'model-a', keyId: 'key-reference-a',
    outcome: 'aborted', latencyMs: 73,
  })
  recordProviderStreamLifecycleFailure(env, {
    providerId: 'provider-b', modelId: 'model-b',
    outcome: 'failed', latencyMs: 91,
  })
  await new Promise((resolve) => setTimeout(resolve, 10))
  const rows = await db.prepare(
    `SELECT provider_id, outcome, error_category, streaming FROM freellm_provider_attempts
      WHERE provider_id IN ('provider-a', 'provider-b') AND streaming = 1 ORDER BY provider_id`,
  ).all<{ provider_id: string; outcome: string; error_category: string; streaming: number }>()
  assert.deepEqual(rows.results, [
    { provider_id: 'provider-a', outcome: 'failure', error_category: 'stream_interrupted', streaming: 1 },
    { provider_id: 'provider-b', outcome: 'failure', error_category: 'upstream_server_error', streaming: 1 },
  ])
})

test('provider monitoring bounds its range and returns aggregate failures', async () => {
  const env = { DB: db } as unknown as Bindings
  const bounded = await readProviderMonitoring(env, 24 * 999)
  assert.ok(bounded.generatedAt - bounded.since <= 30 * 24 * 60 * 60 * 1000 + 1000)
  assert.ok(bounded.generatedAt - bounded.since >= 30 * 24 * 60 * 60 * 1000 - 1000)
  const summary = await readProviderMonitoring(env, 24)
  const provider = summary.providers.find((row) => row.provider_id === 'provider-a')
  assert.equal(provider?.failures, 2)
  assert.equal(provider?.attempts, 2)
  assert.ok(summary.recentFailures.some((failure) => failure.error_category === 'rate_limit'))
})
