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
    { tools: [{ name: 'x' }] },
    { tool_choice: { type: 'auto' } },
    { thinking: { type: 'enabled', budget_tokens: 10 } },
    { top_k: 5 },
    { stop_sequences: ['\n'] },
  ]) {
    assert.match(errorOf({ ...base, ...extra }), /not supported/)
  }
  // An explicit empty tools array is what Anthropic SDKs send by default.
  assert.doesNotThrow(() => parse({ ...base, tools: [] }))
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
  assert.match(errorOf('not an object'), /JSON object/)
})

test('parseAnthropicRequest: text and image budgets match the gateway limits', () => {
  const text = 'x'.repeat(MAX_MESSAGE_TEXT_CHARS + 1)
  assert.match(
    errorOf({ model: 'm', max_tokens: 1, messages: [{ role: 'user', content: text }] }),
    /100,000 text characters/,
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
