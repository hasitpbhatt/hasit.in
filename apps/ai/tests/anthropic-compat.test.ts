import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAX_IMAGE_URL_CHARS,
  MAX_IMAGES_PER_REQUEST,
  MAX_MESSAGE_TEXT_CHARS,
} from '../functions/lib/openai-messages'
import {
  anthropicError,
  parseAnthropicRequest,
  toAnthropicMessage,
  toAnthropicSseStream,
} from '../functions/lib/anthropic-compat'

function parse(value: unknown) {
  const result = parseAnthropicRequest(value)
  if (!result.ok) assert.fail(result.error)
  return result.request
}

function errorOf(value: unknown): string {
  const result = parseAnthropicRequest(value)
  assert.equal(result.ok, false)
  return result.ok ? '' : result.error
}

test('parseAnthropicRequest: text messages and a system prompt map to chat messages', () => {
  const request = parse({
    model: 'test-model',
    max_tokens: 128,
    system: 'be brief',
    messages: [
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'hi' },
      { role: 'user', content: 'again' },
    ],
    temperature: 0.2,
    top_p: 0.9,
  })
  assert.equal(request.model, 'test-model')
  assert.equal(request.max_tokens, 128)
  assert.equal(request.stream, false)
  assert.deepEqual(request.messages, [
    { role: 'system', content: 'be brief' },
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: 'hi' },
    { role: 'user', content: 'again' },
  ])
  assert.equal(request.temperature, 0.2)
  assert.equal(request.top_p, 0.9)
})

test('parseAnthropicRequest: system text blocks are joined', () => {
  const request = parse({
    model: 'm',
    max_tokens: 1,
    system: [{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }],
    messages: [{ role: 'user', content: 'hi' }],
  })
  assert.deepEqual(request.messages[0], { role: 'system', content: 'one\ntwo' })
})

test('parseAnthropicRequest: text-only block arrays collapse to a string', () => {
  const request = parse({
    model: 'm',
    max_tokens: 1,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }],
  })
  assert.equal(request.messages[0].content, 'a\nb')
})

test('parseAnthropicRequest: base64 and URL images become image_url parts', () => {
  const request = parse({
    model: 'm',
    max_tokens: 1,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: 'look' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
        { type: 'image', source: { type: 'url', url: 'https://example.com/a.jpg' } },
      ],
    }],
  })
  assert.deepEqual(request.messages[0].content, [
    { type: 'text', text: 'look' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
    { type: 'image_url', image_url: { url: 'https://example.com/a.jpg' } },
  ])
})

test('parseAnthropicRequest: unsupported Anthropic features fail explicitly', () => {
  const base = { model: 'm', max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }
  for (const extra of [
    { thinking: { type: 'enabled', budget_tokens: 10 } },
    { top_k: 5 },
    { stop_sequences: ['\n'] },
    { mcp_servers: [{ type: 'url', url: 'https://example.com' }] },
  ]) {
    assert.match(errorOf({ ...base, ...extra }), /not supported/)
  }
  // An explicit empty tools array is what Anthropic SDKs send by default.
  assert.doesNotThrow(() => parse({ ...base, tools: [] }))
})

test('parseAnthropicRequest: tools and tool_choice convert to canonical OpenAI tools', () => {
  const request = parse({
    model: 'm',
    max_tokens: 64,
    tools: [
      {
        name: 'get_current_time',
        description: 'Get the current time.',
        input_schema: { type: 'object', properties: { timezone: { type: 'string' } } },
      },
    ],
    tool_choice: { type: 'any', disable_parallel_tool_use: true },
    messages: [{ role: 'user', content: 'what time is it?' }],
  })
  assert.deepEqual(request.tools, [
    {
      type: 'function',
      function: {
        name: 'get_current_time',
        description: 'Get the current time.',
        parameters: { type: 'object', properties: { timezone: { type: 'string' } } },
      },
    },
  ])
  assert.equal(request.tool_choice, 'required')
  assert.equal(request.parallel_tool_calls, false)

  const named = parse({
    model: 'm',
    max_tokens: 64,
    tools: [{ name: 'lookup', input_schema: { type: 'object' } }],
    tool_choice: { type: 'tool', name: 'lookup' },
    messages: [{ role: 'user', content: 'hi' }],
  })
  assert.deepEqual(named.tool_choice, { type: 'function', function: { name: 'lookup' } })

  const auto = parse({
    model: 'm',
    max_tokens: 64,
    tools: [{ name: 'lookup', input_schema: { type: 'object' } }],
    tool_choice: { type: 'auto' },
    messages: [{ role: 'user', content: 'hi' }],
  })
  assert.equal(auto.tool_choice, 'auto')
})

test('parseAnthropicRequest: malformed tools and tool_choice are rejected', () => {
  const base = { model: 'm', max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }
  assert.match(errorOf({ ...base, tools: 'lookup' }), /tools must be an array/)
  assert.match(errorOf({ ...base, tools: [{ name: 'bad name' }] }), /tools\[0\]\.name/)
  assert.match(errorOf({ ...base, tools: [{ name: 'x', type: 'web_search_20250305' }] }), /only custom tools/)
  assert.match(
    errorOf({ ...base, tools: [{ name: 'x' }], tool_choice: { type: 'tool', name: 'missing' } }),
    /not in tools/,
  )
  assert.match(errorOf({ ...base, tool_choice: 'auto' }), /tool_choice must be an object/)
})

test('parseAnthropicRequest: assistant tool_use blocks and user tool_result blocks map to tool turns', () => {
  const request = parse({
    model: 'm',
    max_tokens: 64,
    tools: [{ name: 'get_current_time', input_schema: { type: 'object' } }],
    messages: [
      { role: 'user', content: 'What time is it in UTC?' },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Checking the clock.' },
          { type: 'tool_use', id: 'toolu_1', name: 'get_current_time', input: { timezone: 'UTC' } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: '{"iso":"2026-01-01T00:00:00.000Z"}' },
          { type: 'text', text: 'Summarize it.' },
        ],
      },
    ],
  })
  assert.equal(request.messages.length, 4)
  assert.deepEqual(request.messages[0], { role: 'user', content: 'What time is it in UTC?' })
  assert.deepEqual(request.messages[1], {
    role: 'assistant',
    content: 'Checking the clock.',
    tool_calls: [
      {
        id: 'toolu_1',
        type: 'function',
        function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' },
      },
    ],
  })
  assert.deepEqual(request.messages[2], {
    role: 'tool',
    content: '{"iso":"2026-01-01T00:00:00.000Z"}',
    tool_call_id: 'toolu_1',
  })
  assert.deepEqual(request.messages[3], { role: 'user', content: 'Summarize it.' })
})

test('parseAnthropicRequest: malformed tool blocks are rejected', () => {
  const base = { model: 'm', max_tokens: 1 }
  assert.match(
    errorOf({
      ...base,
      messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'x', input: [] }] }],
    }),
    /input is not a JSON object/,
  )
  assert.match(
    errorOf({
      ...base,
      messages: [{ role: 'assistant', content: [{ type: 'tool_use', name: 'x', input: {} }] }],
    }),
    /without a valid id/,
  )
  assert.match(
    errorOf({
      ...base,
      messages: [{ role: 'user', content: [{ type: 'tool_result', content: 'x' }] }],
    }),
    /without a valid tool_use_id/,
  )
  assert.match(
    errorOf({
      ...base,
      messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'image' }] }] }],
    }),
    /unsupported content/,
  )
})

test('parseAnthropicRequest: malformed fields are rejected with the field name', () => {
  const base = { model: 'm', max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }
  assert.match(errorOf({ ...base, max_tokens: 0 }), /max_tokens/)
  assert.match(errorOf({ ...base, max_tokens: undefined }), /max_tokens/)
  assert.match(errorOf({ ...base, messages: [] }), /messages/)
  assert.match(errorOf({ ...base, messages: [{ role: 'system', content: 'x' }] }), /messages\[0\]\.role/)
  assert.match(errorOf({ ...base, messages: [{ role: 'developer', content: 'x' }] }), /messages\[0\]\.role/)
  assert.match(errorOf({ ...base, messages: [{ role: 'user', content: [] }] }), /messages\[0\]\.content/)
  assert.match(errorOf({ ...base, system: 'x'.repeat(MAX_MESSAGE_TEXT_CHARS + 1) }), /system exceeds/)
  assert.match(errorOf({ ...base, messages: [{ role: 'user', content: [{ type: 'tool_use' }] }] }), /unsupported block type/)
  assert.match(errorOf({ ...base, system: 42 }), /system/)
  assert.match(errorOf({ ...base, stream: 'yes' }), /stream/)
  assert.match(errorOf({ ...base, temperature: 3 }), /temperature must be between 0 and 2/)
  assert.match(errorOf({ ...base, temperature: -1 }), /temperature must be between 0 and 2/)
  assert.match(errorOf({ ...base, temperature: 'hot' }), /temperature must be a number/)
  assert.match(errorOf({ ...base, top_p: 2 }), /top_p must be between 0 and 1/)
  assert.match(errorOf('not an object'), /JSON object/)
})

test('parseAnthropicRequest: text and image budgets match the gateway limits', () => {
  const text = 'x'.repeat(MAX_MESSAGE_TEXT_CHARS + 1)
  assert.match(
    errorOf({ model: 'm', max_tokens: 1, messages: [{ role: 'user', content: text }] }),
    /1,000,000 text characters/,
  )
  const images = Array.from({ length: MAX_IMAGES_PER_REQUEST + 1 }, () => ({
    type: 'image',
    source: { type: 'url', url: 'https://example.com/a.jpg' },
  }))
  assert.match(
    errorOf({ model: 'm', max_tokens: 1, messages: [{ role: 'user', content: images }] }),
    /Too many images/,
  )
  const huge = `data:image/png;base64,${'A'.repeat(MAX_IMAGE_URL_CHARS)}`
  assert.match(
    errorOf({
      model: 'm',
      max_tokens: 1,
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'url', url: huge } }] }],
    }),
    /image larger/,
  )
})

test('toAnthropicMessage maps text, usage, stop reason and the billing receipt', () => {
  const message = toAnthropicMessage({
    choices: [{ message: { role: 'assistant', content: 'hello' }, finish_reason: 'length' }],
    usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
    freellm: { request_id: 'req_1', credits_charged: 16 },
  }, 'test-model', 'msg_1')
  assert.deepEqual(message, {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'test-model',
    content: [{ type: 'text', text: 'hello' }],
    stop_reason: 'max_tokens',
    stop_sequence: null,
    usage: { input_tokens: 12, output_tokens: 4 },
    hasit: { request_id: 'req_1', credits_charged: 16 },
  })
  assert.equal(toAnthropicMessage({ choices: [] }, 'm', 'msg_1'), null)
  assert.equal(toAnthropicMessage({ choices: [{ message: { content: 42 } }] }, 'm', 'msg_1'), null)
})

test('toAnthropicMessage maps tool calls into tool_use blocks with stop_reason tool_use', () => {
  const message = toAnthropicMessage({
    choices: [{
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } },
        ],
      },
      finish_reason: 'tool_calls',
    }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  }, 'test-model', 'msg_1')
  assert.deepEqual(message, {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'test-model',
    content: [{ type: 'tool_use', id: 'call_1', name: 'get_current_time', input: { timezone: 'UTC' } }],
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 5 },
  })
})

test('toAnthropicMessage keeps max_tokens when a tool_use was truncated', () => {
  const message = toAnthropicMessage({
    choices: [{
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'get_current_time', arguments: '{"time' } },
        ],
      },
      finish_reason: 'length',
    }],
  }, 'test-model', 'msg_1')
  assert.ok(message)
  assert.equal(message.stop_reason, 'max_tokens')
  assert.equal((message.content as Array<{ type: string }>)[0].type, 'tool_use')
})

test('anthropicError maps statuses onto Anthropic error types', () => {
  const type = (status: number) => {
    const body = anthropicError(status, 'x') as { error: { type: string } }
    return body.error.type
  }
  assert.equal(type(400), 'invalid_request_error')
  assert.equal(type(401), 'authentication_error')
  assert.equal(type(403), 'permission_error')
  assert.equal(type(404), 'not_found_error')
  assert.equal(type(413), 'request_too_large')
  assert.equal(type(429), 'rate_limit_error')
  assert.equal(type(500), 'api_error')
  assert.equal(type(529), 'overloaded_error')
})

async function collect(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
  }
  return text
}

function sourceOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
}

test('toAnthropicSseStream emits Anthropic events for OpenAI chunks', async () => {
  const sse = await collect(toAnthropicSseStream(sourceOf([
    'data: {"choices":[{"delta":{"role":"assistant","content":""},"finish_reason":null}]}\n\n',
    'data: {"choices":[{"delta":{"content":"Hel"},"finish_reason":null}]}\n\n',
    'data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":2,"total_tokens":9}}\n\n',
    'data: [DONE]\n\n',
  ]), { model: 'test-model', messageId: 'msg_1' }))

  const events = [...sse.matchAll(/event: (\w+)\ndata: (.+)\n/g)].map(([, name, data]) => ({ name, data: JSON.parse(data) }))
  assert.deepEqual(events.map((e) => e.name), [
    'message_start',
    'content_block_start',
    'content_block_delta',
    'content_block_delta',
    'content_block_stop',
    'message_delta',
    'message_stop',
  ])
  assert.equal(events[2].data.delta.text, 'Hel')
  assert.equal(events[3].data.delta.text, 'lo')
  const delta = events[5].data as { delta: { stop_reason: string }; usage: Record<string, number> }
  assert.equal(delta.delta.stop_reason, 'end_turn')
  assert.deepEqual(delta.usage, { output_tokens: 2, input_tokens: 7 })
  const start = events[0].data as { message: { usage: Record<string, number>; model: string } }
  assert.equal(start.message.model, 'test-model')
  assert.deepEqual(start.message.usage, { input_tokens: 0, output_tokens: 0 })
})

test('toAnthropicSseStream emits tool_use blocks from fragmented OpenAI tool-call chunks', async () => {
  const sse = await collect(toAnthropicSseStream(sourceOf([
    'data: {"choices":[{"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"get_","arguments":""}}]},"finish_reason":null}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"current_time","arguments":"{\\"timezone\\":"}}]},"finish_reason":null}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"UTC\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":3,"total_tokens":10}}\n\n',
    'data: [DONE]\n\n',
  ]), { model: 'test-model', messageId: 'msg_tools' }))

  const events = [...sse.matchAll(/event: (\w+)\ndata: (.+)\n/g)].map(([, name, data]) => ({ name, data: JSON.parse(data) }))
  assert.deepEqual(events.map((e) => e.name), [
    'message_start',
    'content_block_start',
    'content_block_delta',
    'content_block_stop',
    'message_delta',
    'message_stop',
  ])
  assert.deepEqual(events[1].data.content_block, {
    type: 'tool_use',
    id: 'call_1',
    name: 'get_current_time',
    input: {},
  })
  assert.equal(events[1].data.index, 0)
  assert.deepEqual(events[2].data.delta, {
    type: 'input_json_delta',
    partial_json: '{"timezone":"UTC"}',
  })
  assert.equal(events[3].data.index, 0)
  assert.equal(events[4].data.delta.stop_reason, 'tool_use')
  assert.deepEqual(events[4].data.usage, { output_tokens: 3, input_tokens: 7 })
})

test('toAnthropicSseStream keeps max_tokens when a streamed tool call was truncated', async () => {
  const sse = await collect(toAnthropicSseStream(sourceOf([
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"get_current_time","arguments":"{\\"time"}}]},"finish_reason":"length"}]}\n\n',
    'data: [DONE]\n\n',
  ]), { model: 'm', messageId: 'msg_truncated' }))
  assert.match(sse, /"stop_reason":"max_tokens"/)
})

test('toAnthropicSseStream numbers text and multiple tool_use blocks in one stream', async () => {
  const sse = await collect(toAnthropicSseStream(sourceOf([
    'data: {"choices":[{"delta":{"content":"Checking."},"finish_reason":null}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"get_current_time","arguments":"{}"}}]},"finish_reason":null}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":1,"id":"call_2","type":"function","function":{"name":"get_current_page","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\n',
    'data: [DONE]\n\n',
  ]), { model: 'm', messageId: 'msg_multi' }))
  const events = [...sse.matchAll(/event: (\w+)\ndata: (.+)\n/g)].map(([, name, data]) => ({ name, data: JSON.parse(data) }))
  const starts = events.filter((event) => event.name === 'content_block_start')
  assert.deepEqual(starts.map((event) => event.data.index), [0, 1, 2])
  assert.deepEqual(starts.map((event) => event.data.content_block.type), ['text', 'tool_use', 'tool_use'])
  const stops = events.filter((event) => event.name === 'content_block_stop')
  assert.deepEqual(stops.map((event) => event.data.index), [0, 1, 2])
  const messageDelta = events.find((event) => event.name === 'message_delta')
  assert.ok(messageDelta)
  assert.equal(messageDelta.data.delta.stop_reason, 'tool_use')
})

test('toAnthropicSseStream reports an empty stream as an error, not end_turn', async () => {
  const sse = await collect(toAnthropicSseStream(sourceOf(['data: [DONE]\n\n']), { model: 'm', messageId: 'msg_2' }))
  assert.match(sse, /event: error/)
  assert.match(sse, /"type":"api_error"/)
  assert.doesNotMatch(sse, /event: message_stop/)
})

test('toAnthropicSseStream turns a source read failure into an Anthropic error event', async () => {
  const encoder = new TextEncoder()
  const failing = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n'))
    },
    pull(controller) {
      controller.error(new Error('upstream broke'))
    },
  })
  const sse = await collect(toAnthropicSseStream(failing, { model: 'm', messageId: 'msg_3' }))
  assert.match(sse, /event: content_block_delta/)
  assert.match(sse, /event: error/)
  assert.match(sse, /"type":"api_error"/)
  assert.match(sse, /upstream broke/)
  assert.doesNotMatch(sse, /message_stop/)
})

test('toAnthropicSseStream handles an event split across chunk boundaries', async () => {
  const sse = await collect(toAnthropicSseStream(sourceOf([
    'data: {"choices":[{"delta":{"cont',
    'ent":"split"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
  ]), { model: 'm', messageId: 'msg_4' }))
  assert.match(sse, /"text":"split"/)
  assert.match(sse, /event: message_stop/)
})

test('toAnthropicSseStream propagates client cancellation to the source', async () => {
  let cancelled = false
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n'))
    },
    cancel() {
      cancelled = true
    },
  })
  const reader = toAnthropicSseStream(source, { model: 'm', messageId: 'msg_5' }).getReader()
  await reader.read() // message_start
  await reader.read() // content_block_start
  await reader.read() // content_block_delta
  await reader.cancel()
  assert.equal(cancelled, true)
})

test('parseAnthropicRequest: non-public image URLs are rejected early', () => {
  for (const url of ['http://example.com/a.jpg', 'https://127.0.0.1/a.jpg', 'https://localhost/a.jpg']) {
    assert.match(
      errorOf({ model: 'm', max_tokens: 1, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'url', url } }] }] }),
      /not public HTTPS/,
    )
  }
})
