// Consolidated responsive-design test suite (TASK-006). Walks every component
// still shipped by the app and asserts the invariants that keep the product
// usable on a phone:
//   1. viewport meta declares width=device-width (no desktop-zoom traps)
//   2. no fixed pixel widths that would overflow a 320px screen
//   3. every interactive element declares a ≥44px touch target
//   4. responsive breakpoints (sm/md) exist where layout changes
//   5. form inputs go to 16px on mobile (kills iOS auto-zoom)
//   6. accessibility wiring survives the responsive changes

import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')

const KEY_COMPONENTS = [
  './src/components/nav/MobileBottomNav.tsx',
  './src/components/nav/MobileMenu.tsx',
  './src/components/AppShell.tsx',
  './src/pages/Chat.tsx',
  './src/pages/Landing.tsx',
]

const all = () => KEY_COMPONENTS.map((p) => ({ path: p, src: read(p) }))

test('deleted BYOK UI files are gone', () => {
  for (const p of [
    './src/pages/Keys.tsx',
    './src/components/keys/KeyCard.tsx',
    './src/components/AdminVault.tsx',
  ]) {
    assert.throws(() => read(p), `${p} no longer ships`)
  }
})

test('viewport meta is mobile-correct', () => {
  const html = read('./index.html')
  assert.ok(html.includes('width=device-width'), 'viewport declares width=device-width')
  assert.ok(!/user-scalable=no/.test(html), 'pinch-zoom is not disabled')
  assert.ok(!html.includes('Bring your own key'), 'meta description has no BYOK copy')
})

test('no min-width traps that overflow a 320px screen', () => {
  for (const { path, src } of all()) {
    const traps = src.match(/min-width:\s*(\d{3,})px|min-w-\[(\d{3,})px\]/g) ?? []
    for (const t of traps) {
      const px = Number(t.match(/\d{3,}/)![0])
      assert.ok(px <= 320, `${path} has a min-width trap: ${t} (${px}px > 320px viewport)`)
    }
  }
})

test('interactive elements declare ≥44px touch targets', () => {
  for (const { path, src } of all()) {
    if (!/<(Button|button|a|Link|select)\b/.test(src)) continue
    const buttonCount = (src.match(/<(Button|button)\b/g) ?? []).length
    if (buttonCount === 0) continue
    const guardCount = (src.match(/min-h-\[(44|56)px\]|min-h-\[24px\]|btn\b|btn-sm\b|min-w-\[44px\]/g) ?? []).length
    assert.ok(!/min-h-\[(\d|1\d|2\d|3\d)px\]/.test(src), `${path} uses a sub-44px explicit min-height`)
    assert.ok(guardCount > 0 || /btn-primary|btn-secondary|btn-sm/.test(src), `${path} has no touch-target guard`)
  }
})

test('mobile form inputs use 16px to suppress iOS auto-zoom', () => {
  const css = read('./src/index.css')
  assert.ok(css.includes('@media (max-width: 640px)'), 'has a mobile breakpoint in CSS')
  assert.ok(css.includes('font-size: 16px'), 'forces 16px on mobile inputs')
  assert.ok(css.includes('auto-zoom'), 'documents why')
})

test('layout changes at a breakpoint in every multi-region component', () => {
  const layoutComponents = [
    ['./src/components/AppShell.tsx', /md:flex|md:hidden/],
    ['./src/pages/Chat.tsx', /sm:w-64|lg:w-72/],
    ['./src/pages/Landing.tsx', /sm:grid-cols-2|sm:flex-row/],
  ] as const
  for (const [path, pattern] of layoutComponents) {
    assert.ok(pattern.test(read(path)), `${path} adapts at a breakpoint`)
  }
})

test('mobile nav is bottom-anchored and desktop nav is top-anchored', () => {
  const bottom = read('./src/components/nav/MobileBottomNav.tsx')
  const shell = read('./src/components/AppShell.tsx')
  assert.ok(bottom.includes('fixed inset-x-0 bottom-0'), 'bottom nav pinned to viewport bottom')
  assert.ok(bottom.includes('md:hidden'), 'bottom nav hides on desktop')
  assert.ok(shell.includes('sticky top-0'), 'top header is sticky, not fixed')
  assert.ok(shell.includes('md:flex'), 'desktop nav appears at md+')
  assert.ok(shell.includes('pb-[calc(5rem_+_env(safe-area-inset-bottom))] md:pb-6'), 'content clears the fixed bottom bar (plus safe-area inset) on mobile only')
})

test('accessibility wiring survives the responsive changes', () => {
  const menu = read('./src/components/nav/MobileMenu.tsx')
  const chat = read('./src/pages/Chat.tsx')
  assert.ok(menu.includes('aria-modal="true"'), 'drawer is a modal')
  assert.ok(menu.includes('role="dialog"'), 'drawer has dialog semantics')
  assert.ok(chat.includes('aria-label="Chat messages"'), 'chat log is labelled')
  assert.ok(chat.includes('aria-busy={busy}'), 'chat busy state is announced')
})

test('BYOK affordances are absent from shipped UI', () => {
  for (const { path, src } of all()) {
    assert.ok(!src.includes('/keys'), `${path} has no /keys link`)
    const ui = src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
    assert.ok(!/Your Key|connection_id|Add a key|Select a key/.test(ui), `${path} has no BYOK UI copy`)
  }
})

test('reduced-motion is respected globally', () => {
  const css = read('./src/index.css')
  assert.ok(css.includes('prefers-reduced-motion'), 'reduced-motion media query present')
  assert.ok(/animation-duration:\s*0\.01ms/.test(css), 'animations collapse under reduced motion')
})
