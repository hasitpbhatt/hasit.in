import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')

const leaderboards = read('./src/components/Leaderboards.tsx')
const earnTile = read('./src/components/EarnTile.tsx')
const invite = read('./src/components/InviteComposer.tsx')
const earn = read('./src/pages/Earn.tsx')
const weekly = read('./src/components/WeeklyQuests.tsx')
const badges = read('./src/components/Badges.tsx')
const friends = read('./src/components/FriendsStreaks.tsx')
const seasonal = read('./src/components/SeasonalEvents.tsx')

test('leaderboards cache starts empty instead of pre-populating truthy arrays', () => {
  assert.ok(!leaderboards.includes('const cacheRef = useRef<Record<LeaderboardType, LeaderboardEntry[]>>({'))
  assert.match(leaderboards, /useRef<Partial<Record<LeaderboardType, LeaderboardEntry\[\]>>>\(\{\}\)/)
  assert.match(leaderboards, /cached !== undefined/)
})

test('EarnTile keeps expanded interactions from collapsing the tile', () => {
  assert.match(earnTile, /useEffect\(\(\) => \{[\s\S]*setIsExpanded\(expanded\)/)
  assert.ok(earnTile.includes('onClick={(e) => e.stopPropagation()}'), 'expanded content stops click propagation')
  assert.ok(!earnTile.includes('<div className="flex flex-col h-full" onClick={handleSummaryToggle}'), 'whole expanded card is not a clickable toggle')
})

test('task confirmation calls the completion endpoint and refreshes state', () => {
  assert.match(earn, /api\.post(?:<[^>]+>)?\(`\/tasks\/\$\{task\.slug\}\/complete`\)/, 'Confirm posts the task completion')
  assert.ok(earn.includes('await Promise.all([load(), refresh()])'), 'task completion refreshes balance and earnings')
})

test('InviteComposer routes X, Discord, LinkedIn, and Email to their own targets', () => {
  assert.ok(invite.includes('https://twitter.com/intent/tweet'))
  assert.ok(invite.includes('https://www.linkedin.com/sharing/share-offsite/'))
  assert.ok(invite.includes("platform: 'discord'"))
  assert.match(invite, /template\.platform === 'discord'|template\.isDiscord/)
  assert.ok(invite.includes("URLSearchParams"), 'mailto parameters are URL-encoded')
  assert.ok(invite.includes('role="status"'), 'copy feedback is announced')
})

test('referral codes are claimed after sign-in and attribution is stored server-side', () => {
  const economy = read('./functions/routes/economy.ts')
  const login = read('./src/pages/Login.tsx')
  assert.ok(economy.includes("app.post('/api/referrals/claim'"), 'server route exists')
  assert.ok(economy.includes('qualifyReferrals(c.env.DB, referrer.id)'), 'signup milestone is evaluated on claim')
  assert.ok(login.includes("api.post('/referrals/claim'"), 'Login claims the stashed referral')
  assert.ok(login.includes("localStorage.removeItem('freellm_ref')"), 'stashed referral is cleared after claim')
})

test('Earn surfaces load failures instead of presenting every tile as locked', () => {
  assert.ok(earn.includes('loadError'), 'Earn has an explicit load error state')
  assert.ok(earn.includes('Could not load your earnings'), 'user-facing error copy exists')
  assert.ok(earn.includes('onClick={() => void load()}'), 'error state has a retry')
})

test('referral links use the Hasit AI request origin, not the shared fitness PUBLIC_ORIGIN', () => {
  const economy = read('./functions/routes/economy.ts')
  assert.ok(!economy.includes('c.env.PUBLIC_ORIGIN'), 'economy does not use the shared fitness origin')
  assert.ok((economy.match(/new URL\(c\.req\.url\)\.origin/g) ?? []).length >= 2, 'both /api/earn and /api/referrals use the request origin')
})

test('expanded Earn widgets use panel IDs instead of duplicating tile IDs', () => {
  assert.ok(weekly.includes('id="weekly-quests-panel"'))
  assert.ok(leaderboards.includes('id="leaderboards-panel"'))
  assert.ok(badges.includes('id="badges-panel"'))
  assert.ok(friends.includes('id="friends-streaks-panel"'))
  assert.ok(seasonal.includes('id="seasonal-events-panel"'))
})
