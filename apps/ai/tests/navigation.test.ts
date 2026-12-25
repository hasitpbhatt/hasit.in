import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PRIMARY_NAV, SECONDARY_NAV, MOBILE_TABS, ALL_DESTINATIONS, DESKTOP_NAV } from '../src/components/nav/nav-config'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const shell = read('./src/components/AppShell.tsx')
const mobile = read('./src/components/nav/MobileBottomNav.tsx')

test('primary navigation stays small enough to scan', () => {
  assert.ok(PRIMARY_NAV.length <= 4, `primary has ${PRIMARY_NAV.length} items, expected <= 4`)
  assert.ok(PRIMARY_NAV.length >= 2, 'primary still offers the core journeys')
})

test('chat and models are the primary journeys', () => {
  const targets = PRIMARY_NAV.map((i) => i.to)
  assert.ok(targets.includes('/chat'), 'chat is primary')
  assert.ok(targets.includes('/models'), 'models is primary')
})

test('secondary holds the economy and developer surfaces', () => {
  const targets = SECONDARY_NAV.map((i) => i.to)
  assert.ok(targets.includes('/developers'), 'API lives in secondary, not competing with chat')
  assert.ok(targets.includes('/earn'), 'earn is demoted out of primary')
})

test('every destination is reachable from exactly one group on desktop', () => {
  const seen = new Set<string>()
  for (const item of [...PRIMARY_NAV, ...SECONDARY_NAV]) {
    assert.ok(!seen.has(item.to), `${item.to} appears twice`)
    seen.add(item.to)
  }
  assert.ok(seen.has('/trust'), 'trust is reachable from navigation')
})

test('mobile tabs fit a thumb-reachable bar', () => {
  assert.ok(MOBILE_TABS.length <= 4, `mobile bar has ${MOBILE_TABS.length}, expected <= 4`)
  const targets = MOBILE_TABS.map((i) => i.to)
  assert.ok(targets.includes('/chat'), 'chat is in the mobile bar')
  assert.ok(targets.includes('/models'), 'models is in the mobile bar')
})

test('every mobile tab also has a desktop entry point in the shared nav', () => {
  const desktop = new Set(DESKTOP_NAV.map((i) => i.to))
  for (const tab of MOBILE_TABS) {
    assert.ok(desktop.has(tab.to), `${tab.to} has no desktop destination`)
  }
})

test('dashboard stays reachable from desktop navigation', () => {
  const desktop = new Set(DESKTOP_NAV.map((i) => i.to))
  assert.ok(desktop.has('/dashboard'), 'desktop header links Home/Dashboard')
})

test('the mobile bar keeps a Home tab so the dashboard never loses its anchor', () => {
  const targets = MOBILE_TABS.map((i) => i.to)
  assert.equal(targets[0], '/dashboard', 'home is the first tab')
})

test('nav items all carry a non-empty label and route', () => {
  for (const item of ALL_DESTINATIONS) {
    assert.ok(item.label.trim().length > 0, 'label present')
    assert.ok(item.to.startsWith('/'), `${item.to} is an app route`)
  }
})

test('AppShell renders from the shared config, not a local list', () => {
  assert.ok(shell.includes('PRIMARY_NAV'), 'primary comes from config')
  assert.ok(shell.includes('SECONDARY_NAV'), 'secondary comes from config')
  assert.ok(!shell.includes("{ to: '/earn', label: 'Earn' },"), 'local nav array removed')
})

test('MobileBottomNav renders from the shared config', () => {
  assert.ok(mobile.includes('MOBILE_TABS'), 'mobile bar comes from config')
  assert.ok(!mobile.includes("const tabs = ["), 'local tab array removed')
})
