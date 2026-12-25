import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const ui = read('./src/components/ui.tsx')
const chat = read('./src/pages/Chat.tsx')
const validate = read('./src/pages/Validate.tsx')
const badges = read('./src/components/Badges.tsx')
const weekly = read('./src/components/WeeklyQuests.tsx')
const apiDocs = read('./src/pages/ApiDocs.tsx')
const app = read('./src/App.tsx')
const html = read('./index.html')
const shell = read('./src/components/AppShell.tsx')

test('shared Tabs wires ids, controls, panels, and arrow-key navigation', () => {
  assert.ok(ui.includes('useId'), 'uses a stable generated id')
  assert.ok(ui.includes('aria-controls='), 'trigger controls its panel')
  assert.ok(ui.includes('aria-labelledby='), 'panel is labelled by its trigger')
  assert.ok(ui.includes('ArrowRight') && ui.includes('ArrowLeft'), 'arrow keys move between tabs')
  assert.ok(ui.includes('tabIndex={isActive ? 0 : -1}'), 'only the active tab is in the tab order')
  assert.ok(apiDocs.includes('<TabsContent value={surface}'), 'ApiDocs uses a matching tab panel')
})

test('remaining high-friction controls meet the 44px target', () => {
  assert.ok(chat.includes('flex min-h-[44px] cursor-pointer select-none items-center text-muted">Arguments</summary>'))
  assert.ok(chat.includes('flex min-h-[44px] cursor-pointer select-none items-center text-muted">Result</summary>'))
  assert.ok(validate.includes('min-h-[44px] cursor-pointer list-none items-center gap-2 text-xs text-muted select-none'))
  assert.ok(validate.includes('<span>Raw validation result (JSON)</span>'))
  assert.ok(badges.includes('min-h-[44px]'), 'badge check action is 44px')
  assert.ok(weekly.includes('min-h-[44px]'), 'weekly claim action is 44px')
  assert.ok(apiDocs.includes('min-h-[44px]'), 'API docs copy control is 44px')
})

test('lazy loading is visible and announces status', () => {
  assert.ok(app.includes('Loading…'), 'Suspense has visible text')
  assert.ok(/role=['"]status['"]/.test(app), 'Suspense loading is announced')
})

test('the app opts into safe-area insets and protects the header top inset', () => {
  assert.ok(html.includes('viewport-fit=cover'), 'viewport meta supports safe-area env values')
  assert.ok(shell.includes('pt-[env(safe-area-inset-top)]'), 'sticky header clears the top safe area')
})
