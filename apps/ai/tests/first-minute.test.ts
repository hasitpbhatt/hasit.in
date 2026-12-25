import { test } from 'node:test'
import assert from 'node:assert/strict'
import { audienceForUser, taskSuggestions, starterGreeting } from '../src/lib/onboarding'
import { STARTER_CREDITS } from '../src/lib/starter'
import { typicalQuestions } from '../src/lib/chat-mobile'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const chat = read('./src/pages/Chat.tsx')

test('every suggestion is a complete, sendable prompt', () => {
  for (const audience of ['everyday', 'developer', 'student', 'professional', 'enthusiast'] as const) {
    const list = taskSuggestions(audience)
    assert.ok(list.length >= 4, `${audience} gets at least four prompts`)
    for (const prompt of list) {
      assert.ok(prompt.trim().length > 8, `usable prompt: ${prompt}`)
      assert.ok(!/^(debug|summarize) this$/i.test(prompt.trim()), 'no context-free stubs')
    }
  }
})

test('suggestions are never code-only for a non-developer', () => {
  const everyday = taskSuggestions('everyday').join(' ').toLowerCase()
  assert.ok(!/quicksort|regex|sql query|api call/.test(everyday), 'everyday prompts avoid code jargon')
})

test('the developer set leads with buildable work', () => {
  const dev = taskSuggestions('developer').join(' ').toLowerCase()
  assert.ok(/code|python|sql|api|debug|function/.test(dev), 'developer prompts are technical')
})

test('the professional set suits documents rather than code', () => {
  const pro = taskSuggestions('professional').join(' ').toLowerCase()
  assert.ok(/summar|contract|email|report|bullet/.test(pro), 'professional prompts target documents')
  assert.ok(!/quicksort/.test(pro), 'no sorting algorithm for a lawyer')
})

test('suggestion sets are distinct across audiences', () => {
  const sets = new Map<string, string>()
  for (const audience of ['everyday', 'developer', 'professional'] as const) {
    const joined = taskSuggestions(audience).join('|')
    assert.ok(!sets.has(joined), `${audience} must not duplicate another set`)
    sets.set(joined, audience)
  }
})

test('every audience has a panel — no empty state falls through', () => {
  for (const audience of ['everyday', 'developer', 'student', 'professional', 'enthusiast'] as const) {
    assert.ok(taskSuggestions(audience).length > 0, audience)
  }
})

test('starter greeting names the grant in task terms', () => {
  const greeting = starterGreeting(STARTER_CREDITS)
  assert.match(greeting, /100,000/, 'names the actual grant')
  assert.match(greeting, /question/, 'translates into questions')
  assert.ok(!/1 cr = 1 token/.test(greeting), 'no token math')
})

test('Chat uses the onboarding seams', () => {
  assert.ok(chat.includes('taskSuggestions('), 'empty state is audience-aware')
  assert.ok(chat.includes('audienceForUser('), 'audience is derived, not hard-coded')
  assert.ok(chat.includes('starterGreeting('), 'greeting comes from the tested seam')
  assert.ok(!chat.includes("['Explain quantum entanglement simply'"), 'hard-coded suggestion list removed')
})

test('audienceForUser defaults to the broadest audience', () => {
  assert.equal(audienceForUser({ role: 'user' }), 'everyday')
  assert.equal(audienceForUser(null), 'everyday')
  assert.equal(audienceForUser({ role: 'admin' }), 'developer')
})

test('helpers remain loadable (fixture guard)', () => {
  assert.ok(typicalQuestions(100_000) >= 10)
})


test('the starter greeting states the balance the account actually has', () => {
  const legacy = starterGreeting(10_000)
  assert.match(legacy, /10,000/, 'a 10k account is told 10,000')
  assert.ok(!/100,000/.test(legacy), 'a 10k account is never told it has 100,000')
  assert.match(legacy, /question/, 'still translates into task terms')
})

test('Chat greets with the user balance, not the headline starter constant', () => {
  assert.ok(chat.includes('starterGreeting(user.balance_credits)'), 'greeting uses the real balance')
  assert.ok(!chat.includes('starterGreeting(STARTER_CREDITS)'), 'no hard-coded 100k greeting')
})
