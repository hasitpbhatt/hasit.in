import { test } from 'node:test'
import assert from 'node:assert/strict'
import economyApp, {
  computeCheckinPreview,
  mergeQuestProgress,
} from '../functions/routes/economy'

test('weekly quest routes are registered on the economy app', () => {
  const routes = economyApp.routes.map((route) => `${route.method} ${route.path}`)
  assert.ok(routes.includes('GET /api/weekly-quests'), `missing GET /api/weekly-quests in ${routes.join(', ')}`)
  assert.ok(routes.includes('POST /api/weekly-quests/:id/claim'), 'missing weekly quest claim route')
})

test('check-in preview keeps yesterday’s streak and projects today’s milestone reward', () => {
  const preview = computeCheckinPreview(
    [{ checkin_date: '2026-12-24', streak: 6, reward: 50_000 }],
    Date.parse('2026-12-25T12:00:00Z'),
  )
  assert.equal(preview.checked_in_today, false)
  assert.equal(preview.streak, 6)
  assert.equal(preview.streak_if_checked_in, 7)
  assert.equal(preview.today_reward, 550_000)
  assert.equal(preview.next_milestone?.day, 7)
})

test('check-in preview resets a broken streak but keeps a streak already earned today', () => {
  const broken = computeCheckinPreview(
    [{ checkin_date: '2026-12-22', streak: 6, reward: 50_000 }],
    Date.parse('2026-12-25T12:00:00Z'),
  )
  assert.equal(broken.streak, 0)
  assert.equal(broken.streak_if_checked_in, 1)
  assert.equal(broken.today_reward, 50_000)

  const checked = computeCheckinPreview(
    [{ checkin_date: '2026-12-25', streak: 7, reward: 550_000 }],
    Date.parse('2026-12-25T12:00:00Z'),
  )
  assert.equal(checked.checked_in_today, true)
  assert.equal(checked.streak, 7)
})

test('memory move quests are lower-is-better while normal quests accumulate upward', () => {
  assert.deepEqual(mergeQuestProgress('memory_moves', null, 12, 8), { current: 12, completed: false })
  assert.deepEqual(mergeQuestProgress('memory_moves', 12, 6, 8), { current: 6, completed: true })
  assert.deepEqual(mergeQuestProgress('memory_moves', 6, 9, 8), { current: 6, completed: true })

  assert.deepEqual(mergeQuestProgress('typing_wpm', 60, 85, 80), { current: 85, completed: true })
  assert.deepEqual(mergeQuestProgress('typing_wpm', 90, 50, 80), { current: 90, completed: true })
})
