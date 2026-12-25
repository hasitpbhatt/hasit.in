import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  hasStarterCredits,
  requiresBalanceWarning,
  STARTER_CREDITS,
  STARTER_WINDOW_MS,
} from '../src/lib/starter'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const chat = read('./src/pages/Chat.tsx')
const central = read('./functions/lib/central-identity.ts')

test('starter credits are 100,000 and match the server grant', () => {
  assert.equal(STARTER_CREDITS, 100_000)
  assert.ok(central.includes('STARTER_CREDITS = 100_000'))
  assert.ok(central.includes("reason, meta, created_at)\n       VALUES (?, ?, ?, 'signup_bonus'"))
})

test('hasStarterCredits recognizes a fresh starter account only', () => {
  const now = 1_700_000_000_000
  assert.equal(hasStarterCredits({ balance_credits: 100_000, created_at: now }, now), true)
  assert.equal(
    hasStarterCredits({ balance_credits: 100_000, created_at: now - STARTER_WINDOW_MS + 1 }, now),
    true,
  )
  assert.equal(
    hasStarterCredits({ balance_credits: 100_000, created_at: now - STARTER_WINDOW_MS }, now),
    false,
  )
  assert.equal(hasStarterCredits({ balance_credits: 100_000, created_at: now + 1_000 }, now), false)
})

// A starter who has already sent a message must stay a starter. Exact-balance
// equality used to drop them the instant they spent 1 credit.
test('hasStarterCredits survives spending part of the grant', () => {
  const now = 1_700_000_000_000
  assert.equal(hasStarterCredits({ balance_credits: 99_400, created_at: now }, now), true)
  assert.equal(hasStarterCredits({ balance_credits: 100_600, created_at: now }, now), true)
  assert.equal(hasStarterCredits({ balance_credits: 12_000, created_at: now }, now), true)
  assert.equal(hasStarterCredits({ balance_credits: 9_999, created_at: now }, now), false)
})

test('a first-day starter with a full grant never sees the low-balance warning', () => {
  const now = 1_700_000_000_000
  const user = { balance_credits: 100_000, created_at: now }
  assert.equal(requiresBalanceWarning(user.balance_credits, hasStarterCredits(user, now)), false)
  // ...and still not after their first exchange.
  assert.equal(requiresBalanceWarning(99_400, hasStarterCredits(user, now)), false)
})

test('the low-balance warning keeps the 100,000 cutoff for established accounts', () => {
  // 150k is 60 typical questions: not low, so no warning. Widening the cutoff
  // to 200k would nudge accounts that previously had headroom off-banner.
  assert.equal(requiresBalanceWarning(150_000, false), false)
  assert.equal(requiresBalanceWarning(100_000, false), false)
  assert.equal(requiresBalanceWarning(99_999, false), true)
  assert.equal(requiresBalanceWarning(500_000, false), false)
})

test('Chat guides starter users and suppresses the misleading low-balance warning', () => {
  assert.ok(chat.includes('hasStarterCredits(user'), 'Chat computes starter state from the signed-in user')
  assert.ok(chat.includes('starterGreeting('), 'empty state explains the starter grant via the tested seam')
  assert.ok(chat.includes('requiresBalanceWarning('), 'Chat uses the tested low-balance seam')
  assert.ok(!chat.includes('user.balance_credits < 100_000'), 'no hard-coded 100k cutoff')
})
