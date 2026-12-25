import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Miniflare } from 'miniflare'
import type { D1Database } from '@cloudflare/workers-types'
import type { Bindings } from '../functions/lib/types'
import openAiRoutes from '../functions/routes/openai'
import economyRoutes from '../functions/routes/economy'
import { encryptSecret, sha256Hex } from '../functions/lib/crypto'
import { settleRequest } from '../functions/lib/metering'
import { signJWT } from '../../../src/lib/auth/jwt'
import { createTestDb, seedUser, testModel } from './helpers/db'

// Compiled to build-test/apps/ai/tests: four levels up is apps/ai, six is the
// repo root (where deployed forward migrations live).
const legacyMigrationsDir = join(__dirname, '..', '..', '..', '..', 'migrations')
const rootMigrationsDir = join(__dirname, '..', '..', '..', '..', '..', '..', 'migrations')

const API_TOKEN = 'fl_attr_0123456789abcdef0123456789abcdef'
const TOKEN_ID = 'tok_usage_route'

let db: D1Database
let dispose: () => Promise<void>
let env: Bindings
let jwt: string

function pem(label: string, bytes: ArrayBuffer): string {
  const binary = Array.from(new Uint8Array(bytes), (byte) => String.fromCharCode(byte)).join('')
  const base64 = btoa(binary)
  const lines = base64.match(/.{1,64}/g)?.join('\n') ?? base64
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----`
}

function splitStatements(sql: string): string[] {
  const withoutComments = sql
    .split('\n')
    .map((line) => line.replace(/\r$/, '').replace(/--.*$/, ''))
    .join('\n')
  return withoutComments
    .split(';')
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length > 0 && !/^PRAGMA\b/i.test(chunk))
}

before(async () => {
  const created = await createTestDb()
  db = created.db
  dispose = created.dispose

  const keys = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )
  env = {
    DB: db,
    RATE_LIMITER: {} as never,
    freellm_sessions: {
      get: async () => null,
      put: async () => undefined,
      delete: async () => undefined,
    },
    ENVIRONMENT: 'test',
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    JWT_PRIVATE_KEY: pem('PRIVATE KEY', await crypto.subtle.exportKey('pkcs8', keys.privateKey)),
    JWT_PUBLIC_KEY: pem('PUBLIC KEY', await crypto.subtle.exportKey('spki', keys.publicKey)),
  }
  jwt = await signJWT({
    sub: 'usage-attribution-subject',
    email: 'test@example.com',
    name: 'Usage Tester',
    picture: '',
    scope: 'freellm',
    app: 'freellm',
    email_verified: true,
  }, env as unknown as Parameters<typeof signJWT>[1])
})

after(async () => {
  if (dispose) await dispose()
})

test('018_ai_usage_attribution migration is additive, rerunnable, and preserves history', async () => {
  const sql = readFileSync(join(rootMigrationsDir, '018_ai_usage_attribution.sql'), 'utf8')
  assert.match(sql, /CREATE TABLE IF NOT EXISTS freellm_usage_attribution/)
  assert.match(sql, /request_id\s+TEXT PRIMARY KEY REFERENCES freellm_usage_events\(request_id\) ON DELETE CASCADE/)
  assert.match(sql, /token_id\s+TEXT/)
  assert.match(sql, /surface\s+TEXT CHECK \(surface IS NULL OR surface IN \('chat', 'responses', 'anthropic', 'decisions'\)\)/)
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_freellm_usage_attribution_token_time/)
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_freellm_usage_attribution_surface_time/)
  assert.doesNotMatch(sql, /DROP TABLE|ALTER TABLE/i)

  const mf = new Miniflare({
    script: 'export default { fetch() { return new Response("ok") } }',
    modules: true,
    compatibilityDate: '2026-05-03',
    d1Databases: { DB: 'attribution-migration-db' },
  })
  try {
    const fresh = (await mf.getD1Database('DB')) as unknown as D1Database
    const files = readdirSync(legacyMigrationsDir)
      .filter((name) => name.endsWith('.sql'))
      .sort()
    for (const name of files) {
      const statements = splitStatements(readFileSync(join(legacyMigrationsDir, name), 'utf8'))
        .map((chunk) => fresh.prepare(chunk))
      if (statements.length > 0) await fresh.batch(statements)
    }

    const userId = await seedUser(fresh, { balanceCredits: 100 })
    const now = Date.now()
    await fresh.prepare(
      `INSERT INTO freellm_usage_events
       (id, request_id, user_id, model, provider, source, input_tokens, output_tokens,
        total_tokens, credits_charged, status, key_mode, latency_ms, created_at)
       VALUES ('usage_legacy', 'req_legacy', ?, 'test-model', 'Old Provider', 'reported',
        2, 1, 3, 3, 'completed', 'pool', 10, ?)`,
    ).bind(userId, now).run()

    // Apply twice: the manual migration workflow can be re-run safely.
    await fresh.batch(splitStatements(sql).map((chunk) => fresh.prepare(chunk)))
    await fresh.batch(splitStatements(sql).map((chunk) => fresh.prepare(chunk)))

    const columns = await fresh.prepare('PRAGMA table_info(freellm_usage_attribution)')
      .all<{ name: string }>()
    for (const name of ['request_id', 'token_id', 'surface', 'created_at']) {
      assert.ok(columns.results.some((column) => column.name === name), `column ${name} exists`)
    }

    const indexes = await fresh.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'freellm_usage_attribution'`,
    ).all<{ name: string }>()
    const names = indexes.results.map((row) => row.name)
    assert.ok(names.includes('idx_freellm_usage_attribution_token_time'))
    assert.ok(names.includes('idx_freellm_usage_attribution_surface_time'))

    const legacy = await fresh.prepare(
      `SELECT u.request_id, a.token_id, a.surface
       FROM freellm_usage_events u
       LEFT JOIN freellm_usage_attribution a ON a.request_id = u.request_id
       WHERE u.id = 'usage_legacy'`,
    ).first<{ request_id: string; token_id: string | null; surface: string | null }>()
    assert.deepEqual(legacy, { request_id: 'req_legacy', token_id: null, surface: null })

    await fresh.prepare(
      `INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, created_at)
       VALUES ('tok_mig', ?, 'migrated', 'fl_mig…', 'hash_mig', ?)`,
    ).bind(userId, now).run()
    await fresh.batch([
      fresh.prepare(
        `INSERT INTO freellm_usage_events
         (id, request_id, user_id, model, provider, source, credits_charged, status,
          key_mode, created_at)
         VALUES ('usage_attributed', 'req_attributed', ?, 'test-model', 'Provider', 'flat_rate',
          1, 'completed', 'pool', ?)`,
      ).bind(userId, now + 1),
      fresh.prepare(
        `INSERT INTO freellm_usage_attribution (request_id, token_id, surface, created_at)
         VALUES ('req_attributed', 'tok_mig', 'responses', ?)`,
      ).bind(now + 1),
    ])
    const attributed = await fresh.prepare(
      `SELECT a.token_id, a.surface
       FROM freellm_usage_events u
       JOIN freellm_usage_attribution a ON a.request_id = u.request_id
       WHERE u.id = 'usage_attributed'`,
    ).first<{ token_id: string; surface: string }>()
    assert.deepEqual(attributed, { token_id: 'tok_mig', surface: 'responses' })
  } finally {
    await mf.dispose()
  }
})

test('settleRequest persists an optional API token id and surface', async () => {
  const userId = await seedUser(db, { balanceCredits: 10_000 })
  const now = Date.now()
  await db.prepare(
    `INSERT OR REPLACE INTO freellm_api_tokens
     (id, user_id, label, token_prefix, token_hash, created_at)
     VALUES ('tok_attr_settle', ?, 'laptop', 'fl_aaaa…', 'hash-settle', ?)`,
  ).bind(userId, now).run()

  await settleRequest(db, {
    userId,
    requestId: 'req_attr_settle',
    model: testModel,
    providerLabel: 'test-provider',
    settlement: { kind: 'completed', usage: { input: 10, output: 5, total: 15 } },
    latencyMs: 5,
    tokenId: 'tok_attr_settle',
    surface: 'responses',
  })
  const attributed = await db.prepare(
    `SELECT a.token_id, a.surface
     FROM freellm_usage_events u
     LEFT JOIN freellm_usage_attribution a ON a.request_id = u.request_id
     WHERE u.request_id = ?`,
  ).bind('req_attr_settle').first<{ token_id: string | null; surface: string | null }>()
  assert.deepEqual(attributed, { token_id: 'tok_attr_settle', surface: 'responses' })

  await settleRequest(db, {
    userId,
    requestId: 'req_attr_unattributed',
    model: testModel,
    providerLabel: 'test-provider',
    settlement: { kind: 'completed', usage: { input: 1, output: 1, total: 2 } },
    latencyMs: 5,
  })
  const unattributed = await db.prepare(
    `SELECT a.token_id, a.surface
     FROM freellm_usage_events u
     LEFT JOIN freellm_usage_attribution a ON a.request_id = u.request_id
     WHERE u.request_id = ?`,
  ).bind('req_attr_unattributed').first<{ token_id: string | null; surface: string | null }>()
  assert.deepEqual(unattributed, { token_id: null, surface: null })
})

function sseReply(content: string): Response {
  const encoder = new TextEncoder()
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(
        `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
      ))
      controller.enqueue(encoder.encode(
        `data: ${JSON.stringify({
          choices: [{ delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
        })}\n\n`,
      ))
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

async function addAttributionProvider(id: string): Promise<void> {
  const now = Date.now()
  const encrypted = await encryptSecret('attribution-test-key', env.ENCRYPTION_KEY)
  await db.prepare("DELETE FROM freellm_model_providers WHERE model_id = 'model_test'").run()
  await db.batch([
    db.prepare(`INSERT INTO freellm_upstream_providers
      (id, label, base_url, status, consecutive_failures, created_at, updated_at)
      VALUES (?, ?, 'https://attribution.example/v1', 'live', 0, ?, ?)`)
      .bind(id, `Provider ${id}`, now, now),
    db.prepare(`INSERT INTO freellm_upstream_keys
      (id, upstream_provider_id, label, api_key_ciphertext, api_key_iv, status,
       consecutive_failures, priority, created_at, updated_at)
      VALUES (?, ?, 'test', ?, ?, 'live', 0, 0, ?, ?)`)
      .bind(`key-${id}`, id, encrypted.ciphertext, encrypted.iv, now, now),
    db.prepare(`INSERT INTO freellm_upstream_models
      (upstream_provider_id, upstream_model, capabilities, supports_streaming)
      VALUES (?, 'attribution-model', '[]', 1)`)
      .bind(id),
    db.prepare(`INSERT INTO freellm_model_providers
      (id, model_id, upstream_provider_id, upstream_model, priority, active, messages_served,
       created_at, updated_at)
      VALUES (?, 'model_test', ?, 'attribution-model', 0, 1, 0, ?, ?)`)
      .bind(`mapping-${id}`, id, now, now),
  ])
}

test('gateway routes attribute usage to the calling API key and the real surface', async () => {
  const userId = await seedUser(db, { balanceCredits: 1_000_000 })
  const now = Date.now()
  await db.prepare(
    `INSERT OR REPLACE INTO freellm_api_tokens
     (id, user_id, label, token_prefix, token_hash, created_at)
     VALUES (?, ?, 'automation', 'fl_attr…', ?, ?)`,
  ).bind(TOKEN_ID, userId, await sha256Hex(API_TOKEN), now).run()

  await addAttributionProvider('prov_attr')
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => sseReply('{"decision":"a"}')) as typeof fetch
  try {
    const calls: Array<{ surface: string; request: () => Promise<Response> }> = [
      {
        surface: 'chat',
        request: async () => openAiRoutes.request('/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${API_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'test-model', messages: [{ role: 'user', content: 'hi' }] }),
        }, env),
      },
      {
        surface: 'responses',
        request: async () => openAiRoutes.request('/v1/responses', {
          method: 'POST',
          headers: { Authorization: `Bearer ${API_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'test-model', input: 'hi' }),
        }, env),
      },
      {
        surface: 'anthropic',
        request: async () => openAiRoutes.request('/v1/messages', {
          method: 'POST',
          headers: { 'x-api-key': API_TOKEN, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'test-model', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }],
          }),
        }, env),
      },
      {
        surface: 'decisions',
        request: async () => openAiRoutes.request('/v1/decisions', {
          method: 'POST',
          headers: { 'x-api-key': API_TOKEN, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'test-model', input: 'pick one', options: ['a', 'b'],
          }),
        }, env),
      },
    ]

    for (const call of calls) {
      const response = await call.request()
      const body = await response.clone().text()
      assert.equal(response.status, 200, `${call.surface} should succeed: ${body}`)
      const row = await db.prepare(
        `SELECT a.token_id, a.surface
         FROM freellm_usage_events u
         LEFT JOIN freellm_usage_attribution a ON a.request_id = u.request_id
         WHERE u.user_id = ? ORDER BY u.rowid DESC LIMIT 1`,
      ).bind(userId).first<{ token_id: string | null; surface: string | null }>()
      assert.deepEqual(
        row,
        { token_id: TOKEN_ID, surface: call.surface },
        `${call.surface} usage attribution`,
      )
    }

    const spoofed = await openAiRoutes.request('/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${API_TOKEN}`,
        'Content-Type': 'application/json',
        'x-hasit-internal-surface': 'decisions',
        'x-hasit-internal-surface-token': 'guess',
      },
      body: JSON.stringify({ model: 'test-model', messages: [{ role: 'user', content: 'hi' }] }),
    }, env)
    assert.equal(spoofed.status, 200)
    const spoofedRow = await db.prepare(
      `SELECT a.token_id, a.surface
       FROM freellm_usage_events u
       LEFT JOIN freellm_usage_attribution a ON a.request_id = u.request_id
       WHERE u.user_id = ? ORDER BY u.rowid DESC LIMIT 1`,
    ).bind(userId).first<{ token_id: string | null; surface: string | null }>()
    assert.deepEqual(
      spoofedRow,
      { token_id: TOKEN_ID, surface: 'chat' },
      'a caller cannot select a surface with a guessed internal header',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('usage API reports per-key and per-surface totals, filters, and attributed recent rows', async () => {
  const userId = await seedUser(db, { balanceCredits: 500 })
  const now = Date.now()
  await db.prepare('DELETE FROM freellm_api_tokens WHERE id IN (?, ?, ?)')
    .bind('tok_usage_a', 'tok_usage_b', 'tok_usage_other').run()
  await db.prepare(
    `INSERT OR IGNORE INTO freellm_users
     (id, email, username, referral_code, balance_credits, role, email_verified, created_at, updated_at)
     VALUES ('other_usage_user', 'other-usage@example.com', 'otherusage', 'othercode',
       0, 'user', 1, ?, ?)`,
  ).bind(now, now).run()
  await db.batch([
    db.prepare(`INSERT INTO freellm_api_tokens
      (id, user_id, label, token_prefix, token_hash, created_at)
      VALUES ('tok_usage_a', ?, 'laptop', 'fl_aaaa…', 'hash-a', ?)`).bind(userId, now),
    db.prepare(`INSERT INTO freellm_api_tokens
      (id, user_id, label, token_prefix, token_hash, created_at)
      VALUES ('tok_usage_b', ?, 'ci', 'fl_bbbb…', 'hash-b', ?)`).bind(userId, now),
    db.prepare(`INSERT INTO freellm_api_tokens
      (id, user_id, label, token_prefix, token_hash, created_at)
      VALUES ('tok_usage_other', 'other_usage_user', 'secret-other', 'fl_othe…', 'hash-other', ?)`)
      .bind(now),
  ])

  const insertEvent = async (input: {
    id: string
    requestId: string
    ownerId: string
    provider: string
    tokens: number
    credits: number
    tokenId: string | null
    surface: string | null
    createdAt: number
  }) => {
    const statements = [
      db.prepare(
        `INSERT INTO freellm_usage_events
         (id, request_id, user_id, model, provider, source, input_tokens, output_tokens,
          total_tokens, credits_charged, status, key_mode, latency_ms, created_at)
         VALUES (?, ?, ?, 'test-model', ?, 'reported', ?, ?, ?, ?, 'completed', 'pool', 12, ?)`,
      ).bind(
        input.id, input.requestId, input.ownerId, input.provider,
        input.tokens, input.tokens, input.tokens, input.credits, input.createdAt,
      ),
    ]
    if (input.tokenId || input.surface) {
      statements.push(
        db.prepare(
          `INSERT INTO freellm_usage_attribution (request_id, token_id, surface, created_at)
           VALUES (?, ?, ?, ?)`,
        ).bind(input.requestId, input.tokenId, input.surface, input.createdAt),
      )
    }
    await db.batch(statements)
  }
  await insertEvent({ id: 'usage_a1', requestId: 'req_a1', ownerId: userId, provider: 'Provider A', tokens: 100, credits: 100, tokenId: 'tok_usage_a', surface: 'responses', createdAt: now - 4000 })
  await insertEvent({ id: 'usage_a2', requestId: 'req_a2', ownerId: userId, provider: 'Provider B', tokens: 50, credits: 50, tokenId: 'tok_usage_a', surface: 'anthropic', createdAt: now - 3000 })
  await insertEvent({ id: 'usage_b1', requestId: 'req_b1', ownerId: userId, provider: 'Provider C', tokens: 25, credits: 25, tokenId: 'tok_usage_b', surface: 'chat', createdAt: now - 2000 })
  await insertEvent({ id: 'usage_legacy', requestId: 'req_legacy', ownerId: userId, provider: 'Old Provider', tokens: 10, credits: 10, tokenId: null, surface: null, createdAt: now - 5000 })
  await insertEvent({ id: 'usage_other', requestId: 'req_other', ownerId: 'other_usage_user', provider: 'Other Provider', tokens: 900, credits: 9999, tokenId: 'tok_usage_other', surface: 'chat', createdAt: now - 1000 })

  const getUsage = (query = '') => economyRoutes.request(
    `/api/usage${query}`,
    { headers: { Authorization: `Bearer ${jwt}` } },
    env,
  )

  const allResponse = await getUsage()
  assert.equal(allResponse.status, 200)
  const all = await allResponse.json() as {
    totals: { credits_spent: number; messages: number }
    filters: { token_id: string | null; surface: string | null }
    per_key: Array<{
      token_id: string | null
      key_label: string | null
      token_prefix: string | null
      messages: number
      credits: number
      tokens: number | null
    }>
    per_surface: Array<{ surface: string; messages: number; credits: number }>
    recent: Array<Record<string, unknown>>
  }
  assert.equal(all.totals.credits_spent, 185)
  assert.equal(all.totals.messages, 4)
  assert.deepEqual(all.filters, { token_id: null, surface: null })

  const keyA = all.per_key.find((row) => row.token_id === 'tok_usage_a')
  assert.ok(keyA)
  assert.equal(keyA.key_label, 'laptop')
  assert.equal(keyA.token_prefix, 'fl_aaaa…')
  assert.equal(keyA.messages, 2)
  assert.equal(keyA.credits, 150)
  assert.equal(keyA.tokens, 150)
  const keyB = all.per_key.find((row) => row.token_id === 'tok_usage_b')
  assert.equal(keyB?.key_label, 'ci')
  assert.equal(keyB?.credits, 25)
  const unattributed = all.per_key.find((row) => row.token_id === null)
  assert.equal(unattributed?.credits, 10)

  const surfaces = Object.fromEntries(all.per_surface.map((row) => [row.surface, row]))
  assert.equal(surfaces.responses.credits, 100)
  assert.equal(surfaces.anthropic.credits, 50)
  assert.equal(surfaces.chat.credits, 25)
  assert.equal(surfaces.unknown.credits, 10)

  const latest = all.recent[0]
  assert.equal(latest.request_id, 'req_b1')
  assert.equal(latest.provider, 'Provider C')
  assert.equal(latest.key_mode, 'pool')
  assert.equal(latest.token_id, 'tok_usage_b')
  assert.equal(latest.key_label, 'ci')
  assert.equal(latest.token_prefix, 'fl_bbbb…')
  assert.equal(latest.surface, 'chat')
  assert.ok(!all.recent.some((row) => row.request_id === 'req_other'), 'another user\'s rows never appear')

  const byKeyResponse = await getUsage('?token_id=tok_usage_a')
  assert.equal(byKeyResponse.status, 200)
  const byKey = await byKeyResponse.json() as typeof all
  assert.equal(byKey.totals.credits_spent, 150)
  assert.equal(byKey.totals.messages, 2)
  assert.deepEqual(byKey.filters, { token_id: 'tok_usage_a', surface: null })
  assert.equal(byKey.recent.length, 2)
  assert.ok(byKey.recent.every((row) => row.token_id === 'tok_usage_a'))
  assert.ok(byKey.per_key.every((row) => row.token_id === 'tok_usage_a'))

  const bySurfaceResponse = await getUsage('?surface=anthropic')
  assert.equal(bySurfaceResponse.status, 200)
  const bySurface = await bySurfaceResponse.json() as typeof all
  assert.equal(bySurface.totals.credits_spent, 50)
  assert.equal(bySurface.totals.messages, 1)
  assert.deepEqual(bySurface.filters, { token_id: null, surface: 'anthropic' })
  assert.equal(bySurface.recent.length, 1)
  assert.equal(bySurface.recent[0].request_id, 'req_a2')
  assert.deepEqual(bySurface.per_surface.map((row) => row.surface), ['anthropic'])

  const unattributedResponse = await getUsage('?token_id=none')
  assert.equal(unattributedResponse.status, 200)
  const unattributedOnly = await unattributedResponse.json() as typeof all
  assert.equal(unattributedOnly.totals.credits_spent, 10)
  assert.equal(unattributedOnly.recent.length, 1)
  assert.equal(unattributedOnly.recent[0].request_id, 'req_legacy')

  const invalid = await getUsage('?surface=bogus')
  assert.equal(invalid.status, 400)
  assert.equal((await invalid.json() as { error: string }).error, 'invalid_input')
})

test('usage export carries attribution fields and respects the same filters', async () => {
  const getExport = (query: string) => economyRoutes.request(
    `/api/usage/export${query}`,
    { headers: { Authorization: `Bearer ${jwt}` } },
    env,
  )

  const jsonResponse = await getExport('?format=json&token_id=tok_usage_a')
  assert.equal(jsonResponse.status, 200)
  const exported = await jsonResponse.json() as {
    filters: { token_id: string | null; surface: string | null }
    events: Array<Record<string, unknown>>
    per_key: Array<{ token_id: string | null; key_label: string | null }>
    per_surface: Array<{ surface: string; credits: number }>
  }
  assert.deepEqual(exported.filters, { token_id: 'tok_usage_a', surface: null })
  assert.equal(exported.events.length, 2)
  assert.ok(exported.events.every((event) =>
    event.token_id === 'tok_usage_a' && event.key_label === 'laptop' && event.request_id
  ))
  assert.equal(exported.events[0].request_id, 'req_a2')
  assert.equal(exported.events[0].surface, 'anthropic')
  assert.equal(exported.events[0].provider, 'Provider B')
  assert.ok(exported.per_key.some((row) => row.token_id === 'tok_usage_a' && row.key_label === 'laptop'))
  assert.ok(exported.per_surface.some((row) => row.surface === 'responses' && row.credits === 100))

  const csvResponse = await getExport('?format=csv&surface=responses')
  assert.equal(csvResponse.status, 200)
  const csv = await csvResponse.text()
  const lines = csv.split('\n')
  for (const column of ['request_id', 'provider', 'surface', 'token_id', 'key_label']) {
    assert.ok(lines[0].split(',').includes(column), `CSV header includes ${column}`)
  }
  assert.equal(lines.length, 2, 'only the matching request is exported')
  assert.ok(lines[1].includes('req_a1'))
  assert.ok(lines[1].includes('Provider A'))
  assert.ok(lines[1].includes('responses'))
  assert.ok(lines[1].includes('tok_usage_a'))
  assert.ok(lines[1].includes('laptop'))
})
