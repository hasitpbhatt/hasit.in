import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { D1Database } from '@cloudflare/workers-types'
import { signJWT } from '../../../src/lib/auth/jwt'
import chatRoutes from '../functions/routes/chat'
import adminRoutes from '../functions/routes/admin'
import openAiRoutes from '../functions/routes/openai'
import { encryptSecret } from '../functions/lib/crypto'
import type { Bindings } from '../functions/lib/types'
import { streamChat, toolRequestPayload, toWireHistory, toWireMessages } from '../src/lib/chat'
import { getClientToolDefinitions, runClientToolCalls } from '../src/lib/tools'
import { createTestDb, seedUser } from './helpers/db'

let db: D1Database
let dispose: () => Promise<void>
let env: Bindings
let chatJwt: string

const testTool = {
  type: 'function',
  function: {
    name: 'get_current_time',
    description: 'Get the current time.',
    parameters: { type: 'object', properties: { timezone: { type: 'string' } } },
  },
}

before(async () => {
  const created = await createTestDb()
  db = created.db
  dispose = created.dispose
  await seedUser(db, { balanceCredits: 100_000 })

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
  chatJwt = await signJWT({
    sub: 'subject-chat-tools-test',
    email: 'test@example.com',
    name: 'Chat Tools Test',
    picture: '',
    scope: 'freellm',
    app: 'freellm',
    email_verified: true,
  }, env as unknown as Parameters<typeof signJWT>[1])
})

after(async () => dispose?.())

async function addProvider(id: string, capabilities: string[], supportsStreaming = 1): Promise<void> {
  const now = Date.now()
  const encrypted = await encryptSecret('chat-tools-key', env.ENCRYPTION_KEY)
  await db.prepare("DELETE FROM freellm_model_providers WHERE model_id = 'model_test'").run()
  await db.batch([
    db.prepare(`INSERT INTO freellm_upstream_providers
      (id, label, base_url, status, consecutive_failures, created_at, updated_at)
      VALUES (?, ?, 'https://chat-tools.example/v1', 'live', 0, ?, ?)`).bind(id, id, now, now),
    db.prepare(`INSERT INTO freellm_upstream_keys
      (id, upstream_provider_id, label, api_key_ciphertext, api_key_iv, status, consecutive_failures, priority, created_at, updated_at)
      VALUES (?, ?, 'test', ?, ?, 'live', 0, 0, ?, ?)`).bind(`key-${id}`, id, encrypted.ciphertext, encrypted.iv, now, now),
    db.prepare(`INSERT INTO freellm_upstream_models (upstream_provider_id, upstream_model, capabilities, supports_streaming)
      VALUES (?, 'chat-tools-model', ?, ?)`).bind(id, JSON.stringify(capabilities), supportsStreaming),
    db.prepare(`INSERT INTO freellm_model_providers
      (id, model_id, upstream_provider_id, upstream_model, priority, active, messages_served, created_at, updated_at)
      VALUES (?, 'model_test', ?, 'chat-tools-model', 0, 1, 0, ?, ?)`).bind(`mapping-${id}`, id, now, now),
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

function chatRequest(body: Record<string, unknown>) {
  return chatRoutes.request('/api/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${chatJwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'test-model',
      request_id: `req-${crypto.randomUUID()}`,
      ...body,
    }),
  }, env)
}

test('/api/chat forwards tools and returns non-streaming tool calls', async () => {
  await addProvider('prov-chat-tools-json', ['tools'], 0)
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
            id: 'call_abc',
            type: 'function',
            function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' },
          }],
        },
        finish_reason: 'tool_calls',
      }],
      usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    const response = await chatRequest({
      messages: [{ role: 'user', content: 'what time is it?' }],
      tools: [testTool],
      tool_choice: 'auto',
    })
    assert.equal(response.status, 200)
    assert.deepEqual(upstreamBody.tools, [testTool])
    assert.equal(upstreamBody.tool_choice, 'auto')
    const body = await response.json() as {
      choices: Array<{ message: { content: string | null; tool_calls: unknown[] }; finish_reason: string }>
      billing: { status: string; credits_charged: number }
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
    assert.equal(body.billing.status, 'completed')
    assert.equal(body.billing.credits_charged, 18)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/api/chat streams tool_call deltas through to the client', async () => {
  await addProvider('prov-chat-tools-stream', ['tools'], 1)
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return sseResponse([
      'data: {"choices":[{"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_abc","type":"function","function":{"name":"get_current_time","arguments":""}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"timezone\\":\\"UTC\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":6,"total_tokens":18}}\n\n',
      'data: [DONE]\n\n',
    ])
  }) as typeof fetch
  try {
    const response = await chatRequest({
      messages: [{ role: 'user', content: 'what time is it?' }],
      tools: [testTool],
    })
    assert.equal(response.status, 200)
    assert.deepEqual(upstreamBody.tools, [testTool])
    const text = await response.text()
    assert.match(text, /"tool_calls":\[\{"index":0,"id":"call_abc"/)
    assert.match(text, /"name":"get_current_time"/)
    assert.match(text, /"finish_reason":"tool_calls"/)
    assert.match(text, /"type":"usage"/)
    assert.match(text, /"type":"settled"/)
    assert.match(text, /data: \[DONE\]/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/api/chat rejects tools for a model with no tool-capable config', async () => {
  await addProvider('prov-chat-no-tools', [])
  const originalFetch = globalThis.fetch
  let called = false
  globalThis.fetch = (async () => {
    called = true
    throw new Error('upstream should not be called')
  }) as typeof fetch
  try {
    const response = await chatRequest({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [testTool],
    })
    assert.equal(response.status, 400)
    const body = await response.json() as { error: string; message: string }
    assert.equal(body.error, 'tools_unsupported')
    assert.match(body.message, /tool calling/)
    assert.equal(called, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/api/chat validates malformed tool payloads and tool messages', async () => {
  await addProvider('prov-chat-tools-validate', ['tools'])
  const originalFetch = globalThis.fetch
  let called = false
  globalThis.fetch = (async () => {
    called = true
    throw new Error('upstream should not be called')
  }) as typeof fetch
  try {
    const badTools = await chatRequest({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function', function: { name: 'bad name' } }],
    })
    assert.equal(badTools.status, 400)
    assert.equal((await badTools.json() as { error: string }).error, 'invalid_input')

    const badChoice = await chatRequest({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [testTool],
      tool_choice: { type: 'function', function: { name: 'missing' } },
    })
    assert.equal(badChoice.status, 400)

    const badToolMessage = await chatRequest({
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'tool', content: 'result' },
      ],
      tools: [testTool],
    })
    assert.equal(badToolMessage.status, 400)
    assert.match((await badToolMessage.json() as { message: string }).message, /tool_call_id/)

    const toolCallsOnUser = await chatRequest({
      messages: [{
        role: 'user',
        content: 'hi',
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_current_time', arguments: '{}' } }],
      }],
      tools: [testTool],
    })
    assert.equal(toolCallsOnUser.status, 400)
    assert.match((await toolCallsOnUser.json() as { message: string }).message, /only valid on assistant messages/)

    assert.equal(called, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/api/models and /v1/models advertise tools only when a serving config supports it', async () => {
  await addProvider('prov-catalog-tools', ['tools'])

  const apiModels = await chatRoutes.request('/api/models', { method: 'GET' }, env)
  assert.equal(apiModels.status, 200)
  const apiBody = await apiModels.json() as { models: Array<{ slug: string; capabilities: string[] }> }
  const apiModel = apiBody.models.find((model) => model.slug === 'test-model')
  assert.ok(apiModel)
  assert.ok(apiModel.capabilities.includes('tools'))

  const v1Models = await openAiRoutes.request('/v1/models', { method: 'GET' }, env)
  assert.equal(v1Models.status, 200)
  const v1Body = await v1Models.json() as { data: Array<{ id: string; capabilities: string[] }> }
  const v1Model = v1Body.data.find((model) => model.id === 'test-model')
  assert.ok(v1Model)
  assert.ok(v1Model.capabilities.includes('tools'))

  await addProvider('prov-catalog-no-tools', [])
  const apiModelsWithout = await chatRoutes.request('/api/models', { method: 'GET' }, env)
  const apiWithout = (await apiModelsWithout.json() as { models: Array<{ slug: string; capabilities: string[] }> })
    .models.find((model) => model.slug === 'test-model')
  assert.equal(apiWithout?.capabilities.includes('tools'), false)

  const v1ModelsWithout = await openAiRoutes.request('/v1/models', { method: 'GET' }, env)
  const v1Without = (await v1ModelsWithout.json() as { data: Array<{ id: string; capabilities: string[] }> })
    .data.find((model) => model.id === 'test-model')
  assert.equal(v1Without?.capabilities.includes('tools'), false)
})

test('/api/chat forwards assistant tool_calls and tool results in follow-up history', async () => {
  await addProvider('prov-chat-tools-history', ['tools'], 0)
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(JSON.stringify({
      choices: [{ index: 0, message: { role: 'assistant', content: 'It is midnight UTC.' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    const response = await chatRequest({
      messages: [
        { role: 'user', content: 'what time is it?' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: 'call_abc',
            type: 'function',
            function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' },
          }],
        },
        { role: 'tool', tool_call_id: 'call_abc', content: '{"iso":"2026-01-01T00:00:00.000Z"}' },
      ],
      tools: [testTool],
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
      content: '{"iso":"2026-01-01T00:00:00.000Z"}',
      tool_call_id: 'call_abc',
    })
    const body = await response.json() as { choices: Array<{ message: { content: string } }> }
    assert.equal(body.choices[0].message.content, 'It is midnight UTC.')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('model catalogs hide tools when only alias metadata claims the capability', async () => {
  // Alias metadata says tools, but the serving upstream config is not tagged.
  await db.prepare("UPDATE freellm_models SET capabilities = '[\"tools\"]' WHERE id = 'model_test'").run()
  try {
    await addProvider('prov-catalog-meta-only', [])
    const apiModels = await chatRoutes.request('/api/models', { method: 'GET' }, env)
    const apiModel = (await apiModels.json() as { models: Array<{ slug: string; capabilities: string[] }> })
      .models.find((model) => model.slug === 'test-model')
    assert.equal(apiModel?.capabilities.includes('tools'), false)

    const v1Models = await openAiRoutes.request('/v1/models', { method: 'GET' }, env)
    const v1Model = (await v1Models.json() as { data: Array<{ id: string; capabilities: string[] }> })
      .data.find((model) => model.id === 'test-model')
    assert.equal(v1Model?.capabilities.includes('tools'), false)
  } finally {
    await db.prepare("UPDATE freellm_models SET capabilities = '[]' WHERE id = 'model_test'").run()
  }
})

test('/api/chat reports finish_reason tool_calls for a non-streaming tool-call turn', async () => {
  await addProvider('prov-chat-tools-stop-reason', ['tools'], 0)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(JSON.stringify({
    choices: [{
      index: 0,
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [{
          id: 'call_stop',
          type: 'function',
          function: { name: 'get_current_time', arguments: '{}' },
        }],
      },
      finish_reason: 'stop',
    }],
    usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch
  try {
    const response = await chatRequest({
      messages: [{ role: 'user', content: 'time?' }],
      tools: [testTool],
    })
    assert.equal(response.status, 200)
    const body = await response.json() as { choices: Array<{ finish_reason: string }> }
    assert.equal(body.choices[0].finish_reason, 'tool_calls')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Chat UI client and /api/chat complete a two-round tool conversation end to end', async () => {
  await addProvider('prov-chat-tools-e2e', ['tools'], 1)
  const originalFetch = globalThis.fetch
  const upstreamBodies: Array<Record<string, unknown>> = []
  let upstreamCalls = 0
  const encoder = new TextEncoder()
  const sse = (events: string[]) => new Response(new ReadableStream({
    start(controller) {
      for (const event of events) controller.enqueue(encoder.encode(event))
      controller.close()
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (url.startsWith('/api/chat')) {
      return chatRoutes.request('/api/chat', init as RequestInit, env)
    }
    upstreamCalls += 1
    upstreamBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
    if (upstreamCalls === 1) {
      return sse([
        'data: {"choices":[{"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_e2e","type":"function","function":{"name":"get_","arguments":""}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"current_time","arguments":"{\\"timezone\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"UTC\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":6,"total_tokens":18}}\n\n',
        'data: [DONE]\n\n',
      ])
    }
    return sse([
      'data: {"choices":[{"delta":{"content":"It is midnight UTC."}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":20,"completion_tokens":5,"total_tokens":25}}\n\n',
      'data: [DONE]\n\n',
    ])
  }) as typeof fetch

  type HistoryEntry = {
    role: string
    content: string
    toolCalls?: Array<{ id: string; name: string; arguments: string; status?: string; output?: string }>
    toolCallId?: string
  }
  let history: HistoryEntry[] = [{ role: 'user', content: 'What time is it in UTC?' }]
  const definitions = getClientToolDefinitions()
  try {
    const wire1 = toWireMessages(toWireHistory(history))
    let firstText = ''
    let firstCalls: unknown[] = []
    const first = await streamChat({
      model: 'test-model',
      request_id: crypto.randomUUID(),
      messages: wire1.messages,
      ...toolRequestPayload(definitions, true, history),
    }, chatJwt, {
      onDelta: (chunk) => { firstText += chunk },
      onToolCalls: (calls) => { firstCalls = calls },
      onSettled: () => {},
    })
    assert.equal(first.completed, true)
    assert.equal(firstText, '')
    assert.equal(firstCalls.length, 1)
    const calls = firstCalls as Array<{
      id: string
      type: 'function'
      function: { name: string; arguments: string }
    }>

    const results = await runClientToolCalls(calls)
    assert.equal(results.length, 1)
    assert.equal(results[0].status, 'done')
    assert.equal(JSON.parse(results[0].output).timezone, 'UTC')

    history = [
      ...history,
      { role: 'assistant', content: firstText, toolCalls: results },
      { role: 'tool', content: results[0].output, toolCallId: results[0].id },
    ]
    const wire2 = toWireMessages(toWireHistory(history))
    let secondText = ''
    const secondCalls: unknown[] = []
    const second = await streamChat({
      model: 'test-model',
      request_id: crypto.randomUUID(),
      messages: wire2.messages,
      ...toolRequestPayload(definitions, true, history),
    }, chatJwt, {
      onDelta: (chunk) => { secondText += chunk },
      onToolCalls: (calls) => { secondCalls.push(calls) },
      onSettled: () => {},
    })
    assert.equal(second.completed, true)
    assert.equal(secondText, 'It is midnight UTC.')
    assert.deepEqual(secondCalls, [])

    assert.equal(upstreamCalls, 2)
    const firstBody = upstreamBodies[0]
    assert.equal((firstBody.tools as unknown[]).length, 2)
    assert.equal(firstBody.tool_choice, 'auto')
    const secondMessages = upstreamBodies[1].messages as Array<Record<string, unknown>>
    assert.deepEqual(secondMessages.map((message) => message.role), ['user', 'assistant', 'tool'])
    assert.deepEqual(secondMessages[1].tool_calls, [{
      id: 'call_e2e',
      type: 'function',
      function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' },
    }])
    assert.equal(secondMessages[2].tool_call_id, 'call_e2e')
    assert.equal(secondMessages[2].content, results[0].output)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('/api/chat emulates tool calls for an opt-in text-only provider', async () => {
  await addProvider('prov-chat-shim', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return Response.json({ choices: [{ index: 0, message: { role: 'assistant', content: '<tool_call>{"name":"get_current_time","arguments":{"timezone":"UTC"}}</tool_call>' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } })
  }) as typeof fetch
  try {
    const response = await chatRequest({ messages: [{ role: 'user', content: 'what time is it?' }], tools: [testTool] })
    assert.equal(response.status, 200)
    assert.equal(upstreamBody.tools, undefined)
    const body = await response.json() as { choices: Array<{ message: { tool_calls: Array<{ function: { name: string; arguments: string } }> }; finish_reason: string }> }
    assert.equal(body.choices[0].finish_reason, 'tool_calls')
    assert.equal(body.choices[0].message.tool_calls[0].function.name, 'get_current_time')
    assert.deepEqual(JSON.parse(body.choices[0].message.tool_calls[0].function.arguments), { timezone: 'UTC' })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('shim normalizes multiple independent fallback calls in one response', async () => {
  await addProvider('prov-chat-shim-multi', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  const secondTool = { type: 'function' as const, function: { name: 'lookup', parameters: { type: 'object', properties: {} } } }
  globalThis.fetch = (async () => Response.json({
    choices: [{
      message: { role: 'assistant', content: [
        '<tool_call>{"name":"get_current_time","arguments":{"timezone":"UTC"}}</tool_call>',
        '<tool_call>{"name":"lookup","arguments":{}}</tool_call>',
      ].join('\n') },
      finish_reason: 'stop',
    }],
  })) as typeof fetch
  try {
    const response = await chatRequest({ messages: [{ role: 'user', content: 'do both' }], tools: [testTool, secondTool] })
    assert.equal(response.status, 200)
    const body = await response.json() as { choices: Array<{ message: { tool_calls: Array<{ function: { name: string } }> }; finish_reason: string }> }
    assert.deepEqual(body.choices[0].message.tool_calls.map((call) => call.function.name), ['get_current_time', 'lookup'])
    assert.equal(body.choices[0].finish_reason, 'tool_calls')
  } finally { globalThis.fetch = originalFetch }
})

test('shim rejects multiple fallback calls when parallel_tool_calls is false', async () => {
  await addProvider('prov-chat-shim-serial', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => Response.json({
    choices: [{ message: { role: 'assistant', content: [
      '<tool_call>{"name":"get_current_time","arguments":{"timezone":"UTC"}}</tool_call>',
      '<tool_call>{"name":"get_current_time","arguments":{"timezone":"UTC"}}</tool_call>',
    ].join('') }, finish_reason: 'stop' }],
  })) as typeof fetch
  try {
    const response = await chatRequest({ messages: [{ role: 'user', content: 'do both serially' }], tools: [testTool], parallel_tool_calls: false })
    assert.equal(response.status, 502)
  } finally { globalThis.fetch = originalFetch }
})

test('catalogs advertise shim as tools without exposing internal tag', async () => {
  await addProvider('prov-catalog-shim', ['tools-shim'])
  const a = await chatRoutes.request('/api/models', {}, env)
  const b = await openAiRoutes.request('/v1/models', {}, env)
  const apiModel = (await a.json() as { models: Array<{ slug: string; capabilities: string[] }> }).models.find(m => m.slug === 'test-model')!
  const v1Model = (await b.json() as { data: Array<{ id: string; capabilities: string[] }> }).data.find(m => m.id === 'test-model')!
  for (const model of [apiModel, v1Model]) {
    assert.ok(model.capabilities.includes('tools'))
    assert.ok(!model.capabilities.includes('tools-shim'))
  }
})

test('shim rewrites tool history and does not send tool fields upstream', async () => {
  await addProvider('prov-shim-history', ['tools-shim'], 1)
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'It is UTC.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } })
  }) as typeof fetch
  try {
    const response = await chatRequest({ messages: [
      { role: 'user', content: 'time?' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_abc', type: 'function', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } }] },
      { role: 'tool', tool_call_id: 'call_abc', content: 'UTC' },
    ], tools: [testTool] })
    assert.equal(response.status, 200)
    assert.equal(upstreamBody.stream, false)
    assert.equal(upstreamBody.tools, undefined)
    const messages = upstreamBody.messages as Array<{ role: string; content: string; tool_calls?: unknown; tool_call_id?: unknown }>
    assert.ok(messages.some(m => m.content?.includes('<tool_call>')))
    assert.ok(messages.some(m => m.role === 'user' && m.content.includes('UTC')))
    assert.ok(messages.every(m => m.role !== 'tool' && !m.tool_calls && !m.tool_call_id))
  } finally { globalThis.fetch = originalFetch }
})

test('shim rejects invalid calls without charging', async () => {
  await addProvider('prov-shim-invalid', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { role: 'assistant', content: '<tool_call>{"name":"get_current_time","arguments":{"timezone":12}}</tool_call>' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } })) as typeof fetch
  try {
    const response = await chatRequest({ messages: [{ role: 'user', content: 'time?' }], tools: [testTool] })
    assert.equal(response.status, 502)
    assert.equal((await response.json() as { error: string }).error, 'upstream_failed')
  } finally { globalThis.fetch = originalFetch }
})


test('admin can opt an upstream model in and out of tool emulation', async () => {
  await addProvider('prov-admin-shim', [])
  await db.prepare("UPDATE freellm_users SET role = 'admin' WHERE id = 'user_test'").run()
  const request = (capabilities: string[]) => adminRoutes.request('/api/admin/upstream-models/prov-admin-shim/chat-tools-model', {
    method: 'PATCH', headers: { Authorization: `Bearer ${chatJwt}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ capabilities }),
  }, env)
  try {
    assert.equal((await request(['tools-shim'])).status, 200)
    const models = await chatRoutes.request('/api/models', {}, env)
    const model = (await models.json() as { models: Array<{ slug: string; capabilities: string[] }> }).models.find(m => m.slug === 'test-model')!
    assert.ok(model.capabilities.includes('tools'))
    assert.equal((await request([])).status, 200)
    const after = await chatRoutes.request('/api/models', {}, env)
    assert.equal((await after.json() as { models: Array<{ slug: string; capabilities: string[] }> }).models.find(m => m.slug === 'test-model')!.capabilities.includes('tools'), false)
  } finally { await db.prepare("UPDATE freellm_users SET role = 'user' WHERE id = 'user_test'").run() }
})

test('shim enforces required tool choice and rejects incomplete markup', async () => {
  await addProvider('prov-shim-required', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  let text = 'I cannot use tools.'
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } })) as typeof fetch
  try {
    const required = await chatRequest({ messages: [{ role: 'user', content: 'time?' }], tools: [testTool], tool_choice: 'required' })
    assert.equal(required.status, 502)
    text = '<tool_call>{"name":"get_current_time"'
    const truncated = await chatRequest({ messages: [{ role: 'user', content: 'time?' }], tools: [testTool] })
    assert.equal(truncated.status, 502)
  } finally { globalThis.fetch = originalFetch }
})

test('deep caller schemas cannot put a healthy shim provider into cooldown', async () => {
  await addProvider('prov-shim-deep-schema', ['tools-shim'], 0)
  const schema = JSON.parse('{"items":'.repeat(3000) + '{}' + '}'.repeat(3000)) as Record<string, unknown>
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { role: 'assistant', content: '<tool_call>{"name":"run","arguments":{}}</tool_call>' }, finish_reason: 'stop' }] })) as typeof fetch
  try {
    const response = await chatRequest({ messages: [{ role: 'user', content: 'run' }], tools: [{ type: 'function', function: { name: 'run', parameters: schema } }] })
    assert.ok([400, 502].includes(response.status))
    const provider = await db.prepare("SELECT status, consecutive_failures, cooldown_until FROM freellm_upstream_providers WHERE id = 'prov-shim-deep-schema'").first<{ status: string; consecutive_failures: number; cooldown_until: number | null }>()
    assert.equal(provider?.status, 'live')
    assert.equal(provider?.consecutive_failures, 0)
    assert.equal(provider?.cooldown_until, null)
  } finally { globalThis.fetch = originalFetch }
})

test('shim accepts null or empty tool_calls on an otherwise valid upstream message', async () => {
  await addProvider('prov-shim-null-calls', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  let toolCalls: unknown = null
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { role: 'assistant', content: 'Hello', tool_calls: toolCalls }, finish_reason: 'stop' }] })) as typeof fetch
  try {
    for (const value of [null, []]) {
      toolCalls = value
      const response = await chatRequest({ messages: [{ role: 'user', content: 'hello' }], tools: [testTool] })
      assert.equal(response.status, 200)
      const body = await response.json() as { choices: Array<{ message: { content: string } }> }
      assert.equal(body.choices[0].message.content, 'Hello')
    }
  } finally { globalThis.fetch = originalFetch }
})

test('shim preserves closing-tag text inside valid JSON tool arguments', async () => {
  await addProvider('prov-shim-delimiter', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  const argument = 'before </tool_call> \\\"quoted\\\" { after'
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { role: 'assistant', content: `<tool_call>${JSON.stringify({ name: 'write', arguments: { text: argument } })}</tool_call>` }, finish_reason: 'stop' }] })) as typeof fetch
  try {
    const response = await chatRequest({ messages: [{ role: 'user', content: 'write this' }], tools: [{ type: 'function', function: { name: 'write', parameters: { type: 'object', properties: { text: { type: 'string' } } } } }] })
    assert.equal(response.status, 200)
    const body = await response.json() as { choices: Array<{ message: { tool_calls: Array<{ function: { arguments: string } }> } }> }
    assert.equal(JSON.parse(body.choices[0].message.tool_calls[0].function.arguments).text, argument)
  } finally { globalThis.fetch = originalFetch }
})

test('shim validates JSON Schema string lengths in Unicode code points', async () => {
  await addProvider('prov-shim-unicode', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { role: 'assistant', content: `<tool_call>${JSON.stringify({ name: 'write', arguments: { text: '🌍' } })}</tool_call>` }, finish_reason: 'stop' }] })) as typeof fetch
  try {
    const response = await chatRequest({ messages: [{ role: 'user', content: 'write' }], tools: [{ type: 'function', function: { name: 'write', parameters: { type: 'object', properties: { text: { type: 'string', minLength: 1, maxLength: 1 } } } } }] })
    assert.equal(response.status, 200)
  } finally { globalThis.fetch = originalFetch }
})

test('shim merges caller system instructions into one upstream system message', async () => {
  await addProvider('prov-shim-system', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  let messages: Array<{ role: string; content: string }> = []
  globalThis.fetch = (async (_input, init) => {
    messages = (JSON.parse(String(init?.body)) as { messages: typeof messages }).messages
    if (messages.filter(m => m.role === 'system').length !== 1 || messages[0]?.role !== 'system') return new Response('Only one system message is allowed', { status: 400 })
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'Hello' }, finish_reason: 'stop' }] })
  }) as typeof fetch
  try {
    const response = await chatRequest({ messages: [{ role: 'system', content: 'Respond concisely.' }, { role: 'user', content: 'hello' }], tools: [testTool] })
    assert.equal(response.status, 200)
    assert.match(messages[0].content, /Respond concisely/)
    assert.match(messages[0].content, /get_current_time/)
  } finally { globalThis.fetch = originalFetch }
})

test('invalid shim output records a sanitized attempt without cooling the provider', async () => {
  await addProvider('prov-shim-observability', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { role: 'assistant', content: '<tool_call>{"name":"unknown","arguments":{}}</tool_call>' }, finish_reason: 'stop' }] })) as typeof fetch
  try {
    const response = await chatRequest({ messages: [{ role: 'user', content: 'test' }], tools: [testTool] })
    assert.equal(response.status, 502)
    let attempts: Array<{ outcome: string; error_category: string }> = []
    for (let i = 0; i < 30; i += 1) {
      attempts = (await db.prepare("SELECT outcome, error_category FROM freellm_provider_attempts WHERE provider_id = 'prov-shim-observability'").all<{ outcome: string; error_category: string }>()).results
      if (attempts.length) break
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.deepEqual(attempts, [{ outcome: 'failure', error_category: 'invalid_response' }])
    const provider = await db.prepare("SELECT status, cooldown_until FROM freellm_upstream_providers WHERE id = 'prov-shim-observability'").first<{ status: string; cooldown_until: number | null }>()
    assert.equal(provider?.status, 'live')
    assert.equal(provider?.cooldown_until, null)
  } finally { globalThis.fetch = originalFetch }
})

test('shim does not turn tool-call examples in prose into executable calls', async () => {
  await addProvider('prov-shim-prose', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { role: 'assistant', content: 'For example: <tool_call>{"name":"get_current_time","arguments":{}}</tool_call>' }, finish_reason: 'stop' }] })) as typeof fetch
  try {
    const response = await chatRequest({ messages: [{ role: 'user', content: 'show an example' }], tools: [testTool] })
    assert.equal(response.status, 502)
  } finally { globalThis.fetch = originalFetch }
})

test('shim preserves multimodal assistant content alongside tool-call history', async () => {
  await addProvider('prov-shim-vision-history', ['tools-shim', 'vision'], 0)
  const originalFetch = globalThis.fetch
  let upstreamMessages: Array<{ role: string; content: unknown }> = []
  globalThis.fetch = (async (_input, init) => {
    upstreamMessages = (JSON.parse(String(init?.body)) as { messages: typeof upstreamMessages }).messages
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'Done.' }, finish_reason: 'stop' }] })
  }) as typeof fetch
  try {
    const response = await chatRequest({ messages: [
      { role: 'user', content: 'What is this?' },
      { role: 'assistant', content: [{ type: 'text', text: 'Inspecting this' }, { type: 'image_url', image_url: { url: 'https://images.example.com/picture.png' } }], tool_calls: [{ id: 'call_vision', type: 'function', function: { name: 'get_current_time', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call_vision', content: 'done' },
    ], tools: [testTool] })
    assert.equal(response.status, 200)
    const assistant = upstreamMessages.find((message) => message.role === 'assistant')
    assert.ok(Array.isArray(assistant?.content))
    assert.deepEqual(assistant.content[0], { type: 'text', text: 'Inspecting this' })
    assert.deepEqual(assistant.content[1], { type: 'image_url', image_url: { url: 'https://images.example.com/picture.png' } })
    assert.match(JSON.stringify(assistant.content[2]), /tool_call/)
  } finally { globalThis.fetch = originalFetch }
})

test('shim preserves image parts in tool results while marking them untrusted', async () => {
  await addProvider('prov-shim-vision-result', ['tools-shim', 'vision'], 0)
  const originalFetch = globalThis.fetch
  let upstreamMessages: Array<{ role: string; content: unknown }> = []
  globalThis.fetch = (async (_input, init) => {
    upstreamMessages = (JSON.parse(String(init?.body)) as { messages: typeof upstreamMessages }).messages
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'Done.' }, finish_reason: 'stop' }] })
  }) as typeof fetch
  try {
    const response = await chatRequest({ messages: [
      { role: 'user', content: 'Inspect the result' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_result', type: 'function', function: { name: 'get_current_time', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call_result', content: [{ type: 'text', text: 'Result' }, { type: 'image_url', image_url: { url: 'https://images.example.com/result.png' } }] },
    ], tools: [testTool] })
    assert.equal(response.status, 200)
    const result = upstreamMessages.find(message => message.role === 'user' && JSON.stringify(message.content).includes('call_result'))
    assert.ok(Array.isArray(result?.content))
    assert.match(JSON.stringify(result.content), /untrusted/)
    assert.deepEqual(result.content[2], { type: 'image_url', image_url: { url: 'https://images.example.com/result.png' } })
  } finally { globalThis.fetch = originalFetch }
})

test('catalogs never expose internal shim tags from alias metadata', async () => {
  await addProvider('prov-catalog-alias-shim', [])
  await db.prepare("UPDATE freellm_models SET capabilities = '[\"tools-shim\"]' WHERE id = 'model_test'").run()
  try {
    const api = await chatRoutes.request('/api/models', {}, env)
    const v1 = await openAiRoutes.request('/v1/models', {}, env)
    const apiModel = (await api.json() as { models: Array<{ slug: string; capabilities: string[] }> }).models.find(m => m.slug === 'test-model')!
    const v1Model = (await v1.json() as { data: Array<{ id: string; capabilities: string[] }> }).data.find(m => m.id === 'test-model')!
    for (const model of [apiModel, v1Model]) {
      assert.equal(model.capabilities.includes('tools-shim'), false)
      assert.equal(model.capabilities.includes('tools'), false)
    }
  } finally { await db.prepare("UPDATE freellm_models SET capabilities = '[]' WHERE id = 'model_test'").run() }
})

test('shim does not expose a truncated opening tool-call marker as normal text', async () => {
  await addProvider('prov-shim-partial-marker', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { role: 'assistant', content: '<tool_ca' }, finish_reason: 'length' }] })) as typeof fetch
  try {
    const response = await chatRequest({ messages: [{ role: 'user', content: 'time?' }], tools: [testTool] })
    assert.equal(response.status, 502)
  } finally { globalThis.fetch = originalFetch }
})

test('shim stops reading oversized upstream bodies without cooling the provider', async () => {
  await addProvider('prov-shim-large-body', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  let reads = 0
  const encoder = new TextEncoder()
  globalThis.fetch = (async () => new Response(new ReadableStream({
    pull(controller) {
      reads += 1
      if (reads === 1) controller.enqueue(encoder.encode('{"choices":[{"message":{"content":"'))
      else if (reads <= 65) controller.enqueue(encoder.encode('x'.repeat(64 * 1024)))
      else { controller.enqueue(encoder.encode('"},"finish_reason":"stop"}]}')); controller.close() }
    },
  }), { headers: { 'Content-Type': 'application/json' } })) as typeof fetch
  try {
    const response = await chatRequest({ messages: [{ role: 'user', content: 'hello' }], tools: [testTool] })
    assert.equal(response.status, 502)
    assert.ok(reads < 65, `upstream fully consumed: ${reads} reads`)
    const provider = await db.prepare("SELECT status, cooldown_until FROM freellm_upstream_providers WHERE id = 'prov-shim-large-body'").first<{ status: string; cooldown_until: number | null }>()
    assert.equal(provider?.status, 'live')
    assert.equal(provider?.cooldown_until, null)
  } finally { globalThis.fetch = originalFetch }
})

test('shim reserves for expanded tool-result serialization before calling upstream', async () => {
  await addProvider('prov-shim-reserve', ['tools-shim'], 0)
  await db.prepare("UPDATE freellm_users SET balance_credits = 1500 WHERE id = 'user_test'").run()
  const originalFetch = globalThis.fetch
  let called = false
  globalThis.fetch = (async () => { called = true; return Response.json({}) }) as typeof fetch
  const messages = [
    { role: 'user', content: 'read result' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'call_large', type: 'function', function: { name: 'get_current_time', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call_large', content: '"'.repeat(4000) },
  ]
  try {
    const estimate = await chatRoutes.request('/api/chat/estimate', { method: 'POST', headers: { Authorization: `Bearer ${chatJwt}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'test-model', messages, tools: [testTool], max_tokens: 1 }) }, env)
    const estimateBody = await estimate.json() as { estimated_credits: number; sufficient: boolean }
    assert.ok(estimateBody.estimated_credits > 2000)
    assert.equal(estimateBody.sufficient, false)
    const response = await chatRequest({ messages, tools: [testTool], max_tokens: 1 })
    assert.equal(response.status, 402)
    assert.equal(called, false)
  } finally {
    globalThis.fetch = originalFetch
    await db.prepare("UPDATE freellm_users SET balance_credits = 100000 WHERE id = 'user_test'").run()
  }
})

// Robustness bundle (shim audit): array-part content from text-only servers
// is joined and translated like string content.
test('shim accepts array text-part content from the upstream', async () => {
  await addProvider('prov-shim-parts', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => Response.json({
    choices: [{
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: '<tool_call>{"name":"get_current_time"' },
          { type: 'text', text: ',"arguments":{"timezone":"UTC"}}</tool_call>' },
        ],
      },
      finish_reason: 'stop',
    }],
    usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
  })) as typeof fetch
  try {
    const response = await chatRequest({ messages: [{ role: 'user', content: 'what time is it?' }], tools: [testTool] })
    assert.equal(response.status, 200)
    const body = await response.json() as { choices: Array<{ message: { tool_calls: Array<{ function: { name: string } }> } }> }
    assert.equal(body.choices[0].message.tool_calls[0].function.name, 'get_current_time')
  } finally { globalThis.fetch = originalFetch }
})

// Robustness bundle: a server tagged tools-shim that actually speaks native
// tool calling has its calls validated and relayed instead of hard-failing.
test('shim validates and relays native tool_calls from an actually-capable upstream', async () => {
  await addProvider('prov-shim-native', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  let nativeCalls: unknown = [{ id: 'call_native', type: 'function', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } }]
  globalThis.fetch = (async () => Response.json({
    choices: [{ message: { role: 'assistant', content: null, tool_calls: nativeCalls }, finish_reason: 'tool_calls' }],
    usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
  })) as typeof fetch
  try {
    const ok = await chatRequest({ messages: [{ role: 'user', content: 'what time is it?' }], tools: [testTool] })
    assert.equal(ok.status, 200)
    const okBody = await ok.json() as { choices: Array<{ message: { tool_calls: Array<{ id: string; function: { name: string } }> } }> }
    assert.equal(okBody.choices[0].message.tool_calls[0].id, 'call_native')
    assert.equal(okBody.choices[0].message.tool_calls[0].function.name, 'get_current_time')

    nativeCalls = [{ id: 'call_bad', type: 'function', function: { name: 'not_a_tool', arguments: '{}' } }]
    const bad = await chatRequest({ messages: [{ role: 'user', content: 'what time is it?' }], tools: [testTool] })
    assert.equal(bad.status, 502)
  } finally { globalThis.fetch = originalFetch }
})

// PR review P1: with no tools offered in the request (history-only
// follow-up), native tool_calls from the upstream must fail closed — there
// is no offered tool set to validate them against.
test('shim rejects native tool_calls when no tools are offered in the request', async () => {
  await addProvider('prov-shim-native-notools', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => Response.json({
    choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_native', type: 'function', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } }] }, finish_reason: 'tool_calls' }],
    usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
  })) as typeof fetch
  try {
    const res = await chatRequest({ messages: [
      { role: 'user', content: 'time?' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_hist', type: 'function', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } }] },
      { role: 'tool', tool_call_id: 'call_hist', content: 'UTC' },
      { role: 'user', content: 'and again?' },
    ] })
    assert.equal(res.status, 502)
  } finally { globalThis.fetch = originalFetch }
})

// PR review P2: relayed native call ids must satisfy the same contract as
// parseToolCalls (TOOL_CALL_ID_PATTERN, uniqueness). Malformed, overlong,
// duplicate, or non-string supplied ids fail closed; only absent ids are
// generated locally.
test('shim rejects native tool_calls with malformed ids and generates absent ones', async () => {
  await addProvider('prov-shim-native-ids', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  let nativeCalls: unknown = []
  globalThis.fetch = (async () => Response.json({
    choices: [{ message: { role: 'assistant', content: null, tool_calls: nativeCalls }, finish_reason: 'tool_calls' }],
    usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
  })) as typeof fetch
  const call = (id: unknown) => [{ ...(id !== undefined ? { id } : {}), type: 'function', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } }]
  const request = () => chatRequest({ messages: [{ role: 'user', content: 'what time is it?' }], tools: [testTool] })
  try {
    nativeCalls = call('bad id with spaces!')
    assert.equal((await request()).status, 502)

    nativeCalls = call('x'.repeat(129))
    assert.equal((await request()).status, 502)

    nativeCalls = call(123)
    assert.equal((await request()).status, 502)

    nativeCalls = [...call('call_dup'), ...call('call_dup')]
    assert.equal((await request()).status, 502)

    nativeCalls = call(undefined)
    const ok = await request()
    assert.equal(ok.status, 200)
    const body = await ok.json() as { choices: Array<{ message: { tool_calls: Array<{ id: string }> } }> }
    assert.match(body.choices[0].message.tool_calls[0].id, /^call_[0-9a-f-]{36}$/)
  } finally { globalThis.fetch = originalFetch }
})

// Robustness bundle: <tool_call> markup must not leak to the client as raw
// text when no tool list is in play (choice "none", or a history-only
// follow-up turn without a tools array).
test('shim fails closed instead of leaking tool-call markup when no tools are in play', async () => {
  await addProvider('prov-shim-leak', ['tools-shim'], 0)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => Response.json({
    choices: [{ message: { role: 'assistant', content: '<tool_call>{"name":"get_current_time","arguments":{"timezone":"UTC"}}</tool_call>' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
  })) as typeof fetch
  try {
    const none = await chatRequest({ messages: [{ role: 'user', content: 'what time is it?' }], tools: [testTool], tool_choice: 'none' })
    assert.equal(none.status, 502)

    const followUp = await chatRequest({ messages: [
      { role: 'user', content: 'time?' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_hist', type: 'function', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } }] },
      { role: 'tool', tool_call_id: 'call_hist', content: 'UTC' },
      { role: 'user', content: 'and again?' },
    ] })
    assert.equal(followUp.status, 502)
  } finally { globalThis.fetch = originalFetch }
})

// Robustness bundle: per-candidate output budget honours the upstream
// model's catalogued max_output_tokens, and a candidate whose context
// window cannot fit the estimated prompt is skipped without being called.
test('shim clamps max_tokens to the candidate catalog limit and skips candidates that cannot fit the prompt', async () => {
  await addProvider('prov-shim-clamp', ['tools-shim'], 0)
  await db.prepare("UPDATE freellm_upstream_models SET max_output_tokens = 100 WHERE upstream_provider_id = 'prov-shim-clamp'").run()
  const originalFetch = globalThis.fetch
  let upstreamBody: Record<string, unknown> = {}
  globalThis.fetch = (async (_input, init) => {
    upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'Hello' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } })
  }) as typeof fetch
  try {
    const clamped = await chatRequest({ messages: [{ role: 'user', content: 'hello' }], tools: [testTool], max_tokens: 5000 })
    assert.equal(clamped.status, 200)
    assert.equal(upstreamBody.max_tokens, 100)

    await db.prepare("UPDATE freellm_upstream_models SET context_window = 10 WHERE upstream_provider_id = 'prov-shim-clamp'").run()
    let called = false
    globalThis.fetch = (async () => { called = true; return Response.json({}) }) as typeof fetch
    const skipped = await chatRequest({ messages: [{ role: 'user', content: 'hello' }], tools: [testTool] })
    assert.equal(skipped.status, 502)
    assert.equal(called, false, 'candidate with a too-small context window must not be called')
  } finally {
    globalThis.fetch = originalFetch
    await db.prepare("UPDATE freellm_upstream_models SET max_output_tokens = NULL, context_window = NULL WHERE upstream_provider_id = 'prov-shim-clamp'").run()
  }
})
