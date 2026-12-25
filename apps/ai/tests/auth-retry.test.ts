import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchWithAuthRetry } from '../src/lib/auth-fetch'

test('fetchWithAuthRetry refreshes once on 401 and retries with the new token', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ auth: string | null }> = []
  let refreshes = 0
  globalThis.fetch = (async (_input, init) => {
    const auth = new Headers(init?.headers).get('Authorization')
    calls.push({ auth })
    if (calls.length === 1) return new Response('unauthorized', { status: 401 })
    return new Response('ok', { status: 200 })
  }) as typeof fetch
  try {
    let persisted: string | null = null
    const response = await fetchWithAuthRetry('https://example.test/api/me', { headers: { 'X-Test': '1' } }, {
      currentToken: 'expired-token',
      refresh: async () => { refreshes += 1; return 'fresh-token' },
      onToken: (token) => { persisted = token },
    })
    assert.equal(response.status, 200)
    assert.equal(refreshes, 1)
    assert.deepEqual(calls, [{ auth: 'Bearer expired-token' }, { auth: 'Bearer fresh-token' }])
    assert.equal(persisted, 'fresh-token')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('fetchWithAuthRetry does not loop when refresh fails', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response('unauthorized', { status: 401 })
  }) as typeof fetch
  try {
    const response = await fetchWithAuthRetry('https://example.test/api/me', {}, {
      currentToken: 'expired-token',
      refresh: async () => null,
    })
    assert.equal(response.status, 401)
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('shared API and chat stream both use automatic auth retry', () => {
  const read = (p: string) => require('fs').readFileSync(p, 'utf8')
  const api = read('./src/lib/api.ts')
  const chat = read('./src/lib/chat.ts')
  const auth = read('./src/lib/auth.tsx')
  assert.ok(api.includes('fetchWithAuthRetry'))
  assert.ok(chat.includes('fetchWithAuthRetry'))
  assert.ok(auth.includes("addEventListener('hasit:token-refreshed'"))
})
