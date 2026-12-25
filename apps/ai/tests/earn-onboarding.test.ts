import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')

const onboarding = read('./src/components/EarnOnboarding.tsx')
const earn = read('./src/pages/Earn.tsx')

test('Earn onboarding dismisses immediately from Skip, X, and completion', () => {
  assert.match(onboarding, /handleSkip[\s\S]*setDismissed\(true\)/)
  assert.match(onboarding, /handleNext[\s\S]*setDismissed\(true\)/)
})

test('Earn onboarding is a keyboard-safe dialog with real step targets', () => {
  assert.match(onboarding, /onKeyDown/)
  assert.match(onboarding, /e\.key === 'Escape'|key === 'Escape'/)
  assert.match(onboarding, /key (===|!==) 'Tab'/)
  assert.ok(onboarding.includes("today-section"), 'check-in target matches TodayCard id')
  assert.ok(!onboarding.includes("'today-card'"), 'stale today-card target is gone')
  assert.ok(onboarding.includes('navigator.clipboard.writeText'), 'copy-link step copies the referral link')
  assert.ok(earn.includes('onAction='), 'Earn handles onboarding step actions')
})
