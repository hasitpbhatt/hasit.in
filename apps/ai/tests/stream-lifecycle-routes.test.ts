import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { D1Database } from '@cloudflare/workers-types'
import { signJWT } from '../../../src/lib/auth/jwt'
import chatRoutes from '../functions/routes/chat'
import openAiRoutes from '../functions/routes/openai'
import { encryptSecret, sha256Hex } from '../functions/lib/crypto'
import type { Bindings } from '../functions/lib/types'
import { createTestDb, seedUser } from './helpers/db'

let db: D1Database
let dispose: () => Promise<void>
let env: Bindings
let chatJwt: string
const userId = 'user_test'
const API_TOKEN = 'fl_0123456789abcdef0123456789abcdef'

before(async () => {
  const created = await createTestDb()
  db = created.db
  dispose = created.dispose
  const user = await seedUser(db, { balanceCredits: 100_000 })
  assert.equal(user, userId)

  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const pem = (label: string, bytes: ArrayBuffer) => {
    const binary = Array.from(new Uint8Array(bytes), (byte) => String.fromCharCode(byte)).join('')
    const base64 = btoa(binary)
    return `-----BEGIN ${label}-----\n${base64.match(/.{1,64}/g)?.join('\n')}\n-----END ${label}-----`
  }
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
  chatJwt = await signJWT({
    sub: 'subject-stream-test', email: 'test@example.com', name: 'Stream Test', picture: '',
    scope: 'freellm', app: 'freellm', email_verified: true,
  }, env as unknown as Parameters<typeof signJWT>[1])

  await db.prepare(
    `INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, created_at)
     VALUES ('tok_stream_test', ?, 'test', 'fl_0123…', ?, ?)`,
  ).bind(userId, await sha256Hex(API_TOKEN), Date.now()).run()
})

after(async () => dispose?.())

async function addProvider(id: string): Promise<void> {
  const now = Date.now()
  const encrypted = await encryptSecret('stream-test-key', env.ENCRYPTION_KEY)
  // Keep this test deterministic: round-robin would otherwise be free to pick
  // one of the earlier scenario's still-active provider mappings.
  await db.prepare("DELETE FROM freellm_model_providers WHERE model_id = 'model_test'").run()
  await db.batch([
    db.prepare(`INSERT INTO freellm_upstream_providers
      (id, label, base_url, status, consecutive_failures, created_at, updated_at)
      VALUES (?, ?, 'https://stream.example/v1', 'live', 0, ?, ?)`).bind(id, id, now, now),
    db.prepare(`INSERT INTO freellm_upstream_keys
      (id, upstream_provider_id, label, api_key_ciphertext, api_key_iv, status, consecutive_failures, priority, created_at, updated_at)
      VALUES (?, ?, 'test', ?, ?, 'live', 0, 0, ?, ?)`).bind(`key-${id}`, id, encrypted.ciphertext, encrypted.iv, now, now),
    db.prepare(`INSERT INTO freellm_upstream_models (upstream_provider_id, upstream_model, supports_streaming)
      VALUES (?, 'stream-model', 1)`).bind(id),
    db.prepare(`INSERT INTO freellm_model_providers
      (id, model_id, upstream_provider_id, upstream_model, priority, active, messages_served, created_at, updated_at)
      VALUES (?, 'model_test', ?, 'stream-model', 0, 1, 0, ?, ?)`).bind(`mapping-${id}`, id, now, now),
  ])
}

function streamResponse(mode: 'abort' | 'error'): Response {
  let controllerRef: ReadableStreamDefaultController<Uint8Array>
  let pulls = 0
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"hello"}}]}\n\n'))
    },
    pull() {
      pulls += 1
      // Give the route two readable chunks before exercising the lifecycle
      // branch. The abort case must stay open until the client cancels it;
      // the error case fails on the following read.
      if (pulls === 1) {
        controllerRef.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"hello"}}]}\n\n'))
      } else if (mode === 'error') {
        controllerRef.error(new Error('simulated upstream stream read error'))
      }
    },
  })
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

async function exerciseRoute(route: 'chat' | 'openai', mode: 'abort' | 'error', providerId: string) {
  await addProvider(providerId)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => streamResponse(mode)) as typeof fetch
  try {
    const response = route === 'chat'
      ? await chatRoutes.request('/api/chat', {
          method: 'POST',
          headers: { Authorization: `Bearer ${chatJwt}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'test-model', messages: [{ role: 'user', content: 'hi' }], request_id: `req-${providerId}` }),
        }, env)
      : await openAiRoutes.request('/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${API_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'test-model', messages: [{ role: 'user', content: 'hi' }], stream: true, max_tokens: 10 }),
        }, env)
    assert.equal(response.status, 200)
    const reader = response.body?.getReader()
    assert.ok(reader)
    const first = await reader.read()
    assert.equal(first.done, false, 'read one accepted stream chunk before interrupting it')
    const second = await reader.read()
    assert.equal(second.done, false)
    assert.match(new TextDecoder().decode(second.value), /hello/, `${route} should pass through upstream content before interruption`)
    if (mode === 'abort') await reader.cancel()
    else {
      let failure: unknown
      for (;;) {
        try {
          const next = await reader.read()
          if (next.done) break
        } catch (error) {
          failure = error
          break
        }
      }
      assert.ok(failure, 'the stream should surface its simulated upstream read error')
    }
  } finally {
    globalThis.fetch = originalFetch
  }
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const count = await db.prepare('SELECT COUNT(*) AS count FROM freellm_provider_attempts WHERE provider_id = ?')
      .bind(providerId).first<{ count: number }>()
    if ((count?.count ?? 0) >= 2) break
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  const rows = await db.prepare(
    `SELECT outcome, error_category FROM freellm_provider_attempts
     WHERE provider_id = ? ORDER BY created_at`,
  ).bind(providerId).all<{ outcome: string; error_category: string }>()
  assert.deepEqual(rows.results, [
    { outcome: 'success', error_category: 'success' },
    { outcome: 'failure', error_category: mode === 'abort' ? 'stream_interrupted' : 'upstream_server_error' },
  ], `${route} ${mode} should keep one acceptance event and one lifecycle failure; telemetry=${JSON.stringify(await db.prepare('SELECT provider_id, outcome, error_category FROM freellm_provider_attempts').all())}`)
}

test('both chat routes record one lifecycle failure after accepted stream aborts and read errors', async () => {
  for (const route of ['chat', 'openai'] as const) {
    for (const mode of ['abort', 'error'] as const) {
      await exerciseRoute(route, mode, `provider_${route}_${mode}`)
    }
  }
})
