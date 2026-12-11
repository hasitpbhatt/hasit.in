import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTestDb, seedUser } from './helpers/db'
import {
  reserveResponsesIdempotency,
  responsesBillingRequestId,
} from '../functions/lib/responses-idempotency'

const migration = readFileSync(
  join(__dirname, '..', '..', '..', '..', '..', '..', 'migrations', '014_freellm_responses_cache.sql'),
  'utf8',
)

test('Responses idempotency cache migration is additive and user scoped', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS freellm_responses_cache/)
  assert.match(migration, /user_id\s+TEXT NOT NULL REFERENCES freellm_users\(id\) ON DELETE CASCADE/)
  assert.match(migration, /PRIMARY KEY \(user_id, idempotency_key\)/)
  assert.match(migration, /CHECK \(status IN \('pending', 'complete'\)\)/)
  assert.match(migration, /CREATE INDEX IF NOT EXISTS idx_freellm_responses_cache_expiry/)
  assert.doesNotMatch(migration, /DROP TABLE|ALTER TABLE/i)
})

test('Responses idempotency cache migration applies and enforces user/key uniqueness', async () => {
  const { db, dispose } = await createTestDb()

  try {
    const userId = await seedUser(db)
    const now = Date.now()
    const statements = migration
      .split('\n')
      .map((line) => line.replace(/\r$/, '').replace(/--.*$/, ''))
      .join('\n')
      .split(';')
      .map((statement) => statement.trim())
      .filter((statement) => statement.length > 0 && !/^PRAGMA\b/i.test(statement))
      .map((statement) => db.prepare(statement))
    await db.batch(statements)

    const first = await reserveResponsesIdempotency(db, {
      userId,
      cacheKey: 'key-1',
      requestHash: 'hash-1',
      createdAt: now,
      expiresAt: now + 60_000,
    })
    assert.equal(first.kind, 'inserted')
    if (first.kind !== 'inserted') throw new Error('expected initial reservation')
    assert.deepEqual(await reserveResponsesIdempotency(db, {
      userId,
      cacheKey: 'key-1',
      requestHash: 'hash-2',
      createdAt: now,
      expiresAt: now + 60_000,
    }), { kind: 'conflict' })

    const oldBillingRequestId = await responsesBillingRequestId(userId, first.requestId)

    await db.prepare(
      `INSERT INTO freellm_usage_events
       (id, request_id, user_id, model, provider, source, credits_charged, status, key_mode, created_at)
       VALUES ('usage-1', ?, ?, 'test-model', 'test-provider', 'flat_rate', 1, 'completed', 'pool', ?)`,
    ).bind(oldBillingRequestId, userId, now).run()

    // Once the idempotency TTL expires, the caller may reuse its key. The
    // replacement reservation must be able to carry a fresh request ID because
    // usage events are retained beyond the cache window.
    await db.prepare('UPDATE freellm_responses_cache SET expires_at = ? WHERE user_id = ? AND idempotency_key = ?')
      .bind(now - 1, userId, 'key-1').run()
    const replacementReservation = await reserveResponsesIdempotency(db, {
      userId,
      cacheKey: 'key-1',
      requestHash: 'hash-2',
      createdAt: now,
      expiresAt: now + 60_000,
    })
    assert.equal(replacementReservation.kind, 'inserted')
    if (replacementReservation.kind !== 'inserted') throw new Error('expected replacement reservation')
    assert.notEqual(replacementReservation.requestId, first.requestId)
    const replacementBillingRequestId = await responsesBillingRequestId(userId, replacementReservation.requestId)
    assert.notEqual(replacementBillingRequestId, oldBillingRequestId)
    const retainedCollision = await db.prepare('SELECT request_id FROM freellm_usage_events WHERE request_id = ?')
      .bind(replacementBillingRequestId).first<{ request_id: string }>()
    assert.equal(retainedCollision, null)
    const replacement = await db.prepare(
      'SELECT request_id FROM freellm_responses_cache WHERE user_id = ? AND idempotency_key = ?',
    ).bind(userId, 'key-1').first<{ request_id: string }>()
    assert.equal(replacement?.request_id, replacementReservation.requestId)
    const oldUsage = await db.prepare('SELECT request_id FROM freellm_usage_events WHERE id = ?')
      .bind('usage-1').first<{ request_id: string }>()
    assert.equal(oldUsage?.request_id, oldBillingRequestId)
  } finally {
    await dispose()
  }
})
