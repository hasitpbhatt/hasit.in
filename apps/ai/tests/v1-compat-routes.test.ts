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

async function addProvider(id: string, supportsStreaming: number, capabilities: string[] = []): Promise<void> {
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
    db.prepare(`INSERT INTO freellm_upstream_models (upstream_provider_id, upstream_model, capabilities, supports_streaming)
      VALUES (?, 'anthropic-model', ?, ?)`).bind(id, JSON.stringify(capabilities), supportsStreaming),
    db.prepare(`INSERT INTO freellm_model_providers
      (id, model_id, upstream_provider_id, upstream_model, priority, active, messages_served, created_at, updated_at)
      VALUES (?, 'model_test', ?, 'anthropic-model', 0, 1, 0, ?, ?)`).bind(`mapping-${id}`, id, now, now),
  ])
}

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

const testTool = {
  type: 'function',
  function: {
    name: 'get_current_time',
    description: 'Get the current time.',
    parameters: { type: 'object', properties: { timezone: { type: 'string' } } },
  },
}

const toolCallStreamChunks = [
  'data: {"choices":[{"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_abc","type":"function","function":{"name":"get_current_time","arguments":""}}]}}]}\n\n',
  'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"timezone\\":"}}]}}]}\n\n',
  'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"UTC\\"}"}}]}}]}\n\n',
  'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":12,"completion_tokens":6,"total_tokens":18}}\n\n',
  'data: [DONE]\n\n',
]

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

test('/v1/chat/completions aggregates streamed tool calls and forwards tools upstream', async () => {
  await addProvider('prov-tools-nonstream', 1, ['tools'])
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return sseResponse(toolCallStreamChunks)
  }) as typeof fetch
  try {
    const response = await chatCompletionsRequest({
      messages: [{ role: 'user', content: 'what time is it?' }],
      tools: [testTool],
      tool_choice: 'auto',
      parallel_tool_calls: false,
      stream: false,
    })
    assert.equal(response.status, 200)
    assert.deepEqual(upstreamBody.tools, [testTool])
    assert.equal(upstreamBody.tool_choice, 'auto')
    assert.equal(upstreamBody.parallel_tool_calls, false)
    const body = await response.json() as {
      choices: Array<{ message: { content: string | null; tool_calls: unknown[] }; finish_reason: string }>
      usage: { total_tokens: number }
      freellm: { credits_charged: number }
    }
    assert.equal(body.choices[0].message.content, null)
    assert.deepEqual(body.choices[0].message.tool_calls, [
      {
        id: 'call_abc',
        type: 'function',
        function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' },
      },
    ])
    assert.equal(body.choices[0].finish_reason, 'tool_calls')
    assert.equal(body.usage.total_tokens, 18)
    assert.equal(body.freellm.credits_charged, 18)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1/chat/completions streams tool_call deltas and bills tool-call-only turns', async () => {
  await addProvider('prov-tools-stream', 1, ['tools'])
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return sseResponse(toolCallStreamChunks)
  }) as typeof fetch
  try {
    const response = await chatCompletionsRequest({
      messages: [{ role: 'user', content: 'what time is it?' }],
      tools: [testTool],
      stream: true,
    })
    assert.equal(response.status, 200)
    assert.deepEqual(upstreamBody.tools, [testTool])
    const text = await response.text()
    assert.match(text, /"tool_calls":\[\{"index":0,"id":"call_abc"/)
    assert.match(text, /"name":"get_current_time"/)
    assert.match(text, /"finish_reason":"tool_calls"/)
    assert.match(text, /"usage":\{"prompt_tokens":12,"completion_tokens":6,"total_tokens":18\}/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1/chat/completions forwards assistant tool_calls and tool results upstream', async () => {
  await addProvider('prov-tools-history', 1, ['tools'])
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return sseResponse([
      'data: {"choices":[{"delta":{"content":"It is noon UTC."}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":20,"completion_tokens":5,"total_tokens":25}}\n\n',
      'data: [DONE]\n\n',
    ])
  }) as typeof fetch
  try {
    const response = await chatCompletionsRequest({
      messages: [
        { role: 'user', content: 'what time is it?' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            { id: 'call_abc', type: 'function', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } },
          ],
        },
        { role: 'tool', tool_call_id: 'call_abc', content: '{"iso":"2026-01-01T12:00:00.000Z"}' },
      ],
      tools: [testTool],
      stream: false,
    })
    assert.equal(response.status, 200)
    const messages = upstreamBody.messages as Array<Record<string, unknown>>
    assert.deepEqual(messages.map((message) => message.role), ['user', 'assistant', 'tool'])
    assert.equal(messages[1].content, '')
    assert.deepEqual(messages[1].tool_calls, [
      { id: 'call_abc', type: 'function', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } },
    ])
    assert.deepEqual(messages[2], {
      role: 'tool',
      content: '{"iso":"2026-01-01T12:00:00.000Z"}',
      tool_call_id: 'call_abc',
    })
    const body = await response.json() as { choices: Array<{ message: { content: string } }> }
    assert.equal(body.choices[0].message.content, 'It is noon UTC.')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1/chat/completions rejects tools when no config supports them and validates tool payloads', async () => {
  await addProvider('prov-no-tools', 1)
  const originalFetch = globalThis.fetch
  let called = false
  globalThis.fetch = (async () => {
    called = true
    throw new Error('upstream should not be called when tools are rejected')
  }) as typeof fetch
  try {
    const unsupported = await chatCompletionsRequest({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [testTool],
      stream: false,
    })
    assert.equal(unsupported.status, 400)
    const unsupportedBody = await unsupported.json() as { error: { code: string; message: string } }
    assert.equal(unsupportedBody.error.code, 'tools_unsupported')
    assert.match(unsupportedBody.error.message, /tool calling/)

    const invalidTools = await chatCompletionsRequest({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function', function: { name: 'bad name' } }],
      stream: false,
    })
    assert.equal(invalidTools.status, 400)
    assert.equal((await invalidTools.json() as { error: { code: string } }).error.code, 'invalid_tools')

    const invalidChoice = await chatCompletionsRequest({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [testTool],
      tool_choice: { type: 'function', function: { name: 'missing' } },
      stream: false,
    })
    assert.equal(invalidChoice.status, 400)
    assert.equal((await invalidChoice.json() as { error: { code: string } }).error.code, 'invalid_tool_choice')

    const invalidMessage = await chatCompletionsRequest({
      messages: [{ role: 'user', content: 'hi' }, { role: 'tool', content: 'result' }],
      tools: [testTool],
      stream: false,
    })
    assert.equal(invalidMessage.status, 400)
    assert.equal((await invalidMessage.json() as { error: { code: string } }).error.code, 'invalid_messages')

    for (const extra of [{ functions: [{ name: 'lookup' }] }, { function_call: 'auto' }]) {
      const legacy = await chatCompletionsRequest({
        messages: [{ role: 'user', content: 'hi' }],
        stream: false,
        ...extra,
      })
      assert.equal(legacy.status, 400)
      const legacyBody = await legacy.json() as { error: { code: string; message: string } }
      assert.equal(legacyBody.error.code, 'unsupported_option')
      assert.match(legacyBody.error.message, /tools/)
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

test('/v1/messages supports tool use and forwards tools to the pool', async () => {
  await addProvider('prov-anthropic-tools', 1, ['tools'])
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return sseResponse(toolCallStreamChunks)
  }) as typeof fetch
  try {
    const response = await messagesRequest({
      tools: [{
        name: 'get_current_time',
        description: 'Get the current time.',
        input_schema: { type: 'object', properties: { timezone: { type: 'string' } } },
      }],
      tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content: 'what time is it in UTC?' }],
    })
    assert.equal(response.status, 200)
    assert.deepEqual(upstreamBody.tools, [testTool])
    assert.equal(upstreamBody.tool_choice, 'auto')
    const body = await response.json() as {
      type: string
      stop_reason: string
      content: Array<Record<string, unknown>>
    }
    assert.equal(body.type, 'message')
    assert.equal(body.stop_reason, 'tool_use')
    assert.deepEqual(body.content, [
      { type: 'tool_use', id: 'call_abc', name: 'get_current_time', input: { timezone: 'UTC' } },
    ])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1/messages forwards tool_result follow-ups as tool messages', async () => {
  await addProvider('prov-anthropic-tools-history', 1, ['tools'])
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return sseResponse([
      'data: {"choices":[{"delta":{"content":"It is noon UTC."}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":20,"completion_tokens":5,"total_tokens":25}}\n\n',
      'data: [DONE]\n\n',
    ])
  }) as typeof fetch
  try {
    const response = await messagesRequest({
      tools: [{
        name: 'get_current_time',
        description: 'Get the current time.',
        input_schema: { type: 'object', properties: { timezone: { type: 'string' } } },
      }],
      messages: [
        { role: 'user', content: 'what time is it in UTC?' },
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'get_current_time', input: { timezone: 'UTC' } }],
        },
        {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '{"iso":"2026-01-01T12:00:00.000Z"}' }],
        },
      ],
    })
    assert.equal(response.status, 200)
    const messages = upstreamBody.messages as Array<Record<string, unknown>>
    assert.deepEqual(messages.map((message) => message.role), ['user', 'assistant', 'tool'])
    assert.deepEqual(messages[1].tool_calls, [
      { id: 'toolu_1', type: 'function', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } },
    ])
    assert.deepEqual(messages[2], {
      role: 'tool',
      content: '{"iso":"2026-01-01T12:00:00.000Z"}',
      tool_call_id: 'toolu_1',
    })
    const body = await response.json() as { content: Array<{ type: string; text: string }> }
    assert.deepEqual(body.content, [{ type: 'text', text: 'It is noon UTC.' }])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1/responses supports function tools and function_call follow-up history', async () => {
  await addProvider('prov-responses-tools', 1, ['tools'])
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return sseResponse(toolCallStreamChunks)
  }) as typeof fetch
  const responsesTool = {
    type: 'function',
    name: 'get_current_time',
    description: 'Get the current time.',
    parameters: { type: 'object', properties: { timezone: { type: 'string' } } },
  }
  const post = (body: Record<string, unknown>) => openAiRoutes.request('/v1/responses', {
    method: 'POST',
    headers: { 'x-api-key': API_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'test-model', ...body }),
  }, env)
  try {
    const response = await post({
      input: 'what time is it?',
      tools: [responsesTool],
      tool_choice: 'auto',
    })
    assert.equal(response.status, 200)
    assert.deepEqual(upstreamBody.tools, [testTool])
    assert.equal(upstreamBody.tool_choice, 'auto')
    const body = await response.json() as {
      output: Array<Record<string, unknown>>
      output_text: string
    }
    assert.equal(body.output_text, '')
    assert.equal(body.output.length, 1)
    assert.equal(body.output[0].type, 'function_call')
    assert.equal(body.output[0].call_id, 'call_abc')
    assert.equal(body.output[0].name, 'get_current_time')
    assert.equal(body.output[0].arguments, '{"timezone":"UTC"}')

    globalThis.fetch = (async (_input, init) => {
      upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"It is noon UTC."}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":20,"completion_tokens":5,"total_tokens":25}}\n\n',
        'data: [DONE]\n\n',
      ])
    }) as typeof fetch
    const followUp = await post({
      input: [
        { role: 'user', content: 'what time is it?' },
        { type: 'function_call', call_id: 'call_abc', name: 'get_current_time', arguments: '{"timezone":"UTC"}' },
        { type: 'function_call_output', call_id: 'call_abc', output: '{"iso":"2026-01-01T12:00:00.000Z"}' },
      ],
      tools: [responsesTool],
    })
    assert.equal(followUp.status, 200)
    const messages = upstreamBody.messages as Array<Record<string, unknown>>
    assert.deepEqual(messages.map((message) => message.role), ['user', 'assistant', 'tool'])
    assert.deepEqual(messages[1].tool_calls, [
      { id: 'call_abc', type: 'function', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } },
    ])
    assert.deepEqual(messages[2], {
      role: 'tool',
      content: '{"iso":"2026-01-01T12:00:00.000Z"}',
      tool_call_id: 'call_abc',
    })
    const followUpBody = await followUp.json() as { output_text: string }
    assert.equal(followUpBody.output_text, 'It is noon UTC.')
  } finally {
    globalThis.fetch = originalFetch
  }
})

// Regression: Responses clients that omit `type` on a flat function tool
// were rejected with `tools[0].type must be "function"`, and built-in tools
// at tools[4] produced the same generic message without naming the type.
test('/v1/responses tolerates a missing function-tool type and names unsupported tool types', async () => {
  await addProvider('prov-responses-missing-type', 1, ['tools'])
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return sseResponse([
      'data: {"choices":[{"delta":{"content":"It is noon UTC."}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":20,"completion_tokens":5,"total_tokens":25}}\n\n',
      'data: [DONE]\n\n',
    ])
  }) as typeof fetch
  const post = (body: Record<string, unknown>) => openAiRoutes.request('/v1/responses', {
    method: 'POST',
    headers: { 'x-api-key': API_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'test-model', ...body }),
  }, env)
  try {
    const missingType = await post({
      input: 'what time is it?',
      tools: [{
        name: 'get_current_time',
        description: 'Get the current time.',
        parameters: { type: 'object', properties: { timezone: { type: 'string' } } },
      }],
    })
    assert.equal(missingType.status, 200)
    assert.deepEqual(upstreamBody.tools, [testTool], 'missing-type flat tool canonicalizes to a function tool')

    const builtin = await post({
      input: 'search the web',
      tools: [
        { type: 'function', name: 'a', parameters: { type: 'object', properties: {} } },
        { type: 'function', name: 'b', parameters: { type: 'object', properties: {} } },
        { type: 'function', name: 'c', parameters: { type: 'object', properties: {} } },
        { type: 'function', name: 'd', parameters: { type: 'object', properties: {} } },
        { type: 'web_search' },
      ],
    })
    assert.equal(builtin.status, 400)
    const body = await builtin.json() as { error?: { message?: string } }
    assert.match(body.error?.message ?? '', /tools\[4\]\.type "web_search" is not supported; only function tools/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

// Robustness bundle: out-of-range sampling params are rejected at the
// gateway (like /v1/responses) instead of being forwarded to upstreams
// that 400 and cool down.
test('/v1/chat/completions rejects out-of-range temperature and top_p', async () => {
  await addProvider('prov-temp-bounds', 1, ['tools'])
  const originalFetch = globalThis.fetch
  let called = false
  globalThis.fetch = (async () => { called = true; return Response.json({}) }) as typeof fetch
  try {
    const badTemp = await chatCompletionsRequest({ messages: [{ role: 'user', content: 'hi' }], temperature: 3 })
    assert.equal(badTemp.status, 400)
    const tempBody = await badTemp.json() as { error?: { message?: string } }
    assert.match(tempBody.error?.message ?? '', /temperature must be between 0 and 2/)

    const badTopP = await chatCompletionsRequest({ messages: [{ role: 'user', content: 'hi' }], top_p: -1 })
    assert.equal(badTopP.status, 400)
    const topPBody = await badTopP.json() as { error?: { message?: string } }
    assert.match(topPBody.error?.message ?? '', /top_p must be between 0 and 1/)
    assert.equal(called, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1/chat/completions returns tool calls from a non-streaming upstream', async () => {
  await addProvider('prov-tools-upstream-json', 0, ['tools'])
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(JSON.stringify({
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: 'call_json',
            type: 'function',
            function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' },
          }],
        },
        finish_reason: 'tool_calls',
      }],
      usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    const response = await chatCompletionsRequest({
      messages: [{ role: 'user', content: 'what time is it?' }],
      tools: [testTool],
      stream: false,
    })
    assert.equal(response.status, 200)
    assert.deepEqual(upstreamBody.tools, [testTool])
    const body = await response.json() as {
      choices: Array<{ message: { content: string | null; tool_calls: unknown[] }; finish_reason: string }>
      usage: { total_tokens: number }
    }
    assert.equal(body.choices[0].message.content, null)
    assert.deepEqual(body.choices[0].message.tool_calls, [
      {
        id: 'call_json',
        type: 'function',
        function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' },
      },
    ])
    assert.equal(body.choices[0].finish_reason, 'tool_calls')
    assert.equal(body.usage.total_tokens, 14)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1/messages streams tool_use blocks with input_json_delta', async () => {
  await addProvider('prov-anthropic-tools-stream', 1, ['tools'])
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return sseResponse(toolCallStreamChunks)
  }) as typeof fetch
  try {
    const response = await messagesRequest({
      tools: [{
        name: 'get_current_time',
        description: 'Get the current time.',
        input_schema: { type: 'object', properties: { timezone: { type: 'string' } } },
      }],
      tool_choice: { type: 'tool', name: 'get_current_time' },
      stream: true,
      messages: [{ role: 'user', content: 'what time is it in UTC?' }],
    })
    assert.equal(response.status, 200)
    assert.deepEqual(upstreamBody.tools, [testTool])
    assert.deepEqual(upstreamBody.tool_choice, { type: 'function', function: { name: 'get_current_time' } })
    const text = await response.text()
    assert.match(text, /event: content_block_start/)
    assert.match(text, /"type":"tool_use"/)
    assert.match(text, /"type":"input_json_delta"/)
    assert.match(text, /"partial_json":"\{\\"timezone\\":\\"UTC\\"\}"/)
    assert.match(text, /"stop_reason":"tool_use"/)
    assert.match(text, /event: message_stop/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/v1/chat/completions reports finish_reason tool_calls when an upstream says stop', async () => {
  await addProvider('prov-tools-stop-reason', 1, ['tools'])
  const originalFetch = globalThis.fetch
  const chunks = [
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_stop","type":"function","function":{"name":"get_current_time","arguments":"{}"}}]},"finish_reason":"stop"}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}\n\n',
    'data: [DONE]\n\n',
  ]
  globalThis.fetch = (async () => sseResponse(chunks)) as typeof fetch
  try {
    const response = await chatCompletionsRequest({
      messages: [{ role: 'user', content: 'time?' }],
      tools: [testTool],
      stream: false,
    })
    assert.equal(response.status, 200)
    const body = await response.json() as {
      choices: Array<{ finish_reason: string; message: { tool_calls: unknown[] } }>
    }
    assert.equal(body.choices[0].finish_reason, 'tool_calls')
    assert.equal(body.choices[0].message.tool_calls.length, 1)

    const streamed = await chatCompletionsRequest({
      messages: [{ role: 'user', content: 'time?' }],
      tools: [testTool],
      stream: true,
    })
    assert.equal(streamed.status, 200)
    const text = await streamed.text()
    assert.match(text, /"finish_reason":"tool_calls"/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('emulated calls are returned as OpenAI and Anthropic streaming events', async () => {
  await addProvider('prov-emulated-stream', 1, ['tools-shim'])
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { stream: boolean; tools?: unknown }
    assert.equal(body.stream, false)
    assert.equal(body.tools, undefined)
    return Response.json({ choices: [{ message: { role: 'assistant', content: '<tool_call>{"name":"get_current_time","arguments":{"timezone":"UTC"}}</tool_call>' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } })
  }) as typeof fetch
  try {
    const openai = await chatCompletionsRequest({ messages: [{ role: 'user', content: 'time?' }], tools: [testTool], stream: true })
    assert.equal(openai.status, 200)
    assert.match(openai.headers.get('content-type') ?? '', /text\/event-stream/)
    const stream = await openai.text()
    assert.match(stream, /"tool_calls"/)
    assert.match(stream, /"finish_reason":"tool_calls"/)
    assert.doesNotMatch(stream, /<tool_call>/)
    const anthropic = await messagesRequest({ tools: [{ name: 'get_current_time', input_schema: testTool.function.parameters }], stream: true })
    assert.equal(anthropic.status, 200)
    const events = await anthropic.text()
    assert.match(events, /"type":"tool_use"/)
    assert.match(events, /"stop_reason":"tool_use"/)
  } finally { globalThis.fetch = originalFetch }
})

test('cancelled buffered tool stream settles as aborted, not completed', async () => {
  await addProvider('prov-shim-cancel-before', 0, ['tools-shim'])
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { role: 'assistant', content: '<tool_call>{"name":"get_current_time","arguments":{}}</tool_call>' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } })) as typeof fetch
  try {
    const response = await chatCompletionsRequest({ messages: [{ role: 'user', content: 'time?' }], tools: [testTool], stream: true })
    assert.equal(response.status, 200)
    assert.ok(response.body)
    await response.body.cancel()
    const event = await db.prepare("SELECT status, source FROM freellm_usage_events WHERE provider = 'prov-shim-cancel-before'").first<{ status: string; source: string }>()
    assert.equal(event?.status, 'aborted')
    assert.equal(event?.source, 'flat_rate')
  } finally { globalThis.fetch = originalFetch }
})

test('buffered stream cancellation after first chunk is aborted exactly once', async () => {
  await addProvider('prov-shim-cancel-after', 0, ['tools-shim'])
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { role: 'assistant', content: '<tool_call>{"name":"get_current_time","arguments":{}}</tool_call>' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } })) as typeof fetch
  try {
    const response = await chatCompletionsRequest({ messages: [{ role: 'user', content: 'time?' }], tools: [testTool], stream: true })
    const reader = response.body!.getReader()
    const first = await reader.read()
    assert.equal(first.done, false)
    assert.match(new TextDecoder().decode(first.value), /tool_calls/)
    await reader.cancel()
    const events = await db.prepare("SELECT status, source FROM freellm_usage_events WHERE provider = 'prov-shim-cancel-after'").all<{ status: string; source: string }>()
    assert.deepEqual(events.results, [{ status: 'aborted', source: 'flat_rate' }])
  } finally { globalThis.fetch = originalFetch }
})

test('fully read buffered stream settles reported usage exactly once', async () => {
  await addProvider('prov-shim-complete', 0, ['tools-shim'])
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { role: 'assistant', content: '<tool_call>{"name":"get_current_time","arguments":{}}</tool_call>' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } })) as typeof fetch
  try {
    const response = await chatCompletionsRequest({ messages: [{ role: 'user', content: 'time?' }], tools: [testTool], stream: true, stream_options: { include_usage: true } })
    const text = await response.text()
    assert.match(text, /"total_tokens":18/)
    assert.match(text, /data: \[DONE\]/)
    const events = await db.prepare("SELECT status, source, credits_charged FROM freellm_usage_events WHERE provider = 'prov-shim-complete'").all<{ status: string; source: string; credits_charged: number }>()
    assert.deepEqual(events.results, [{ status: 'completed', source: 'reported', credits_charged: 18 }])
  } finally { globalThis.fetch = originalFetch }
})

test('structured output with active tools does not route to a text-only shim', async () => {
  await addProvider('prov-shim-structured', 0, ['tools-shim'])
  const originalFetch = globalThis.fetch
  let called = false
  globalThis.fetch = (async () => { called = true; return Response.json({}) }) as typeof fetch
  try {
    const response = await chatCompletionsRequest({ messages: [{ role: 'user', content: 'time?' }], tools: [testTool], tool_choice: 'required', response_format: { type: 'json_object' } })
    assert.equal(response.status, 400)
    const body = await response.json() as { error: { code: string } }
    assert.equal(body.error.code, 'unsupported_option')
    assert.equal(called, false)
  } finally { globalThis.fetch = originalFetch }
})

test('structured tool requests never fall back from native to shim', async () => {
  await addProvider('prov-native-structured', 0, ['tools'])
  await addProvider('prov-shim-structured-fallback', 0, ['tools-shim'])
  const now = Date.now()
  await db.batch([
    db.prepare("UPDATE freellm_upstream_providers SET base_url = 'https://native.example/v1' WHERE id = 'prov-native-structured'"),
    db.prepare("UPDATE freellm_upstream_providers SET base_url = 'https://shim.example/v1' WHERE id = 'prov-shim-structured-fallback'"),
    db.prepare("INSERT INTO freellm_model_providers (id, model_id, upstream_provider_id, upstream_model, priority, active, messages_served, created_at, updated_at) VALUES ('mapping-native-structured', 'model_test', 'prov-native-structured', 'anthropic-model', 0, 1, 0, ?, ?)").bind(now, now),
  ])
  const originalFetch = globalThis.fetch
  const hosts: string[] = []
  globalThis.fetch = (async (input) => {
    hosts.push(new URL(String(input)).host)
    return new Response('unavailable', { status: 503 })
  }) as typeof fetch
  try {
    const response = await chatCompletionsRequest({ messages: [{ role: 'user', content: 'time?' }], tools: [testTool], tool_choice: 'required', response_format: { type: 'json_object' } })
    assert.equal(response.status, 502)
    assert.deepEqual(hosts, ['native.example'])
  } finally { globalThis.fetch = originalFetch }
})

test('shim permits JSON output with tools explicitly disabled', async () => {
  await addProvider('prov-shim-structured-none', 0, ['tools-shim'])
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return Response.json({ choices: [{ message: { role: 'assistant', content: '{"ok":true}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } })
  }) as typeof fetch
  try {
    const response = await chatCompletionsRequest({ messages: [{ role: 'user', content: 'say ok' }], tools: [testTool], tool_choice: 'none', response_format: { type: 'json_object' } })
    assert.equal(response.status, 200)
    assert.deepEqual(upstreamBody.response_format, { type: 'json_object' })
    assert.equal(upstreamBody.tools, undefined)
    const body = await response.json() as { choices: Array<{ message: { content: string } }> }
    assert.deepEqual(JSON.parse(body.choices[0].message.content), { ok: true })
  } finally { globalThis.fetch = originalFetch }
})

test('v1 reserves for the emulated prompt before calling upstream', async () => {
  await addProvider('prov-v1-shim-reserve', 0, ['tools-shim'])
  await db.prepare("UPDATE freellm_users SET balance_credits = 1500 WHERE id = 'user_test'").run()
  const originalFetch = globalThis.fetch
  let called = false
  globalThis.fetch = (async () => { called = true; return Response.json({}) }) as typeof fetch
  try {
    const response = await chatCompletionsRequest({ max_tokens: 1, tools: [testTool], messages: [
      { role: 'user', content: 'read result' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_large', type: 'function', function: { name: 'get_current_time', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call_large', content: '"'.repeat(4000) },
    ] })
    assert.equal(response.status, 402)
    assert.equal(called, false)
  } finally {
    globalThis.fetch = originalFetch
    await db.prepare("UPDATE freellm_users SET balance_credits = 100000 WHERE id = 'user_test'").run()
  }
})
