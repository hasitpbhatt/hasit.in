import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hasStarterCredits, STARTER_CREDITS, STARTER_WINDOW_MS } from '../src/lib/starter'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const chat = read('./src/pages/Chat.tsx')
const central = read('./functions/lib/central-identity.ts')

test('starter credits are exactly 10,000 and match the server grant', () => {
  assert.equal(STARTER_CREDITS, 10_000)
  assert.ok(central.includes('STARTER_CREDITS = 10_000'))
  assert.ok(central.includes("reason, meta, created_at)\n       VALUES (?, ?, ?, 'signup_bonus'"))
})

test('hasStarterCredits recognizes a fresh starter account only', () => {
  const now = 1_700_000_000_000
  assert.equal(hasStarterCredits({ balance_credits: 10_000, created_at: now }, now), true)
  assert.equal(hasStarterCredits({ balance_credits: 10_000, created_at: now - STARTER_WINDOW_MS + 1 }, now), true)
  assert.equal(hasStarterCredits({ balance_credits: 10_000, created_at: now - STARTER_WINDOW_MS }, now), false)
  assert.equal(hasStarterCredits({ balance_credits: 9_999, created_at: now }, now), false)
  assert.equal(hasStarterCredits({ balance_credits: 10_000, created_at: now + 1_000 }, now), false)
})

test('Chat guides starter users and suppresses the misleading low-balance warning', () => {
  assert.ok(chat.includes('hasStarterCredits(user'), 'Chat computes starter state from the signed-in user')
  assert.ok(chat.includes('starter credits'), 'empty state explains the starter grant')
  assert.match(chat, /user\.balance_credits < 100_000 && !lowBalanceDismissed && !isStarterAccount/, 'starter users do not see a low-balance warning')
})
