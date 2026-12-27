import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { D1Database } from '@cloudflare/workers-types'
import { signJWT } from '../../../src/lib/auth/jwt'
import adminRoutes from '../functions/routes/admin'
import type { Bindings } from '../functions/lib/types'
import { createTestDb, seedUser } from './helpers/db'

// Regression (pragmaplaybook debug loop): setting an alias's
// max_output_tokens to 256,000 in Admin failed validation because the
// gateway capped the field at 200,000 in both the admin API and the
// AdminModels form. Modern long-context models legitimately advertise
// 256k output budgets, so the cap is now 1,000,000 on both sides.
// Context window has no upper bound in code (positive integer only) —
// these tests also pin that 1M/2M contexts save successfully.

let db: D1Database
let dispose: () => Promise<void>
let env: Bindings
let jwt: string

before(async () => {
  const created = await createTestDb()
  db = created.db
  dispose = created.dispose
  await seedUser(db, { balanceCredits: 10_000_000 })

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
  jwt = await signJWT({
    sub: 'subject-model-limits-test',
    email: 'test@example.com',
    name: 'Model Limits Test',
    picture: '',
    scope: 'freellm',
    app: 'freellm',
    email_verified: true,
  }, env as unknown as Parameters<typeof signJWT>[1])
})

after(async () => dispose?.())

async function asAdmin<T>(fn: () => Promise<T>): Promise<T> {
  await db.prepare("UPDATE freellm_users SET role = 'admin' WHERE id = 'user_test'").run()
  try {
    return await fn()
  } finally {
    await db.prepare("UPDATE freellm_users SET role = 'user' WHERE id = 'user_test'").run()
  }
}

function adminRequest(path: string, method: string, body: Record<string, unknown>) {
  return adminRoutes.request(path, {
    method,
    headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, env)
}

test('admin PATCH accepts max_output_tokens 256000 and a 1M context window', async () => {
  await asAdmin(async () => {
    const response = await adminRequest('/api/admin/models/model_test', 'PATCH', {
      max_output_tokens: 256_000,
      context_window: 1_000_000,
    })
    const text = await response.text()
    assert.equal(response.status, 200, text)
    const row = await db.prepare('SELECT max_output_tokens, context_window FROM freellm_models WHERE id = ?')
      .bind('model_test')
      .first<{ max_output_tokens: number; context_window: number | null }>()
    assert.equal(row?.max_output_tokens, 256_000)
    assert.equal(row?.context_window, 1_000_000)
  })
})

test('admin POST accepts an alias with max_output_tokens 256000', async () => {
  await asAdmin(async () => {
    const response = await adminRequest('/api/admin/models', 'POST', {
      label: 'Big Output Model',
      slug: 'big-output-model',
      max_output_tokens: 256_000,
      context_window: 2_000_000,
    })
    const text = await response.text()
    assert.equal(response.status, 201, text)
    const row = await db.prepare('SELECT max_output_tokens, context_window FROM freellm_models WHERE slug = ?')
      .bind('big-output-model')
      .first<{ max_output_tokens: number; context_window: number | null }>()
    assert.equal(row?.max_output_tokens, 256_000)
    assert.equal(row?.context_window, 2_000_000)
  })
})

test('admin validation still rejects output budgets above the raised cap', async () => {
  await asAdmin(async () => {
    const response = await adminRequest('/api/admin/models/model_test', 'PATCH', { max_output_tokens: 1_000_001 })
    assert.equal(response.status, 400)
  })
})

test('AdminModels form uses the same raised output cap as the API', () => {
  const source = readFileSync('./src/components/AdminModels.tsx', 'utf8')
  assert.ok(source.includes('1_000_000'), 'form should allow up to 1,000,000 output tokens')
  assert.ok(!source.includes('200_000'), 'form must not keep the old 200,000 cap')
})
