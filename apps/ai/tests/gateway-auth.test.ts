import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { D1Database } from '@cloudflare/workers-types'
import type { Bindings } from '../functions/lib/types'
import openAiRoutes from '../functions/routes/openai'
import { sha256Hex } from '../functions/lib/crypto'
import { signJWT } from '../../../src/lib/auth/jwt'
import { createTestDb } from './helpers/db'

let db: D1Database
let dispose: () => Promise<void>
let env: Bindings
let jwt: string
let otherAppJwt: string

const TOKEN = 'fl_0123456789abcdef0123456789abcdef'
const USER_ID = 'u_gateway_auth_test'

function pem(label: string, bytes: ArrayBuffer): string {
  const binary = Array.from(new Uint8Array(bytes), (byte) => String.fromCharCode(byte)).join('')
  const base64 = btoa(binary)
  const lines = base64.match(/.{1,64}/g)?.join('\n') ?? base64
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----`
}

/** Calls the real /v1 router; a 404 model_not_found means auth succeeded. */
function postChat(headers: Record<string, string>) {
  return openAiRoutes.request(
    '/v1/chat/completions',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({
        model: 'alias-that-does-not-exist',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    },
    env,
  )
}

before(async () => {
  const created = await createTestDb()
  db = created.db
  dispose = created.dispose

  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])
  env = {
    DB: db,
    RATE_LIMITER: {} as never,
    freellm_sessions: {
      get: async () => null,
      put: async () => undefined,
      delete: async () => undefined,
    },
    ENVIRONMENT: 'test',
    ENCRYPTION_KEY: 'test-encryption-key',
    JWT_PRIVATE_KEY: pem('PRIVATE KEY', await crypto.subtle.exportKey('pkcs8', keys.privateKey)),
    JWT_PUBLIC_KEY: pem('PUBLIC KEY', await crypto.subtle.exportKey('spki', keys.publicKey)),
  }

  const now = Date.now()
  await db
    .prepare(
      `INSERT INTO freellm_users (
        id, email, username, display_name, avatar_url, password_hash, referral_code,
        role, tier, email_verified, balance_credits, referred_by, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, NULL, NULL, ?, 'user', 'free', 1, 0, NULL, ?, ?)`,
    )
    .bind(USER_ID, 'gateway-auth@example.com', 'gateway_auth', 'gwauth01', now, now)
    .run()

  await db
    .prepare(
      `INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, last_used_at, created_at)
       VALUES (?, ?, 'quizify', 'fl_0123…', ?, NULL, ?)`,
    )
    .bind('tok_gateway_auth', USER_ID, await sha256Hex(TOKEN), now)
    .run()

  const base = {
    sub: 'google-subject-gateway',
    email: 'gateway-jwt@example.com',
    name: 'Gateway JWT',
    picture: '',
    scope: 'freellm',
    email_verified: true,
  }
  jwt = await signJWT({ ...base, app: 'study' }, env as unknown as Parameters<typeof signJWT>[1])
  otherAppJwt = await signJWT({ ...base, app: 'trx' }, env as unknown as Parameters<typeof signJWT>[1])
})

after(async () => {
  if (dispose) await dispose()
})

test('gateway rejects a request with no Authorization header in the OpenAI error envelope', async () => {
  const response = await postChat({})
  assert.equal(response.status, 401)
  const body = await response.json() as { error: { code: string; message: string; type: string } }
  assert.equal(body.error.code, 'unauthorized')
  assert.equal(body.error.type, 'invalid_request_error')
  assert.match(body.error.message, /Authorization: Bearer|fl_/)
})

test('gateway rejects an unknown fl_ token without falling through to JWT auth', async () => {
  const response = await postChat({ Authorization: 'Bearer fl_ffffffffffffffffffffffffffffffff' })
  assert.equal(response.status, 401)
  const body = await response.json() as { error: { code: string; message: string } }
  assert.equal(body.error.code, 'unauthorized')
  assert.equal(body.error.message, 'That API token is not valid. Create one on /developers.')
})

test('gateway accepts a valid fl_ API token and attributes usage', async () => {
  const response = await postChat({ Authorization: `Bearer ${TOKEN}` })
  // Auth passed; the request only fails because the alias does not exist.
  assert.equal(response.status, 404)
  assert.equal((await response.json() as { error: { code: string } }).error.code, 'model_not_found')

  const row = await db
    .prepare('SELECT last_used_at FROM freellm_api_tokens WHERE id = ?')
    .bind('tok_gateway_auth')
    .first<{ last_used_at: number | null }>()
  assert.ok(row?.last_used_at, 'token last_used_at should be refreshed')
})

test('gateway accepts an x-api-key credential for Anthropic-shaped clients', async () => {
  const response = await postChat({ 'x-api-key': TOKEN })
  // Auth passed; the request only fails because the alias does not exist.
  assert.equal(response.status, 404)
  assert.equal((await response.json() as { error: { code: string } }).error.code, 'model_not_found')
})

test('gateway rejects an unknown x-api-key token', async () => {
  const response = await postChat({ 'x-api-key': 'fl_ffffffffffffffffffffffffffffffff' })
  assert.equal(response.status, 401)
  const body = await response.json() as { error: { code: string; message: string } }
  assert.equal(body.error.code, 'unauthorized')
  assert.equal(body.error.message, 'That API token is not valid. Create one on /developers.')
})

test('gateway accepts a study-scoped Hasit JWT and provisions the central user', async () => {
  const response = await postChat({ Authorization: `Bearer ${jwt}` })
  assert.equal(response.status, 404)
  assert.equal((await response.json() as { error: { code: string } }).error.code, 'model_not_found')

  const user = await db
    .prepare('SELECT id FROM freellm_users WHERE email = ?')
    .bind('gateway-jwt@example.com')
    .first<{ id: string }>()
  assert.ok(user, 'JWT caller should be provisioned as a freellm user')
})

test('gateway rejects a JWT scoped to a non-gateway app', async () => {
  const response = await postChat({ Authorization: `Bearer ${otherAppJwt}` })
  assert.equal(response.status, 401)
})
