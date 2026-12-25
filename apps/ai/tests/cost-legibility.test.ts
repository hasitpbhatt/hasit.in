import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  formatChatCostHint,
  typicalQuestions,
  QUESTIONS_TOKENS_ASSUMPTION,
} from '../src/lib/chat-mobile'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')

const balance = 100_000
const estimate = 4_200

test('cost hint translates credits into questions, not just tokens', () => {
  const hint = formatChatCostHint(balance, { estimated_credits: estimate, sufficient: true, spendable: balance })
  assert.match(hint, /≈ \d+ questions/, 'names the practical unit')
  assert.ok(!/1 cr = 1 token/.test(hint), 'no longer leads with raw token math')
  assert.match(hint, /100,000/, 'still shows the balance')
})

test('typicalQuestions divides balance by the per-question assumption', () => {
  assert.equal(typicalQuestions(100_000), Math.floor(100_000 / QUESTIONS_TOKENS_ASSUMPTION))
  assert.equal(typicalQuestions(0), 0)
  assert.equal(typicalQuestions(-5), 0)
})

test('a starter balance reads as a useful number of questions', () => {
  const n = typicalQuestions(100_000)
  assert.ok(n >= 10, `100k should read as at least 10 questions, got ${n}`)
})

test('insufficient balance says what is spendable in question terms too', () => {
  const hint = formatChatCostHint(500, { estimated_credits: estimate, sufficient: false, spendable: 400 })
  assert.match(hint, /400/, 'shows the spendable amount')
  assert.match(hint, /question/, 'stays in task terms')
})

test('no estimate still communicates balance in question terms', () => {
  const hint = formatChatCostHint(balance, null)
  assert.match(hint, /question/)
})

test('the chat footer renders the task-based hint', () => {
  const chat = read('./src/pages/Chat.tsx')
  assert.ok(chat.includes('formatChatCostHint('), 'footer uses the tested seam')
})
