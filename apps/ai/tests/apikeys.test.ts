import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { D1Database } from '@cloudflare/workers-types'
import type { Bindings } from '../functions/lib/types'
import apiKeyRoutes from '../functions/routes/apikeys'
import { signJWT } from '../../../src/lib/auth/jwt'
import { createTestDb } from './helpers/db'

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
    ENCRYPTION_KEY: 'test-encryption-key',
    JWT_PRIVATE_KEY: pem('PRIVATE KEY', await crypto.subtle.exportKey('pkcs8', keys.privateKey)),
    JWT_PUBLIC_KEY: pem('PUBLIC KEY', await crypto.subtle.exportKey('spki', keys.publicKey)),
  }
  jwt = await signJWT({
    sub: 'google-subject-test',
    email: 'token-test@example.com',
    name: 'Token Test',
    picture: '',
    app: 'freellm',
    scope: 'freellm',
    email_verified: true,
  }, env as unknown as Parameters<typeof signJWT>[1])
})

after(async () => {
  if (dispose) await dispose()
})

test('personal API tokens cannot claim the Fitness-owned label', async () => {
  const response = await apiKeyRoutes.request(
    '/api/tokens',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ label: 'fitness' }),
    },
    env,
  )

  assert.equal(response.status, 400)
  assert.equal((await response.json() as { error: string }).error, 'reserved_label')
  const tokenCount = await db.prepare('SELECT COUNT(*) AS count FROM freellm_api_tokens')
    .first<{ count: number }>()
  assert.equal(tokenCount?.count, 0)
})
