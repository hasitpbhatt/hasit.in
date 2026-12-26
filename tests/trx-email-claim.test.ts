import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      if (specifier.startsWith('.') && !/\.[cm]?[jt]sx?$/.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context)
      }
      throw error
    }
  },
})

const { claimRoutes } = await import('../src/apps/trx/routes/claim.ts')
const { createClaimSession } = await import('../src/middleware/session.ts')
const { createTrxReferralLink } = await import('../src/lib/trx-referrals.ts')
const { ensureTrxHpTestSchema } = await import('./helpers/trx-sqlite.ts')

type SqlValue = string | number | null

function createD1(db: DatabaseSync) {
  function prepare(sql: string) {
    let values: SqlValue[] = []
    const statement = {
      bind(...bindings: SqlValue[]) {
        values = bindings
        return statement
      },
      async first<T>() {
        return (db.prepare(sql).get(...values as never[]) as T | undefined) ?? null
      },
      async all<T>() {
        return { results: db.prepare(sql).all(...values as never[]) as T[] }
      },
      async run() {
        const result = db.prepare(sql).run(...values as never[])
        return { success: true, meta: { changes: Number(result.changes) } }
      },
      execute() {
        return db.prepare(sql).run(...values as never[])
      },
    }
    return statement
  }
  return {
    prepare,
    async batch(statements: Array<ReturnType<typeof prepare>>) {
      db.exec('BEGIN')
      try {
        const results = statements.map((statement) => {
          const result = statement.execute() as { changes?: number }
          return { meta: { changes: result.changes ?? 0 } }
        })
        db.exec('COMMIT')
        return results
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  } as unknown as D1Database
}

function pem(label: string, bytes: ArrayBuffer): string {
  const binary = Array.from(new Uint8Array(bytes), (byte) => String.fromCharCode(byte)).join('')
  const base64 = btoa(binary)
  const lines = base64.match(/.{1,64}/g)?.join('\n') ?? base64
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----`
}

async function runClaim(
  recipient: string,
  options: {
    ref?: string
    prepareReferral?: (db: DatabaseSync) => Promise<string>
    setup?: (db: DatabaseSync) => void | Promise<void>
  } = {}
) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync(new URL('../migrations/010_trx_faucet.sql', import.meta.url), 'utf8'))
  sqlite.exec(readFileSync(new URL('../migrations/011_trx_streaks.sql', import.meta.url), 'utf8'))
  sqlite.exec(readFileSync(new URL('../migrations/022_trx_private_referrals.sql', import.meta.url), 'utf8'))
  ensureTrxHpTestSchema(sqlite)
  await options.setup?.(sqlite)
  const db = createD1(sqlite)
  const ref = options.prepareReferral ? await options.prepareReferral(sqlite) : options.ref || ''
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const env = {
    DB: db,
    ENVIRONMENT: 'test',
    FAUCETPAY_API_KEY: 'test-key',
    TURNSTILE_SECRET: 'test-secret',
    JWT_PRIVATE_KEY: pem('PRIVATE KEY', await crypto.subtle.exportKey('pkcs8', keys.privateKey)),
    JWT_PUBLIC_KEY: pem('PUBLIC KEY', await crypto.subtle.exportKey('spki', keys.publicKey)),
  } as unknown as Parameters<typeof createClaimSession>[0]
  const session = await createClaimSession(env, '')
  const form = new FormData()
  form.set('address', recipient)
  if (ref) form.set('ref', ref)
  form.set('session', session.token)
  form.set('csrf', session.csrf)
  form.set('cf-turnstile-response', 'test-turnstile')
  const providerRequests: Array<{ url: string; body: string }> = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = input instanceof URL ? input.href : typeof input === 'string' ? input : input.url
    if (url.includes('challenges.cloudflare.com')) return Response.json({ success: true })
    if (url.includes('faucetpay.io')) {
      providerRequests.push({ url, body: String(init?.body ?? '') })
      return Response.json({ status: 200, message: 'OK', payout_id: 12345 })
    }
    throw new Error(`Unexpected fetch: ${url}`)
  }
  try {
    const response = await claimRoutes.request('/', {
      method: 'POST',
      headers: { Host: 'trx.hasit.in', 'CF-Connecting-IP': '203.0.113.10' },
      body: form,
    }, env)
    const claim = sqlite.prepare('SELECT address FROM trx_claimlog ORDER BY id DESC LIMIT 1').get() as { address?: string } | undefined
    const attribution = sqlite.prepare('SELECT ref_id FROM trx_addresses WHERE address = ?').get(recipient.trim().toLowerCase()) as { ref_id?: number } | undefined
    return { status: response.status, providerRequests, claimAddress: claim?.address ?? null, refId: attribution?.ref_id ?? null }
  } finally {
    globalThis.fetch = originalFetch
    sqlite.close()
  }
}

test('claim route sends a normalized FaucetPay email recipient', async () => {
  const result = await runClaim('  User+Rewards@Example.COM  ')
  assert.equal(result.status, 302)
  assert.equal(result.claimAddress, 'user+rewards@example.com')
  assert.equal(result.providerRequests.length, 1)
  const body = new URLSearchParams(result.providerRequests[0].body)
  assert.equal(body.get('to'), 'user+rewards@example.com')
  assert.equal(body.get('currency'), 'TRX')
  assert.equal(body.get('api_key'), 'test-key')
})

test('claim route rejects TRON as a new payout destination', async () => {
  const recipient = 'TWPnFsyZ1v4AAxoZvtWyhdeGaZPbs8Rn7J'
  const result = await runClaim(recipient)
  assert.equal(result.status, 303)
  assert.equal(result.claimAddress, null)
  assert.equal(result.providerRequests.length, 0)
})

test('the retired email block does not disable email-only claims', async () => {
  const result = await runClaim('person@example.com', {
    setup(db) {
      db.prepare("INSERT OR REPLACE INTO trx_settings (name, value) VALUES ('disallow_email_claiming', 'on')").run()
    },
  })
  assert.equal(result.status, 302)
  assert.equal(result.claimAddress, 'person@example.com')
})

test('an opaque email referral link keeps email out of the URL and pays 50%', async () => {
  let referralLink = ''
  const result = await runClaim('claimant@example.com', {
    async prepareReferral(db) {
      const created = await createTrxReferralLink(createD1(db), 'Referrer@Example.COM', 'trx.hasit.in')
      referralLink = created.link
      return new URL(created.link).searchParams.get('r')!
    },
  })
  assert.equal(result.status, 302)
  assert.ok(referralLink)
  assert.equal(referralLink.includes('referrer@example.com'), false)
  assert.equal(result.providerRequests.length, 2)
  const claimBody = new URLSearchParams(result.providerRequests[0].body)
  const referralBody = new URLSearchParams(result.providerRequests[1].body)
  assert.equal(claimBody.get('to'), 'claimant@example.com')
  assert.equal(referralBody.get('to'), 'referrer@example.com')
  assert.equal(Number(referralBody.get('amount')), Math.floor(Number(claimBody.get('amount')) * 50 / 100))
  assert.ok(result.refId)
})

test('legacy TRON referral links still resolve and pay the legacy destination', async () => {
  const legacy = 'TWPnFsyZ1v4AAxoZvtWyhdeGaZPbs8Rn7J'
  const result = await runClaim('claimant@example.com', {
    async prepareReferral(db) {
      db.prepare('INSERT INTO trx_refs (address) VALUES (?)').run(legacy)
      return legacy
    },
  })
  assert.equal(result.status, 302)
  assert.equal(result.providerRequests.length, 2)
  const claimBody = new URLSearchParams(result.providerRequests[0].body)
  const referralBody = new URLSearchParams(result.providerRequests[1].body)
  assert.equal(referralBody.get('to'), legacy)
  assert.equal(Number(referralBody.get('amount')), Math.floor(Number(claimBody.get('amount')) * 50 / 100))
  assert.ok(result.refId)
})
