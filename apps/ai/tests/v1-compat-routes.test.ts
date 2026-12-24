import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { D1Database } from '@cloudflare/workers-types'
import openAiRoutes from '../functions/routes/openai'
import { encryptSecret, sha256Hex } from '../functions/lib/crypto'
import type { Bindings } from '../functions/lib/types'
import { createTestDb, seedUser } from './helpers/db'

let db: D1Database
let dispose: () => Promise<void>
let env: Bindings
const API_TOKEN = 'fl_0123456789abcdef0123456789abcdef'

before(async () => {
  const created = await createTestDb()
  db = created.db
  dispose = created.dispose
  await seedUser(db, { balanceCredits: 100_000 })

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
  } as unknown as Bindings

  await db.prepare(
    `INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, created_at)
     VALUES ('tok_anthropic', 'user_test', 'test', 'fl_0123…', ?, ?)`,
  ).bind(await sha256Hex(API_TOKEN), Date.now()).run()
})

after(async () => dispose?.())

async function addProvider(id: string, supportsStreaming: number): Promise<void> {
  const now = Date.now()
  const encrypted = await encryptSecret('anthropic-test-key', env.ENCRYPTION_KEY)
  await db.prepare("DELETE FROM freellm_model_providers WHERE model_id = 'model_test'").run()
  await db.batch([
    db.prepare(`INSERT INTO freellm_upstream_providers
      (id, label, base_url, status, consecutive_failures, created_at, updated_at)
      VALUES (?, ?, 'https://anthropic.example/v1', 'live', 0, ?, ?)`).bind(id, id, now, now),
    db.prepare(`INSERT INTO freellm_upstream_keys
      (id, upstream_provider_id, label, api_key_ciphertext, api_key_iv, status, consecutive_failures, priority, created_at, updated_at)
      VALUES (?, ?, 'test', ?, ?, 'live', 0, 0, ?, ?)`).bind(`key-${id}`, id, encrypted.ciphertext, encrypted.iv, now, now),
    db.prepare(`INSERT INTO freellm_upstream_models (upstream_provider_id, upstream_model, supports_streaming)
      VALUES (?, 'anthropic-model', ?)`).bind(id, supportsStreaming),
    db.prepare(`INSERT INTO freellm_model_providers
      (id, model_id, upstream_provider_id, upstream_model, priority, active, messages_served, created_at, updated_at)
      VALUES (?, 'model_test', ?, 'anthropic-model', 0, 1, 0, ?, ?)`).bind(`mapping-${id}`, id, now, now),
  ])
}

function messagesRequest(body: Record<string, unknown>) {
  return openAiRoutes.request('/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': API_TOKEN, 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: 'test-model', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }], ...body }),
  }, env)
}

function chatCompletionsRequest(body: Record<string, unknown>) {
  return openAiRoutes.request('/v1/chat/completions', {
    method: 'POST',
    headers: { 'x-api-key': API_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'test-model', ...body }),
  }, env)
}

test('/v1/messages returns an Anthropic message for a non-streaming pool call', async () => {
  await addProvider('prov-anthropic-json', 1)
  const originalFetch = globalThis.fetch
  const encoder = new TextEncoder()
  globalThis.fetch = (async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Hello from the pool"}}]}\n\n'))
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":4,"total_tokens":9}}\n\n'))
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })) as typeof fetch
  try {
    const response = await messagesRequest({})
    assert.equal(response.status, 200)
    const body = await response.json() as {
      type: string
      role: string
      content: Array<{ type: string; text: string }>
      stop_reason: string
      usage: { input_tokens: number; output_tokens: number }
      hasit?: { request_id?: string }
    }
    assert.equal(body.type, 'message')
    assert.equal(body.role, 'assistant')
    assert.deepEqual(body.content, [{ type: 'text', text: 'Hello from the pool' }])
    assert.equal(body.stop_reason, 'end_turn')
    assert.deepEqual(body.usage, { input_tokens: 5, output_tokens: 4 })
    assert.ok(body.hasit?.request_id, 'billing receipt is missing')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1/messages streams Anthropic events when the caller asks for a stream', async () => {
  await addProvider('prov-anthropic-sse', 1)
  const originalFetch = globalThis.fetch
  const encoder = new TextEncoder()
  globalThis.fetch = (async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n'))
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3}}\n\n'))
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })) as typeof fetch
  try {
    const response = await messagesRequest({ stream: true })
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/)
    const text = await response.text()
    const names = [...text.matchAll(/event: (\w+)/g)].map(([, name]) => name)
    assert.deepEqual(names, [
      'message_start',
      'content_block_start',
      'content_block_delta',
      'content_block_delta',
      'content_block_stop',
      'message_delta',
      'message_stop',
    ])
    assert.match(text, /"text":"Hel"/)
    assert.match(text, /"stop_reason":"end_turn"/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1/messages maps gateway errors into the Anthropic envelope', async () => {
  const response = await messagesRequest({ model: 'not-a-model' })
  assert.equal(response.status, 404)
  const body = await response.json() as { type: string; error: { type: string; message: string } }
  assert.equal(body.type, 'error')
  assert.equal(body.error.type, 'not_found_error')
  assert.match(body.error.message, /not-a-model/)
})

test('/v1/decisions is wired through the real chat route and x-api-key auth', async () => {
  await addProvider('prov-decisions', 1)
  const originalFetch = globalThis.fetch
  const encoder = new TextEncoder()
  globalThis.fetch = (async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"{\\"decision\\":\\"refund\\",\\"confidence\\":0.7}"}}]}\n\n'))
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}\n\n'))
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })) as typeof fetch
  try {
    const response = await openAiRoutes.request('/v1/decisions', {
      method: 'POST',
      headers: { 'x-api-key': API_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'test-model', input: 'the customer wants their money back', options: ['refund', 'exchange'] }),
    }, env)
    assert.equal(response.status, 200)
    const body = await response.json() as {
      decision: string
      confidence: number
      usage: { total_tokens: number }
      hasit?: { request_id?: string }
    }
    assert.equal(body.decision, 'refund')
    assert.equal(body.confidence, 0.7)
    assert.equal(body.usage.total_tokens, 5)
    assert.ok(body.hasit?.request_id, 'billing receipt is missing')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1/messages auth failures use the Anthropic error envelope', async () => {
  const response = await openAiRoutes.request('/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'test-model', max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }),
  }, env)
  assert.equal(response.status, 401)
  const body = await response.json() as { type: string; error: { type: string; message: string } }
  assert.equal(body.type, 'error')
  assert.equal(body.error.type, 'authentication_error')
  assert.equal(body.error.message, 'Sign in to continue.')
})

test('/v1/decisions auth failures use the OpenAI error envelope', async () => {
  const response = await openAiRoutes.request('/v1/decisions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'test-model', input: 'pick one', options: ['a', 'b'] }),
  }, env)
  assert.equal(response.status, 401)
  const body = await response.json() as { error: { code: string; message: string } }
  assert.equal(body.error.code, 'unauthorized')
  assert.equal(body.error.message, 'Sign in to continue.')
})

test('/v1/responses forwards an x-api-key credential to the inner chat route', async () => {
  const response = await openAiRoutes.request('/v1/responses', {
    method: 'POST',
    headers: { 'x-api-key': API_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'not-a-model', input: 'hi' }),
  }, env)
  assert.equal(response.status, 404)
  assert.equal((await response.json() as { error: { code: string } }).error.code, 'model_not_found')
})

test('/v1/chat/completions normalizes a developer message at index 3 before calling upstream', async () => {
  await addProvider('prov-chat-developer', 1)
  const originalFetch = globalThis.fetch
  const captured: { messages?: Array<{ role: string; content: unknown }> } = {}
  const encoder = new TextEncoder()
  globalThis.fetch = (async (_input, init) => {
    const parsed = JSON.parse(String(init?.body)) as { messages?: Array<{ role: string; content: unknown }> }
    captured.messages = parsed.messages
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'))
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":1,"total_tokens":6}}\n\n'))
        controller.enqueue(encoder.encode('data: [DONE]\n\n'))
        controller.close()
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
  }) as typeof fetch
  try {
    const response = await chatCompletionsRequest({
      // An empty tools array is a common SDK default and stays accepted.
      tools: [],
      messages: [
        { role: 'system', content: 'rules' },
        { role: 'user', content: 'question' },
        { role: 'assistant', content: 'answer' },
        { role: 'developer', content: 'newer instructions' },
      ],
      stream: false,
    })
    assert.equal(response.status, 200)
    assert.deepEqual(captured.messages?.map((message) => message.role), ['system', 'user', 'assistant', 'system'])
    assert.equal(captured.messages?.[3].content, 'newer instructions')
    const body = await response.json() as { choices: Array<{ message: { content: string } }> }
    assert.equal(body.choices[0].message.content, 'ok')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1/chat/completions rejects tool roles before calling upstream', async () => {
  const originalFetch = globalThis.fetch
  let called = false
  globalThis.fetch = (async () => {
    called = true
    throw new Error('upstream should not be called for an unsupported role')
  }) as typeof fetch
  try {
    const response = await chatCompletionsRequest({
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'tool', content: 'tool result', tool_call_id: 'call_1' },
      ],
      stream: false,
    })
    assert.equal(response.status, 400)
    const body = await response.json() as { error: { code: string; message: string } }
    assert.equal(body.error.code, 'invalid_messages')
    assert.match(body.error.message, /messages\[1\]\.role/)
    assert.match(body.error.message, /does not support tools or function calling/)
    assert.equal(called, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1/chat/completions rejects tool request fields before calling upstream', async () => {
  const originalFetch = globalThis.fetch
  let called = false
  globalThis.fetch = (async () => {
    called = true
    throw new Error('upstream should not be called when tools are requested')
  }) as typeof fetch
  try {
    for (const extra of [
      { tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }] },
      { tool_choice: 'auto' },
      { functions: [{ name: 'lookup' }] },
      { function_call: 'auto' },
    ]) {
      const response = await chatCompletionsRequest({
        messages: [{ role: 'user', content: 'hi' }],
        stream: false,
        ...extra,
      })
      assert.equal(response.status, 400)
      const body = await response.json() as { error: { code: string; message: string } }
      assert.equal(body.error.code, 'unsupported_option')
      assert.match(body.error.message, /tools or function calling/)
    }
    assert.equal(called, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1 CORS preflight allows the Anthropic headers', async () => {
  const response = await openAiRoutes.request('/v1/messages', {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://ai.hasit.in',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'x-api-key, anthropic-version, content-type, x-stainless-lang, x-stainless-helper, x-stainless-helper-method, anthropic-dangerous-direct-browser-access',
    },
  }, env)
  assert.ok(response.status === 204 || response.status === 200, `unexpected preflight status ${response.status}`)
  const allowed = (response.headers.get('access-control-allow-headers') ?? '').toLowerCase()
  for (const header of [
    'x-api-key',
    'anthropic-version',
    'content-type',
    'x-stainless-lang',
    'x-stainless-helper',
    'x-stainless-helper-method',
    'anthropic-dangerous-direct-browser-access',
  ]) {
    assert.match(allowed, new RegExp(header))
  }
})

test('/v1/messages rejects tools in Anthropic error shape', async () => {
  const response = await messagesRequest({ tools: [{ name: 'lookup', input_schema: { type: 'object' } }] })
  assert.equal(response.status, 400)
  const body = await response.json() as { type: string; error: { type: string; message: string } }
  assert.equal(body.type, 'error')
  assert.equal(body.error.type, 'invalid_request_error')
  assert.match(body.error.message, /tools are not supported/)
})
