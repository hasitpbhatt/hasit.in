import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatChatCostHint } from '../src/lib/chat-mobile'
import { DEFAULT_MAX_OUTPUT_TOKENS, resolveMaxOutputTokens } from '../functions/lib/metering'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const chat = read('./src/pages/Chat.tsx')
const route = read('./functions/routes/chat.ts')
const docs = read('./src/pages/ApiDocs.tsx')

test('cost hint always explains credits in task terms and shows the balance', () => {
  assert.equal(
    formatChatCostHint(10_000, null),
    'Balance 10,000 cr · ≈ 4 questions left',
  )
})

test('cost hint shows the estimate and shortfall when spendable credits are insufficient', () => {
  const sufficient = formatChatCostHint(10_000, { estimated_credits: 1_250, sufficient: true, spendable: 10_000, max_tokens: 4_096 })
  assert.equal(sufficient, 'reserve ≈ 1,250 cr · up to 4,096 output tokens · 10,000 cr · ≈ 4 questions left')

  const short = formatChatCostHint(500, { estimated_credits: 9_000, sufficient: false, spendable: 500, max_tokens: 4_096 })
  assert.equal(short, 'reserve ≈ 9,000 cr · up to 4,096 output tokens · only 500 cr spendable · ≈ 0 questions left')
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

test('omitted output limits use a usable default rather than the model ceiling', () => {
  assert.equal(DEFAULT_MAX_OUTPUT_TOKENS, 4096)
  assert.equal(resolveMaxOutputTokens(undefined, 200_000), 4096)
  assert.equal(resolveMaxOutputTokens(null, 200_000), 4096)
  assert.equal(resolveMaxOutputTokens(12_000, 200_000), 12_000, 'callers can explicitly request more output')
  assert.equal(resolveMaxOutputTokens(12_000, 2_000), 2_000, 'the model limit still wins')
  assert.equal(resolveMaxOutputTokens(256_000, 256_000), 256_000, 'a 256k alias ceiling honours a 256k request')
  assert.equal(resolveMaxOutputTokens(256_000, 1_000_000), 256_000, 'requests are not capped below the alias ceiling')
  assert.equal(resolveMaxOutputTokens(0, 200_000), 4096, 'invalid/zero limits fall back safely')
})

test('the starter balance can cover a normal default chat reserve on a 200k-output model', () => {
  const reserve = resolveMaxOutputTokens(undefined, 200_000) + Math.ceil('Hi'.length / 4) + 4
  assert.ok(reserve < 100_000, `default reserve (${reserve}) fits the 100k starter balance`)
})

test('API docs distinguish the output reserve from final provider-reported billing', () => {
  assert.match(docs, /reserves up to 4,096 output/)
  assert.match(docs, /not the final charge/)
})
