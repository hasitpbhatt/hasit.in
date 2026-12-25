import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')

const files = [
  './src/components/WeeklyQuests.tsx',
  './src/components/Badges.tsx',
  './src/components/FriendsStreaks.tsx',
  './src/components/SeasonalEvents.tsx',
]

test('Earn widgets never swallow failures with a fake interceptor comment', () => {
  for (const path of files) {
    const src = read(path)
    assert.ok(!src.includes('Error handled by api interceptor'), `${path} removes the fake interceptor comment`)
    assert.ok(src.includes('role="alert"'), `${path} surfaces errors as alerts`)
  }
})

test('Earn widgets provide specific failure copy and retry paths', () => {
  const weekly = read('./src/components/WeeklyQuests.tsx')
  const badges = read('./src/components/Badges.tsx')
  const friends = read('./src/components/FriendsStreaks.tsx')
  const seasonal = read('./src/components/SeasonalEvents.tsx')

  assert.ok(weekly.includes('Could not load weekly quests.'))
  assert.ok(weekly.includes('Retry'))
  assert.ok(badges.includes('Could not load badges.'))
  assert.ok(friends.includes('Could not load friends.'))
  assert.ok(friends.includes('Retry'))
  assert.ok(seasonal.includes('Could not load events.'))
})
