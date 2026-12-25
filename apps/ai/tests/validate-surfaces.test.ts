import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateOpenAiEndpoint } from '../../../src/lib/validator-proxy'
import { aiApp } from '../../../src/apps/ai/index'
import type { Env } from '../../../src/env.d'

const realFetch = globalThis.fetch

function validationEnv(allowed = true): Env {
  const limiter = {
    fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request('https://rate-limiter/consume', init)
      const payload = await request.json() as { key: string; maxRequests: number }
      assert.match(payload.key, /^rl:ai-validator/)
      return Response.json({ allowed, retryAfter: 30, remaining: allowed ? 9 : 0, reset: 0 })
    },
  }
  return {
    ENVIRONMENT: 'test',
    RATE_LIMITER: { idFromName: () => 'global', get: () => limiter },
  } as unknown as Env
}

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext

test('responses surface sends the Responses request shape and validates its output', async () => {
  let seenUrl = ''
  let seenBody: unknown = null
  let seenAuth: string | null = null
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seenUrl = String(input)
    seenBody = JSON.parse(String(init?.body ?? '{}'))
    seenAuth = new Headers(init?.headers).get('authorization')
    return Response.json({
      id: 'resp_1',
      object: 'response',
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'validation passed' }] }],
      output_text: 'validation passed',
    })
  }) as typeof fetch
  try {
    const result = await validateOpenAiEndpoint({
      endpoint: 'https://api.example.com/v1',
      apiKey: 'ephemeral-test-key',
      model: 'example-model',
      prompt: 'Reply with exactly: validation passed',
      surface: 'responses',
    })
    assert.equal(result.ok, true, result.message)
    assert.equal(seenUrl, 'https://api.example.com/v1/responses')
    assert.equal(seenAuth, 'Bearer ephemeral-test-key')
    assert.deepEqual(seenBody, {
      model: 'example-model',
      input: 'Reply with exactly: validation passed',
      max_output_tokens: 16,
    })
    assert.equal(result.debug?.request.url, 'https://api.example.com/v1/responses')
  } finally {
    globalThis.fetch = realFetch
  }
})

test('responses surface rejects a chat-shaped response as invalid', async () => {
  globalThis.fetch = (async () => Response.json({
    choices: [{ message: { content: 'validation passed' } }],
  })) as typeof fetch
  try {
    const result = await validateOpenAiEndpoint({
      endpoint: 'https://api.example.com/v1',
      apiKey: 'ephemeral-test-key',
      model: 'example-model',
      prompt: 'test',
      surface: 'responses',
    })
    assert.equal(result.ok, false)
    assert.equal(result.category, 'invalid_response')
  } finally {
    globalThis.fetch = realFetch
  }
})

test('anthropic surface sends x-api-key, anthropic-version, and the Messages request shape', async () => {
  let seenUrl = ''
  let seenBody: unknown = null
  const seenHeaders: Record<string, string> = {}
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seenUrl = String(input)
    seenBody = JSON.parse(String(init?.body ?? '{}'))
    new Headers(init?.headers).forEach((value, name) => { seenHeaders[name] = value })
    return Response.json({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'validation passed' }],
    })
  }) as typeof fetch
  try {
    const result = await validateOpenAiEndpoint({
      endpoint: 'https://api.anthropic.com/v1',
      apiKey: 'ephemeral-test-key',
      model: 'claude-example',
      prompt: 'Reply with exactly: validation passed',
      surface: 'anthropic',
    })
    assert.equal(result.ok, true, result.message)
    assert.equal(seenUrl, 'https://api.anthropic.com/v1/messages')
    assert.equal(seenHeaders['x-api-key'], 'ephemeral-test-key')
    assert.equal(seenHeaders['anthropic-version'], '2023-06-01')
    assert.equal(seenHeaders.authorization, undefined)
    assert.deepEqual(seenBody, {
      model: 'claude-example',
      max_tokens: 16,
      messages: [{ role: 'user', content: 'Reply with exactly: validation passed' }],
    })
  } finally {
    globalThis.fetch = realFetch
  }
})

test('anthropic surface drops x-api-key on a cross-host redirect', async () => {
  let calls = 0
  let secondKey: string | null = null
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1
    if (calls === 1) {
      return new Response(null, { status: 307, headers: { Location: 'https://redirect.example.net/v1/messages' } })
    }
    secondKey = new Headers(init?.headers).get('x-api-key')
    return Response.json({ content: [{ type: 'text', text: 'OK' }] })
  }) as typeof fetch
  try {
    await validateOpenAiEndpoint({
      endpoint: 'https://api.example.com/v1',
      apiKey: 'temporary-secret',
      model: 'claude-example',
      prompt: 'test',
      surface: 'anthropic',
    })
    assert.equal(secondKey, null)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('decisions surface sends the decision contract request and checks the decision output', async () => {
  let seenUrl = ''
  let seenBody: unknown = null
  const seenHeaders: Record<string, string> = {}
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seenUrl = String(input)
    seenBody = JSON.parse(String(init?.body ?? '{}'))
    new Headers(init?.headers).forEach((value, name) => { seenHeaders[name] = value })
    return Response.json({ decision: 'pass', model: 'example-model' })
  }) as typeof fetch
  try {
    const result = await validateOpenAiEndpoint({
      endpoint: 'https://api.example.com/v1',
      apiKey: 'ephemeral-test-key',
      model: 'example-model',
      prompt: 'Is this a validation test?',
      surface: 'decisions',
    })
    assert.equal(result.ok, true, result.message)
    assert.equal(seenUrl, 'https://api.example.com/v1/decisions')
    assert.equal(seenHeaders['x-api-key'], 'ephemeral-test-key')
    assert.deepEqual(seenBody, {
      model: 'example-model',
      input: 'Is this a validation test?',
      options: ['pass', 'fail'],
      max_tokens: 16,
    })
  } finally {
    globalThis.fetch = realFetch
  }
})

test('decisions surface requires a decision field in the response', async () => {
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { content: 'pass' } }] })) as typeof fetch
  try {
    const result = await validateOpenAiEndpoint({
      endpoint: 'https://api.example.com/v1',
      apiKey: 'ephemeral-test-key',
      model: 'example-model',
      prompt: 'test',
      surface: 'decisions',
    })
    assert.equal(result.ok, false)
    assert.equal(result.category, 'invalid_response')
  } finally {
    globalThis.fetch = realFetch
  }
})

test('validate API carries the selected surface and rejects unknown surfaces', async () => {
  let seenUrl = ''
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    seenUrl = String(input)
    return Response.json({ content: [{ type: 'text', text: 'OK' }] })
  }) as typeof fetch
  try {
    const okResponse = await aiApp.request('/api/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: 'https://api.example.com/v1',
        apiKey: 'secret',
        model: 'claude-example',
        prompt: 'test',
        surface: 'anthropic',
      }),
    }, validationEnv(), ctx)
    assert.equal(okResponse.status, 200)
    assert.equal((await okResponse.json() as { ok: boolean }).ok, true)
    assert.equal(seenUrl, 'https://api.example.com/v1/messages')

    const badResponse = await aiApp.request('/api/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: 'https://api.example.com/v1',
        apiKey: 'secret',
        model: 'm',
        prompt: 'test',
        surface: 'unknown',
      }),
    }, validationEnv(), ctx)
    assert.equal(badResponse.status, 400)
    const badBody = await badResponse.json() as { error: string }
    assert.equal(badBody.error, 'invalid_input')
  } finally {
    globalThis.fetch = realFetch
  }
})

test('Validate UI exposes a surface selector, deep link, and sends the chosen surface', () => {
  const page = require('fs').readFileSync('./src/pages/Validate.tsx', 'utf8') as string
  assert.ok(page.includes('surface'), 'surface state exists')
  for (const surface of ['chat', 'responses', 'anthropic', 'decisions']) {
    assert.ok(page.includes(`'${surface}'`) || page.includes(`"${surface}"`), `offers ${surface}`)
  }
  assert.ok(page.includes('surface-'), 'reads/writes #surface-<id> deep links')
  assert.match(page, /postJson\('\/api\/validate', \{[^}]*surface/, 'submits the surface to the validation API')
})

test('API docs deep-link each surface into Validate', () => {
  const docs = require('fs').readFileSync('./src/pages/ApiDocs.tsx', 'utf8') as string
  assert.ok(docs.includes('/validate#surface-'), 'docs link to the matching Validate surface')
  assert.ok(docs.includes('Test this surface'), 'docs offer a visible per-surface test action')
})
