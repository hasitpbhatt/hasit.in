import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const games = read('./functions/routes/games.ts')
const economy = read('./functions/routes/economy.ts')
const earn = read('./src/pages/Earn.tsx')
const today = read('./src/components/TodayCard.tsx')
const arcade = read('./src/components/ArcadePanel.tsx')
const typing = read('./src/components/TypingGame.tsx')
const memory = read('./src/components/MemoryGame.tsx')

test('game start enforces daily caps and the global pot before creating a round', () => {
  const start = games.indexOf("app.post('/api/games/:game/start'")
  const check = games.indexOf("claimBlockReason(c.env.DB, user.id, 'play', game)", start)
  const insert = games.indexOf('INSERT INTO freellm_game_rounds', start)
  assert.ok(start >= 0 && check > start && insert > check, 'start checks claimBlockReason before inserting a round')
})

test('weekly quest progress syncs pool usage and referral signups', () => {
  assert.ok(economy.includes('syncWeeklyQuestProgress'), 'has a sync helper')
  assert.ok(economy.includes("'pool_tokens_used'"), 'updates pool token quests')
  assert.ok(economy.includes("'referral_signups'"), 'updates referral quests')
  assert.match(economy, /await syncWeeklyQuestProgress\(c\.env\.DB, user\.id\)/, 'called from /api/earn')
})

test('games status returns the real next-level reward and Earn renders it', () => {
  assert.ok(games.includes('next_level'), 'status includes next_level')
  assert.ok(games.includes('levelBonus(nextLevel.level)'), 'uses the server reward table')
  assert.ok(earn.includes('gamesStatus.level.next_level'), 'Earn uses next_level')
  assert.ok(!earn.includes('(gamesStatus.level.level + 1) * 3000'), 'no invented level reward formula')
})

test('TodayCard gives honest arcade feedback and a busy check-in state', () => {
  assert.ok(today.includes('Arcade earned'), 'arcade total is labeled accurately')
  assert.ok(!today.includes('earnedToday > 100_000'), 'unreachable 100k arcade achievement is removed')
  assert.ok(today.includes('checkingIn'), 'TodayCard accepts check-in busy state')
  assert.ok(earn.includes('checkingIn={busyAction === \'checkin\'}'), 'Earn passes the busy state')
  assert.ok(!today.includes("window.dispatchEvent(new CustomEvent('earn-reward', { detail: { kind: 'checkin' } }))"), 'confetti is not fired before the request succeeds')
})

test('arcade and Earn refresh when a game is claimed', () => {
  assert.ok(arcade.includes("addEventListener('earn-reward'"), 'ArcadePanel reloads on reward events')
  assert.ok(earn.includes("addEventListener('earn-reward'"), 'Earn reloads on reward events')
  assert.ok(typing.includes("dispatchEvent(new CustomEvent('earn-reward'"), 'TypingGame announces its claim')
  assert.ok(memory.includes("dispatchEvent(new CustomEvent('earn-reward'"), 'MemoryGame announces its claim')
})
