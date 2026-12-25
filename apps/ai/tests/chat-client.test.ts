import { test } from 'node:test'
import assert from 'node:assert/strict'
import { streamChat, toolRequestPayload, toWireHistory } from '../src/lib/chat'

function sseBody(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
}

test('streamChat parses split SSE chunks, tolerant deltas, and a final event without a newline', async () => {
  const deltas: string[] = []
  const usages: unknown[] = []
  const settled: unknown[] = []
  globalThis.fetch = (async () =>
    ({
      ok: true,
      body: sseBody([
        'data: {"cho',
        'ices":[{"delta":{"content":"Hel',
        'lo"}}]}\n\ndata: {"choices":[{"text":" world"}]}\n\n',
        'data: {"type":"usage","input":11,"output":5,"total":16,"source":"reported"}\n',
        'data: {"type":"settled","credits_charged":16,"balance":{"global":999984,"scoped":0},"status":"completed"}',
      ]),
    })) as unknown as typeof fetch

  const result = await streamChat(
    {
      model: 'stepfun-5',
      request_id: '00000000-0000-4000-8000-000000000000',
      messages: [{ role: 'user', content: 'hi' }],
    },
    'test-access-token',
    {
      onDelta: (content) => {
        deltas.push(content)
      },
      onUsage: (usage) => {
        usages.push(usage)
      },
      onSettled: (event) => {
        settled.push(event)
      },
    },
  )

  assert.equal(result.completed, true)
  assert.deepEqual(deltas, ['Hello', ' world'])
  assert.deepEqual(usages, [{ input: 11, output: 5, total: 16, source: 'reported' }])
  assert.equal(settled.length, 1)
})

test('streamChat sends the current access token as a bearer authorization header', async () => {
  const previousFetch = globalThis.fetch
  let requestInit: RequestInit | undefined
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/refresh/')) {
      return new Response(JSON.stringify({ error: 'No refresh token' }), { status: 401 })
    }
    requestInit = init
    return {
      ok: false,
      status: 401,
      body: null,
      json: async () => ({ error: 'unauthorized' }),
    } as Response
  }) as typeof fetch

  try {
    await streamChat(
      {
        model: 'stepfun-5',
        request_id: '00000000-0000-4000-8000-000000000003',
        messages: [{ role: 'user', content: 'hi' }],
      },
      'test-access-token',
      { onDelta: () => {}, onSettled: () => {} },
    )

    assert.ok(requestInit)
    assert.equal(new Headers(requestInit.headers).get('Authorization'), 'Bearer test-access-token')
  } finally {
    globalThis.fetch = previousFetch
  }
})

test('streamChat consumes the non-streaming JSON fallback with server billing', async () => {
  const deltas: string[] = []
  const usages: unknown[] = []
  const settled: unknown[] = []
  const previousFetch = globalThis.fetch
  globalThis.fetch = (async () =>
    ({
      ok: true,
      // Non-null body: the client treats (ok + body) as a live response and
      // branches on content-type from there.
      body: {} as unknown as ReadableStream<Uint8Array>,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        choices: [{ index: 0, message: { role: 'assistant', content: 'Hello JSON' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
        billing: {
          credits_charged: 14,
          balance: { global: 999986, scoped: 0 },
          status: 'completed',
          source: 'reported',
          model: 'gemini-flash',
          provider: 'Google',
        },
      }),
    })) as unknown as typeof fetch

  try {
    const result = await streamChat(
      {
        model: 'gemini-flash',
        request_id: '00000000-0000-4000-8000-000000000002',
        messages: [{ role: 'user', content: 'hi' }],
      },
      'test-access-token',
      {
        onDelta: (content) => {
          deltas.push(content)
        },
        onUsage: (usage) => {
          usages.push(usage)
        },
        onSettled: (event) => {
          settled.push(event)
        },
      },
    )

    assert.equal(result.completed, true)
    assert.deepEqual(deltas, ['Hello JSON'])
    assert.deepEqual(usages, [{ input: 10, output: 4, total: 14, source: 'reported' }])
    assert.deepEqual(settled, [
      {
        type: 'settled',
        credits_charged: 14,
        balance: { global: 999986, scoped: 0 },
        status: 'completed',
        model: 'gemini-flash',
        provider: 'Google',
      },
    ])
  } finally {
    globalThis.fetch = previousFetch
  }
})

test('streamChat returns HTTP failures instead of throwing', async () => {
  const previousFetch = globalThis.fetch
  globalThis.fetch = (async () =>
    ({
      ok: false,
      status: 502,
      body: null,
      json: async () => ({ message: 'stepfun-5 is unavailable right now — no charge.' }),
    })) as unknown as typeof fetch

  try {
    const result = await streamChat(
      {
        model: 'stepfun-5',
        request_id: '00000000-0000-4000-8000-000000000001',
        messages: [{ role: 'user', content: 'hi' }],
      },
      'test-access-token',
      {
        onDelta: () => {},
        onSettled: () => {},
      },
    )

    assert.equal(result.completed, false)
    assert.equal(result.error, 'stepfun-5 is unavailable right now — no charge.')
  } finally {
    globalThis.fetch = previousFetch
  }
})

import { MAX_WIRE_IMAGES, toWireMessages } from '../src/lib/chat'

test('toWireMessages keeps the newest images and reports how many older ones were omitted', () => {
  const messages = [
    { role: 'user', content: 'old', images: ['a', 'b', 'c', 'd', 'e'] },
    { role: 'assistant', content: 'noted' },
    { role: 'user', content: 'new', images: ['f', 'g', 'h', 'i', 'j', 'k'] },
  ]
  const result = toWireMessages(messages)
  assert.equal(result.omittedImages, 3)
  assert.equal(result.messages.length, 3)
  const first = result.messages[0].content
  assert.ok(Array.isArray(first))
  assert.deepEqual(first.filter((part) => part.type === 'image_url').map((part) => part.image_url.url), ['d', 'e'])
  const last = result.messages[2].content
  assert.ok(Array.isArray(last))
  assert.deepEqual(last.filter((part) => part.type === 'image_url').map((part) => part.image_url.url), ['f', 'g', 'h', 'i', 'j', 'k'])
  assert.equal(result.messages[1].content, 'noted')
})

test('toWireMessages leaves plain text untouched and respects a lower limit', () => {
  const result = toWireMessages([{ role: 'user', content: 'hi' }])
  assert.equal(result.omittedImages, 0)
  assert.equal(result.messages[0].content, 'hi')
  const capped = toWireMessages([{ role: 'user', content: '', images: ['a', 'b', 'c'] }], 1)
  assert.equal(capped.omittedImages, 2)
  assert.equal(MAX_WIRE_IMAGES, 8)
})

test('streamChat merges fragmented tool calls and reports them after the stream ends', async () => {
  const deltas: string[] = []
  const toolCallBatches: unknown[] = []
  const settled: unknown[] = []
  globalThis.fetch = (async () =>
    ({
      ok: true,
      body: sseBody([
        'data: {"choices":[{"delta":{"role":"assistant","content":"Checking "}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_a","type":"function","function":{"name":"get_","arguments":""}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"current_time","arguments":"{\\"timezone\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":1,"id":"call_b","type":"function","function":{"name":"get_current_page","arguments":"{}"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"UTC\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        'data: {"type":"usage","input":10,"output":6,"total":16,"source":"reported"}\n\n',
        'data: {"type":"settled","credits_charged":16,"balance":{"global":999984,"scoped":0},"status":"completed"}\n\n',
        'data: [DONE]\n\n',
      ]),
    })) as unknown as typeof fetch

  const result = await streamChat(
    {
      model: 'stepfun-5',
      request_id: '00000000-0000-4000-8000-000000000010',
      messages: [{ role: 'user', content: 'what time is it?' }],
      tools: [{
        type: 'function',
        function: { name: 'get_current_time', parameters: { type: 'object', properties: {} } },
      }],
      tool_choice: 'auto',
    },
    'test-access-token',
    {
      onDelta: (chunk) => deltas.push(chunk),
      onToolCalls: (calls) => toolCallBatches.push(calls),
      onSettled: (event) => settled.push(event),
    },
  )

  assert.equal(result.completed, true)
  assert.deepEqual(deltas, ['Checking '])
  assert.equal(settled.length, 1)
  assert.equal(toolCallBatches.length, 1)
  assert.deepEqual(toolCallBatches[0], [
    { id: 'call_a', type: 'function', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } },
    { id: 'call_b', type: 'function', function: { name: 'get_current_page', arguments: '{}' } },
  ])
})

test('streamChat reports tool-call-only streams without text deltas', async () => {
  const deltas: string[] = []
  const toolCallBatches: unknown[] = []
  globalThis.fetch = (async () =>
    ({
      ok: true,
      body: sseBody([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_only","type":"function","function":{"name":"get_current_page","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        'data: {"type":"settled","credits_charged":5,"balance":{"global":10,"scoped":0},"status":"completed"}\n\n',
        'data: [DONE]\n\n',
      ]),
    })) as unknown as typeof fetch

  const result = await streamChat(
    {
      model: 'stepfun-5',
      request_id: '00000000-0000-4000-8000-000000000011',
      messages: [{ role: 'user', content: 'where am I?' }],
    },
    'test-access-token',
    {
      onDelta: (chunk) => deltas.push(chunk),
      onToolCalls: (calls) => toolCallBatches.push(calls),
      onSettled: () => {},
    },
  )

  assert.equal(result.completed, true)
  assert.deepEqual(deltas, [])
  assert.deepEqual(toolCallBatches, [[
    { id: 'call_only', type: 'function', function: { name: 'get_current_page', arguments: '{}' } },
  ]])
})

test('streamChat consumes tool calls from the non-streaming JSON fallback', async () => {
  const deltas: string[] = []
  const toolCallBatches: unknown[] = []
  const previousFetch = globalThis.fetch
  globalThis.fetch = (async () =>
    ({
      ok: true,
      body: {} as unknown as ReadableStream<Uint8Array>,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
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
        billing: {
          credits_charged: 14,
          balance: { global: 999986, scoped: 0 },
          status: 'completed',
          source: 'reported',
          model: 'gemini-flash',
          provider: 'Google',
        },
      }),
    })) as unknown as typeof fetch

  try {
    const result = await streamChat(
      {
        model: 'gemini-flash',
        request_id: '00000000-0000-4000-8000-000000000012',
        messages: [{ role: 'user', content: 'time?' }],
      },
      'test-access-token',
      {
        onDelta: (chunk) => deltas.push(chunk),
        onToolCalls: (calls) => toolCallBatches.push(calls),
        onSettled: () => {},
      },
    )
    assert.equal(result.completed, true)
    assert.deepEqual(deltas, [])
    assert.deepEqual(toolCallBatches, [[
      { id: 'call_json', type: 'function', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } },
    ]])
  } finally {
    globalThis.fetch = previousFetch
  }
})

test('toWireMessages preserves assistant tool_calls and tool results', () => {
  const wire = toWireMessages([
    { role: 'user', content: 'what time is it?' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [{
        id: 'call_a',
        type: 'function',
        function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' },
      }],
    },
    { role: 'tool', content: '{"iso":"2026-01-01T00:00:00.000Z"}', tool_call_id: 'call_a' },
    { role: 'assistant', content: 'It is midnight UTC.' },
  ])
  assert.equal(wire.omittedImages, 0)
  assert.deepEqual(wire.messages, [
    { role: 'user', content: 'what time is it?' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [{
        id: 'call_a',
        type: 'function',
        function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' },
      }],
    },
    { role: 'tool', content: '{"iso":"2026-01-01T00:00:00.000Z"}', tool_call_id: 'call_a' },
    { role: 'assistant', content: 'It is midnight UTC.' },
  ])
})

test('toWireHistory keeps only completed tool calls and maps tool results by id', () => {
  const history = toWireHistory([
    { role: 'user', content: 'What time is it?', images: ['data:image/png;base64,AAAA'] },
    {
      role: 'assistant',
      content: 'Checking.',
      toolCalls: [
        { id: 'call_a', name: 'get_current_time', arguments: '{"timezone":"UTC"}', output: '{"iso":"…"}', status: 'done' },
        { id: 'call_b', name: 'get_current_page', arguments: '{}', status: 'running' },
      ],
    },
    { role: 'tool', content: '{"iso":"…"}', toolCallId: 'call_a' },
    { role: 'assistant', content: 'It is midnight UTC.' },
  ])
  assert.deepEqual(history, [
    { role: 'user', content: 'What time is it?', images: ['data:image/png;base64,AAAA'] },
    {
      role: 'assistant',
      content: 'Checking.',
      tool_calls: [{
        id: 'call_a',
        type: 'function',
        function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' },
      }],
    },
    { role: 'tool', content: '{"iso":"…"}', tool_call_id: 'call_a' },
    { role: 'assistant', content: 'It is midnight UTC.' },
  ])
})

test('streamChat ignores malformed tool-call fragments instead of crashing', async () => {
  const deltas: string[] = []
  const toolCallBatches: unknown[] = []
  globalThis.fetch = (async () =>
    ({
      ok: true,
      body: sseBody([
        'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":"nope"}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":42,"arguments":false}}]}}]}\n\n',
        'data: {"type":"settled","credits_charged":2,"balance":{"global":10,"scoped":0},"status":"completed"}\n\n',
        'data: [DONE]\n\n',
      ]),
    })) as unknown as typeof fetch

  const result = await streamChat(
    {
      model: 'stepfun-5',
      request_id: '00000000-0000-4000-8000-000000000013',
      messages: [{ role: 'user', content: 'hi' }],
    },
    'test-access-token',
    {
      onDelta: (chunk) => deltas.push(chunk),
      onToolCalls: (calls) => toolCallBatches.push(calls),
      onSettled: () => {},
    },
  )

  assert.equal(result.completed, true)
  assert.deepEqual(deltas, ['Hi'])
  assert.deepEqual(toolCallBatches, [])
})

test('streamChat does not report tool calls from an incomplete stream', async () => {
  const encoder = new TextEncoder()
  const toolCallBatches: unknown[] = []
  globalThis.fetch = (async () =>
    ({
      ok: true,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(
            'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_partial","type":"function","function":{"name":"get_current_time","arguments":"{"}}]}}]}\n\n',
          ))
        },
        pull(controller) {
          controller.error(new Error('stream broke'))
        },
      }),
    })) as unknown as typeof fetch

  const result = await streamChat(
    {
      model: 'stepfun-5',
      request_id: '00000000-0000-4000-8000-000000000014',
      messages: [{ role: 'user', content: 'time?' }],
    },
    'test-access-token',
    {
      onDelta: () => {},
      onToolCalls: (calls) => toolCallBatches.push(calls),
      onSettled: () => {},
    },
  )

  assert.equal(result.completed, false)
  assert.match(result.error ?? '', /stream broke/)
  assert.deepEqual(toolCallBatches, [])
})

test('toolRequestPayload sends definitions when tools are enabled or history already has tool turns', () => {
  const defs = [{
    type: 'function' as const,
    function: { name: 'get_current_time', parameters: { type: 'object' } },
  }]
  assert.deepEqual(toolRequestPayload(defs, true, []), { tools: defs, tool_choice: 'auto' })
  assert.deepEqual(toolRequestPayload([], true, []), {})
  assert.deepEqual(toolRequestPayload(defs, false, [{ role: 'user', content: 'hi' }]), {})
  assert.deepEqual(
    toolRequestPayload(defs, false, [{ role: 'tool', content: '{}', toolCallId: 'call_1' }]),
    { tools: defs, tool_choice: 'none' },
  )
  assert.deepEqual(
    toolRequestPayload(defs, false, [{
      role: 'assistant',
      content: '',
      toolCalls: [{ id: 'call_1', name: 'get_current_time', arguments: '{}', output: '{}' }],
    }]),
    { tools: defs, tool_choice: 'none' },
  )
})
