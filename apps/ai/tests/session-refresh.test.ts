import { test } from 'node:test'
import assert from 'node:assert/strict'
import { refreshAccessToken } from '../src/lib/session-refresh'

test('refreshAccessToken posts to the central freellm refresh endpoint and shares one in-flight request', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async (input, init) => {
    calls += 1
    assert.equal(String(input), 'https://auth.hasit.in/refresh/freellm')
    assert.equal(init?.method, 'POST')
    assert.equal(init?.credentials, 'include')
    return Response.json({ accessToken: 'fresh-token' })
  }) as typeof fetch
  try {
    const [a, b] = await Promise.all([refreshAccessToken(), refreshAccessToken()])
    assert.equal(a, 'fresh-token')
    assert.equal(b, 'fresh-token')
    assert.equal(calls, 1, 'concurrent refresh attempts share one request')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('refreshAccessToken returns null on an expired session or network failure', async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'No refresh token' }), { status: 401 })) as typeof fetch
    assert.equal(await refreshAccessToken(), null)

    globalThis.fetch = (async () => { throw new Error('network down') }) as typeof fetch
    assert.equal(await refreshAccessToken(), null)
  } finally {
    globalThis.fetch = originalFetch
  }
})
