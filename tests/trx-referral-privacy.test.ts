import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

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

const { createTrxTestDb, asTrxD1 } = await import('./helpers/trx-sqlite.ts')
const { createTrxReferralLink, resolveTrxReferral, hashTrxReferralToken } = await import('../src/lib/trx-referrals.ts')
const { apiRoutes } = await import('../src/apps/trx/routes/api.ts')
const { claimRoutes } = await import('../src/apps/trx/routes/claim.ts')
const { createClaimSession } = await import('../src/middleware/session')

function pem(label: string, bytes: ArrayBuffer): string {
  const binary = Array.from(new Uint8Array(bytes), (byte) => String.fromCharCode(byte)).join('')
  const base64 = btoa(binary)
  return `-----BEGIN ${label}-----\n${base64.match(/.{1,64}/g)?.join('\n') ?? base64}\n-----END ${label}-----`
}

let testKeys: Promise<CryptoKeyPair> | undefined

async function testEnv(db: ReturnType<typeof createTrxTestDb>) {
  testKeys ??= crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const keys = await testKeys
  return {
    DB: asTrxD1(db),
    ENVIRONMENT: 'test',
    FAUCETPAY_API_KEY: 'test-key',
    TURNSTILE_SITE_KEY: 'test-site',
    TURNSTILE_SECRET: 'test-secret',
    JWT_PRIVATE_KEY: pem('PRIVATE KEY', await crypto.subtle.exportKey('pkcs8', keys.privateKey)),
    JWT_PUBLIC_KEY: pem('PUBLIC KEY', await crypto.subtle.exportKey('spki', keys.publicKey)),
  } as unknown as Parameters<typeof createClaimSession>[0]
}

test('private referral tokens resolve by hash and never accept raw email in r', async () => {
  const sqlite = createTrxTestDb()
  try {
    const db = asTrxD1(sqlite)
    const created = await createTrxReferralLink(db, 'Person@Example.COM', 'trx.hasit.in')
    const token = new URL(created.link).searchParams.get('r')!
    assert.ok(token.startsWith('r_'))
    assert.equal(created.link.includes('person@example.com'), false)
    assert.equal(created.link.includes('Person@Example.COM'), false)

    const stored = sqlite.prepare('SELECT token_hash, ref_id FROM trx_referral_tokens').get() as { token_hash: string; ref_id: number }
    assert.notEqual(stored.token_hash, token)
    assert.equal(stored.token_hash, await hashTrxReferralToken(token))
    const resolved = await resolveTrxReferral(db, token)
    assert.equal(resolved?.recipient.value, 'person@example.com')
    assert.equal(resolved?.recipient.kind, 'email')
    assert.equal(resolved?.refId, stored.ref_id)
    assert.equal(await resolveTrxReferral(db, 'person@example.com'), null)

    const legacy = 'TWPnFsyZ1v4AAxoZvtWyhdeGaZPbs8Rn7J'
    sqlite.prepare('INSERT INTO trx_refs (address) VALUES (?)').run(legacy)
    const legacyResolved = await resolveTrxReferral(db, legacy)
    assert.equal(legacyResolved?.recipient.value, legacy)
    assert.equal(legacyResolved?.legacy, true)
  } finally {
    sqlite.close()
  }
})

test('claim page keeps referral identity opaque and strips raw email referral URLs', async () => {
  const sqlite = createTrxTestDb()
  const originalFetch = globalThis.fetch
  try {
    const env = await testEnv(sqlite)
    const created = await createTrxReferralLink(asTrxD1(sqlite), 'person@example.com', 'trx.hasit.in')
    const token = new URL(created.link).searchParams.get('r')!
    globalThis.fetch = async (input) => {
      const url = input instanceof URL ? input.href : typeof input === 'string' ? input : input.url
      if (url.includes('faucetpay.io')) {
        return Response.json({ status: 200, balance: '0', balance_bitcoin: '0', currency: 'TRX' })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }

    const response = await claimRoutes.request(`/?r=${encodeURIComponent(token)}`, {
      headers: { Host: 'trx.hasit.in', 'CF-Connecting-IP': '203.0.113.10' },
    }, env)
    assert.equal(response.status, 200)
    const html = await response.text()
    assert.ok(html.includes(`name="ref" value="${token}"`))
    assert.equal(html.includes('person@example.com'), false)

    const rawEmailResponse = await claimRoutes.request('/?r=person@example.com', {
      headers: { Host: 'trx.hasit.in' },
    }, env)
    assert.equal(rawEmailResponse.status, 308)
    assert.equal(rawEmailResponse.headers.get('Location'), '/')
  } finally {
    globalThis.fetch = originalFetch
    sqlite.close()
  }
})

test('referral API returns only opaque links and masked public recipient labels', async () => {
  const sqlite = createTrxTestDb()
  try {
    const env = await testEnv(sqlite)
    const malformed = await apiRoutes.request('/referral', {
      method: 'POST',
      headers: { Host: 'trx.hasit.in', 'Content-Type': 'application/json' },
      body: 'null',
    }, env)
    assert.equal(malformed.status, 400)
    const session = await createClaimSession(env, '')
    const response = await apiRoutes.request('/referral', {
      method: 'POST',
      headers: { Host: 'trx.hasit.in', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'Person@Example.COM', session: session.token, csrf: session.csrf }),
    }, env)
    assert.equal(response.status, 200)
    const created = await response.json() as { link: string }
    assert.equal(created.link.includes('person@example.com'), false)
    const token = new URL(created.link).searchParams.get('r')!
    const ref = sqlite.prepare('SELECT id FROM trx_refs WHERE address = ?').get('person@example.com') as { id: number }
    const emptyStats = await apiRoutes.request(`/referral/${token}`, { headers: { Host: 'trx.hasit.in' } }, env)
    assert.equal((await emptyStats.json() as { referredCount: number }).referredCount, 0)
    const now = Math.floor(Date.now() / 1000)
    sqlite.prepare('INSERT INTO trx_claimlog (address, ip, time, reward) VALUES (?, ?, ?, ?)')
      .run('person@example.com', '203.0.113.10', now, 12_000)
    sqlite.prepare('INSERT INTO trx_addresses (address, last_used, ref_id) VALUES (?, ?, ?)')
      .run('friend@example.com', now, ref.id)

    const statsResponse = await apiRoutes.request(`/referral/${token}`, { headers: { Host: 'trx.hasit.in' } }, env)
    assert.equal(statsResponse.status, 200)
    const stats = await statsResponse.json() as { address: string; referredUsers: Array<{ address: string }> }
    assert.equal(stats.address, 'p…@example.com')
    assert.equal(stats.referredUsers[0].address, 'f…@example.com')
    assert.equal(JSON.stringify(stats).includes('person@example.com'), false)
    assert.equal(JSON.stringify(stats).includes('friend@example.com'), false)

    const rawEmailResponse = await apiRoutes.request('/referral/person@example.com', { headers: { Host: 'trx.hasit.in' } }, env)
    assert.equal(rawEmailResponse.status, 400)

    const claimsResponse = await apiRoutes.request('/claims/person@example.com', { headers: { Host: 'trx.hasit.in' } }, env)
    assert.equal(claimsResponse.status, 200)
    const claims = await claimsResponse.json() as { address: string }
    assert.equal(claims.address, 'p…@example.com')
    assert.equal(JSON.stringify(claims).includes('person@example.com'), false)

    sqlite.prepare("INSERT OR REPLACE INTO trx_settings (name, value) VALUES ('disallow_email_claiming', 'on')").run()
    const eligibilityResponse = await apiRoutes.request('/eligibility/Person@Example.COM', { headers: { Host: 'trx.hasit.in' } }, env)
    assert.equal(eligibilityResponse.status, 200)
    assert.equal((await eligibilityResponse.json() as { eligible: boolean }).eligible, true)
    const tronEligibility = await apiRoutes.request('/eligibility/TWPnFsyZ1v4AAxoZvtWyhdeGaZPbs8Rn7J', {
      headers: { Host: 'trx.hasit.in' },
    }, env)
    assert.equal((await tronEligibility.json() as { eligible: boolean }).eligible, false)
  } finally {
    sqlite.close()
  }
})
