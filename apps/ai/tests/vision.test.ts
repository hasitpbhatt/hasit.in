import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAX_IMAGE_URL_CHARS,
  MAX_IMAGES_PER_REQUEST,
  MAX_MESSAGE_TEXT_CHARS,
  contentImageCount,
  contentTextLength,
  isAllowedImageUrl,
  parseOpenAiMessages,
} from '../functions/lib/openai-messages'

const imagePart = (url = 'data:image/jpeg;base64,AAAA') => ({
  type: 'image_url' as const,
  image_url: { url },
})

function parse(raw: unknown) {
  const result = parseOpenAiMessages(raw)
  if (!result.ok) assert.fail(result.error)
  return result.messages
}

test('parseOpenAiMessages: plain string content passes through', () => {
  const messages = parse([
    { role: 'system', content: 'be brief' },
    { role: 'user', content: 'hello' },
  ])
  assert.deepEqual(messages, [
    { role: 'system', content: 'be brief' },
    { role: 'user', content: 'hello' },
  ])
})

test('parseOpenAiMessages: multimodal text + image parts are preserved', () => {
  const messages = parse([
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Estimate calories' },
        imagePart('data:image/jpeg;base64,BBBB'),
      ],
    },
  ])
  assert.equal(messages.length, 1)
  assert.equal(Array.isArray(messages[0].content), true)
  const parts = messages[0].content as Array<{ type: string; text?: string; image_url?: { url: string } }>
  assert.deepEqual(parts[0], { type: 'text', text: 'Estimate calories' })
  assert.deepEqual(parts[1], { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,BBBB' } })
})

test('parseOpenAiMessages: image detail is kept, unknown fields dropped', () => {
  const messages = parse([
    {
      role: 'user',
      content: [
        {
          type: 'image_url',
          image_url: { url: 'https://example.com/meal.jpg', detail: 'low', extra: 'x' },
        },
      ],
    },
  ])
  assert.deepEqual((messages[0].content as unknown[])[0], {
    type: 'image_url',
    image_url: { url: 'https://example.com/meal.jpg', detail: 'low' },
  })
})

test('parseOpenAiMessages: an unsupported part rejects the request', () => {
  const result = parseOpenAiMessages([{ role: 'user', content: [{ type: 'audio', data: 'x' }] }])
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.error, /messages\[0\]\.content/)
})

test('parseOpenAiMessages: an empty image URL rejects the request', () => {
  const result = parseOpenAiMessages([{ role: 'user', content: [imagePart('')] }])
  assert.equal(result.ok, false)
})

test('parseOpenAiMessages: developer role maps to system in place', () => {
  const messages = parse([
    { role: 'system', content: 'base rules' },
    { role: 'user', content: 'question' },
    { role: 'assistant', content: 'answer' },
    { role: 'developer', content: 'newer developer instructions' },
  ])
  assert.deepEqual(messages.map((message) => message.role), ['system', 'user', 'assistant', 'system'])
  assert.equal(messages[3].content, 'newer developer instructions')
})

test('parseOpenAiMessages: developer role keeps multimodal content', () => {
  const messages = parse([
    {
      role: 'developer',
      content: [{ type: 'text', text: 'look closely' }, imagePart('data:image/png;base64,AAAA')],
    },
  ])
  assert.equal(messages[0].role, 'system')
  assert.deepEqual(messages[0].content, [
    { type: 'text', text: 'look closely' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
  ])
})

test('parseOpenAiMessages: developer content errors report the original message index', () => {
  const result = parseOpenAiMessages([
    { role: 'system', content: 'ok' },
    { role: 'developer', content: null },
  ])
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.error, /messages\[1\]\.content/)
})

test('parseOpenAiMessages: legacy function role is rejected and tool role requires tool_call_id', () => {
  const legacy = parseOpenAiMessages([
    { role: 'user', content: 'ok' },
    { role: 'function', content: 'tool result' },
  ])
  assert.equal(legacy.ok, false)
  if (!legacy.ok) {
    assert.match(legacy.error, /messages\[1\]\.role/)
    assert.match(legacy.error, /legacy function role/)
  }

  const missingId = parseOpenAiMessages([
    { role: 'user', content: 'ok' },
    { role: 'tool', content: 'tool result' },
  ])
  assert.equal(missingId.ok, false)
  if (!missingId.ok) assert.match(missingId.error, /messages\[1\]\.tool_call_id/)
})

test('parseOpenAiMessages: unknown and case-varied roles are rejected with the received role', () => {
  for (const role of ['System', 'USER', 'assistant ', '', 42, undefined]) {
    const result = parseOpenAiMessages([{ role, content: 'ok' }])
    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.match(result.error, /messages\[0\]\.role/)
      if (typeof role === 'string') assert.ok(result.error.includes(JSON.stringify(role)))
    }
  }
})

test('parseOpenAiMessages: assistant tool calls normalize and legacy function_call is rejected', () => {
  const withToolCalls = parseOpenAiMessages([
    { role: 'user', content: 'what time is it?' },
    {
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_current_time', arguments: '{}' } }],
    },
    { role: 'tool', tool_call_id: 'call_1', content: '{"iso":"2026-01-01T00:00:00.000Z"}' },
  ])
  assert.equal(withToolCalls.ok, true)
  if (withToolCalls.ok) {
    assert.equal(withToolCalls.messages[1].content, '')
    assert.deepEqual(withToolCalls.messages[1].tool_calls, [
      { id: 'call_1', type: 'function', function: { name: 'get_current_time', arguments: '{}' } },
    ])
    assert.deepEqual(withToolCalls.messages[2], {
      role: 'tool',
      content: '{"iso":"2026-01-01T00:00:00.000Z"}',
      tool_call_id: 'call_1',
    })
  }

  const withFunctionCall = parseOpenAiMessages([
    { role: 'assistant', content: null, function_call: { name: 'lookup', arguments: '{}' } },
  ])
  assert.equal(withFunctionCall.ok, false)
  if (!withFunctionCall.ok) assert.match(withFunctionCall.error, /messages\[0\]\.function_call/)
})

test('parseOpenAiMessages: tool_calls and tool_call_id are rejected on the wrong roles', () => {
  const toolCallsOnUser = parseOpenAiMessages([
    { role: 'user', content: 'hi', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'x', arguments: '{}' } }] },
  ])
  assert.equal(toolCallsOnUser.ok, false)
  if (!toolCallsOnUser.ok) assert.match(toolCallsOnUser.error, /only valid on assistant messages/)

  const toolCallIdOnAssistant = parseOpenAiMessages([
    { role: 'assistant', content: 'hi', tool_call_id: 'call_1' },
  ])
  assert.equal(toolCallIdOnAssistant.ok, false)
  if (!toolCallIdOnAssistant.ok) assert.match(toolCallIdOnAssistant.error, /only valid on tool messages/)
})

test('parseOpenAiMessages: requests exceeding the image budget are rejected', () => {
  const content = Array.from({ length: MAX_IMAGES_PER_REQUEST + 1 }, () => imagePart())
  const result = parseOpenAiMessages([{ role: 'user', content }])
  assert.equal(result.ok, false)
})

test('parseOpenAiMessages: the image budget spans messages', () => {
  const content = Array.from({ length: MAX_IMAGES_PER_REQUEST }, () => imagePart())
  const result = parseOpenAiMessages([
    { role: 'user', content },
    { role: 'user', content: [imagePart()] },
  ])
  assert.equal(result.ok, false, 'the ninth image must reject the whole request')

  const withinBudget = parse([
    { role: 'user', content },
    { role: 'user', content: 'text still fits' },
  ])
  assert.equal(withinBudget.length, 2)
  assert.equal(withinBudget.reduce((n, m) => n + contentImageCount(m.content), 0), MAX_IMAGES_PER_REQUEST)
  assert.equal(withinBudget[1].content, 'text still fits')
})

test('parseOpenAiMessages: oversized image URLs are rejected', () => {
  const result = parseOpenAiMessages([
    { role: 'user', content: [imagePart(`data:image/jpeg;base64,${'A'.repeat(MAX_IMAGE_URL_CHARS + 1)}`)] },
  ])
  assert.equal(result.ok, false)
})

// Regression: long-context models (256k+) could not receive a single
// message over the old 100k-char cap (~25k tokens). The per-message budget
// is now 1,000,000 chars (~250k tokens at the metering estimate).
test('parseOpenAiMessages: long messages within the raised budget are accepted', () => {
  assert.equal(MAX_MESSAGE_TEXT_CHARS, 1_000_000)
  const long = 'x'.repeat(250_000)
  const plain = parseOpenAiMessages([{ role: 'user', content: long }])
  assert.equal(plain.ok, true, 'a 250k-char single message should pass')
  const parts = parseOpenAiMessages([{ role: 'user', content: [{ type: 'text', text: long }] }])
  assert.equal(parts.ok, true, 'a 250k-char text part should pass')
})

test('parseOpenAiMessages: oversized text messages are rejected', () => {
  const plain = parseOpenAiMessages([{ role: 'user', content: 'a'.repeat(MAX_MESSAGE_TEXT_CHARS + 1) }])
  const part = parseOpenAiMessages([
    { role: 'user', content: [{ type: 'text', text: 'b'.repeat(MAX_MESSAGE_TEXT_CHARS + 1) }] },
  ])
  assert.equal(plain.ok, false)
  assert.equal(part.ok, false)
})

test('parseOpenAiMessages: the size error names the offending message, the size, and the limit', () => {
  const result = parseOpenAiMessages([
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: 'hello' },
    { role: 'user', content: 'x'.repeat(MAX_MESSAGE_TEXT_CHARS + 1) },
  ])
  assert.equal(result.ok, false)
  if (result.ok) return
  assert.match(result.error, /^messages\[2\]\.content/)
  assert.match(result.error, new RegExp((MAX_MESSAGE_TEXT_CHARS + 1).toLocaleString('en-US')))
  assert.match(result.error, new RegExp(MAX_MESSAGE_TEXT_CHARS.toLocaleString('en-US')))
})

test('parseOpenAiMessages: empty assistant content is accepted as an empty turn', () => {
  // OpenAI histories carry content: null (or []) on assistant turns with only
  // tool calls. Rejecting them turned a valid conversation into a 400.
  for (const empty of [null, undefined, []]) {
    const messages = parse([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: empty },
      { role: 'user', content: 'again' },
    ])
    assert.deepEqual(messages[1], { role: 'assistant', content: '' })
  }
})

test('parseOpenAiMessages: null content is still rejected for user and system turns', () => {
  assert.equal(parseOpenAiMessages([{ role: 'user', content: null }]).ok, false)
  assert.equal(parseOpenAiMessages([{ role: 'system', content: null }]).ok, false)
})

test('image URLs: only public HTTPS and base64 image data are forwarded', () => {
  assert.equal(isAllowedImageUrl('https://example.com/meal.jpg'), true)
  assert.equal(isAllowedImageUrl('data:image/png;base64,AAAA'), true)
  assert.equal(isAllowedImageUrl('data:image/jpeg;base64,AAAA'), true)
  assert.equal(isAllowedImageUrl('http://example.com/meal.jpg'), false)
  assert.equal(isAllowedImageUrl('file:///etc/passwd'), false)
  assert.equal(isAllowedImageUrl('data:image/svg+xml;base64,AAAA'), false)
  assert.equal(isAllowedImageUrl('data:text/html;base64,AAAA'), false)
  assert.equal(isAllowedImageUrl('https://localhost/a.jpg'), false)
  assert.equal(isAllowedImageUrl('https://127.0.0.1/a.jpg'), false)
  assert.equal(isAllowedImageUrl('https://[::1]/a.jpg'), false)
  assert.equal(isAllowedImageUrl('https://10.0.0.1/a.jpg'), false)
  assert.equal(isAllowedImageUrl('https://192.168.1.2/a.jpg'), false)
  assert.equal(isAllowedImageUrl('https://172.20.0.1/a.jpg'), false)
  assert.equal(isAllowedImageUrl('https://169.254.169.254/latest/meta-data'), false)
  assert.equal(isAllowedImageUrl('https://metadata.google.internal/x'), false)
  assert.equal(isAllowedImageUrl('not a url'), false)
})

test('image detail only accepts auto, low, or high', () => {
  const messages = parse([
    {
      role: 'user',
      content: [{ type: 'image_url', image_url: { url: 'https://example.com/a.jpg', detail: 'ultra' } }],
    },
  ])
  assert.deepEqual((messages[0].content as unknown[])[0], {
    type: 'image_url',
    image_url: { url: 'https://example.com/a.jpg' },
  })
})

test('contentTextLength / contentImageCount sum parts', () => {
  const content = [
    { type: 'text' as const, text: 'abcd' },
    imagePart(),
    { type: 'text' as const, text: 'ef' },
  ]
  assert.equal(contentTextLength(content), 6)
  assert.equal(contentImageCount(content), 1)
  assert.equal(contentTextLength('plain'), 5)
  assert.equal(contentImageCount('plain'), 0)
})
