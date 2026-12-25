import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')

test('Chat UI wires the browser tool registry through a bounded tool loop', () => {
  const chat = read('./src/pages/Chat.tsx')
  assert.match(chat, /import \{ getClientToolDefinitions, runClientToolCalls \} from '\.\.\/lib\/tools'/)
  assert.match(chat, /const MAX_TOOL_ROUNDS = 5/)
  assert.match(chat, /toolRequestPayload\(allToolDefinitions, toolsEnabled, history\)/)
  assert.match(chat, /onToolCalls/)
  assert.match(chat, /runClientToolCalls\(requestedToolCalls,/)
  assert.match(chat, /role === 'tool'\) return null/)
  assert.match(chat, /aria-pressed=\{toolsEnabled\}/)
  assert.match(chat, /modelHasTools/)
  assert.match(chat, /Tools: on|Tools: off/)
  assert.equal(/\beval\s*\(/.test(chat), false)
  assert.equal(/new\s+Function\s*\(/.test(chat), false)
})

test('Chat UI renders tool call cards with escaped text and no raw HTML', () => {
  const chat = read('./src/pages/Chat.tsx')
  assert.match(chat, /Arguments/)
  assert.match(chat, /Result/)
  assert.match(chat, /call\.status === 'running'/)
  assert.equal(/dangerouslySetInnerHTML/.test(chat), false)
})
