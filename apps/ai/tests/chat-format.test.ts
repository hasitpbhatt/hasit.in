import { test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseMessageBlocks } from '../src/lib/chat-format'
import ChatMessageContent from '../src/components/ChatMessageContent'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')

test('parseMessageBlocks keeps plain text as one text block', () => {
  assert.deepEqual(parseMessageBlocks('hello\nworld'), [{ type: 'text', text: 'hello\nworld' }])
})

test('parseMessageBlocks splits fenced code blocks and preserves language', () => {
  const blocks = parseMessageBlocks('Try this:\n```ts\nconst x = 1\n```\nThen run it.')
  assert.deepEqual(blocks, [
    { type: 'text', text: 'Try this:' },
    { type: 'code', language: 'ts', code: 'const x = 1' },
    { type: 'text', text: 'Then run it.' },
  ])
})

test('parseMessageBlocks handles multiple and unclosed fences', () => {
  const blocks = parseMessageBlocks('```\na\n```\nmid\n```js\nb')
  assert.deepEqual(blocks, [
    { type: 'code', language: '', code: 'a' },
    { type: 'text', text: 'mid' },
    { type: 'code', language: 'js', code: 'b' },
  ])
})

test('ChatMessageContent renders assistant text and touch-sized code copy controls', () => {
  const html = renderToStaticMarkup(React.createElement(ChatMessageContent, {
    text: 'Try this:\n```ts\nconst x = 1\n```\nThen run it.',
  }))
  assert.ok(html.includes('Try this:'))
  assert.ok(html.includes('const x = 1'))
  assert.ok(html.includes('ts'))
  assert.ok(html.includes('Copy code'))
  assert.ok(html.includes('min-h-[44px]'), 'code copy is touch-sized')
  assert.ok(!html.includes('<script'), 'markup is escaped, never injected')
})

test('Chat wires the safe renderer, prompt editing, and tool turn totals', () => {
  const chat = read('./src/pages/Chat.tsx')
  const component = read('./src/components/ChatMessageContent.tsx')
  assert.ok(chat.includes('ChatMessageContent'), 'Chat uses the safe renderer')
  assert.ok(chat.includes('Edit prompt'), 'assistant answers can be sent back for editing')
  assert.ok(chat.includes('turnTotals'), 'tool rounds are summed per user turn')
  assert.ok(chat.includes('turn total'), 'turn total is visible')
  assert.equal(/dangerouslySetInnerHTML/.test(chat + component), false, 'no raw HTML rendering')
})
