import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatChatCostHint } from '../src/lib/chat-mobile'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const chat = read('./src/pages/Chat.tsx')
const route = read('./functions/routes/chat.ts')

test('cost hint always explains credits and shows the balance', () => {
  assert.equal(
    formatChatCostHint(10_000, null),
    '1 cr = 1 token · Balance 10,000 cr',
  )
})

test('cost hint shows the estimate and shortfall when spendable credits are insufficient', () => {
  const sufficient = formatChatCostHint(10_000, { estimated_credits: 1_250, sufficient: true, spendable: 10_000 })
  assert.equal(sufficient, '1 cr = 1 token · Estimated up to 1,250 cr · Balance 10,000 cr')

  const short = formatChatCostHint(500, { estimated_credits: 9_000, sufficient: false, spendable: 500 })
  assert.equal(short, '1 cr = 1 token · Estimated up to 9,000 cr · only 500 spendable')
})

test('Chat requests estimates from the server and renders the hint on every breakpoint', () => {
  assert.ok(route.includes("app.post('/api/chat/estimate'"), 'estimate route exists')
  assert.ok(route.includes('estimated_credits: reserve'), 'route returns the reserve estimate')
  assert.ok(chat.includes("api.post<ChatCostEstimate>('/chat/estimate'"), 'Chat calls the estimate endpoint')
  assert.ok(chat.includes('formatChatCostHint('), 'Chat uses the tested formatter')
  assert.ok(chat.includes('id="chat-cost-hint"'), 'hint has a stable id')
  assert.ok(chat.includes('aria-describedby="chat-cost-hint"'), 'textarea is described by the hint')
  assert.ok(!chat.includes('hidden text-xs text-muted min-[360px]:inline'), 'balance is not hidden below 360px')
})
