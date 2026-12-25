import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const earn = read('./src/pages/Earn.tsx')
const dashboard = read('./src/pages/Dashboard.tsx')
const seasonal = read('./src/components/SeasonalEvents.tsx')

test('Earn honors Dashboard hash targets once data has loaded', () => {
  assert.ok(earn.includes('useLocation'), 'Earn reads the location hash')
  assert.ok(earn.includes('location.hash'), 'effect depends on the hash')
  assert.match(earn, /getElementById\([^)]*\)\?\.scrollIntoView/, 'hash target scrolls into view')
})

test('Dashboard check-in surfaces failures and uses the server reward preview', () => {
  assert.ok(dashboard.includes('Could not check in'), 'check-in failure copy exists')
  assert.match(dashboard, /catch \(err\)[\s\S]{0,300}setActionError/, 'checkIn catches failures')
  assert.ok(dashboard.includes('earn.checkin.today_reward') || dashboard.includes('earn?.checkin.today_reward'), 'CTA uses today_reward')
  assert.ok(dashboard.includes('weekly_quest'), 'weekly quest ledger reason is labelled')
  assert.ok(dashboard.includes('badge_reward'), 'badge ledger reason is labelled')
  assert.ok(dashboard.includes('role="status"'), 'loading states expose status')
})

test('Seasonal event banner keeps text readable and avoids a nested banner landmark', () => {
  assert.ok(!seasonal.includes('opacity: 0.15'), 'banner no longer fades its own content')
  assert.ok(seasonal.includes('validHexColor(event.banner_color)'), 'banner color is sanitized before CSS use')
  assert.match(seasonal, /color-mix\(in srgb, \$\{bannerColor\}/, 'banner tint is computed without fading text')
  assert.ok(!seasonal.includes('role="banner"'), 'no nested banner landmark inside main')
})
