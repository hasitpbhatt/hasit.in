import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const today = read('./src/components/TodayCard.tsx')
const earn = read('./src/pages/Earn.tsx')

test('TodayCard shows the reset clock in local time instead of only UTC', () => {
  assert.ok(today.includes('toLocaleTimeString'), 'formats the reset time for the local timezone')
  assert.ok(today.includes('local reset'), 'labels the reset time as local')
  assert.ok(!today.includes('UTC reset'), 'removes the bare UTC-only header label')
})

test('Earn keeps the check-in + three primary earning paths visible and reveals secondary modules on demand', () => {
  assert.ok(earn.includes('showAllTiles'), 'secondary tile visibility is explicit state')
  assert.ok(earn.includes('Show more ways to earn'), 'there is a clear disclosure control')
  const first = earn.indexOf('{/* Arcade Tile */}')
  const weekly = earn.indexOf('{/* Weekly Quests Tile */}')
  const toggle = earn.indexOf('Show more ways to earn')
  assert.ok(first > 0 && weekly > 0 && toggle > weekly, 'primary tiles stay above the secondary reveal')
})
