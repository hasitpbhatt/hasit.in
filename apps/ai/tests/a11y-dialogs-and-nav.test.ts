import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path: string) => readFileSync(path, 'utf8')

const dialogFiles = [
  './src/components/AdminProxies.tsx',
  './src/components/AdminPromos.tsx',
  './src/components/AdminEmailBlocks.tsx',
  './src/components/AdminUpstreamProviders.tsx',
  './src/components/AdminModels.tsx',
  './src/pages/Chat.tsx',
  './src/pages/ApiDocs.tsx',
]

test('every native confirm/alert/prompt is replaced by the accessible ConfirmModal', () => {
  for (const path of dialogFiles) {
    const source = read(path)
    assert.ok(!source.includes('window.confirm('), `${path} does not call window.confirm`)
    assert.ok(!source.includes('if (!confirm('), `${path} does not call native confirm directly`)
    assert.ok(!/(^|[^\w.])alert\(/.test(source), `${path} does not call native alert`)
    assert.ok(!/(^|[^\w.])prompt\(/.test(source), `${path} does not call native prompt`)
    assert.ok(source.includes('ConfirmModal'), `${path} mounts the accessible ConfirmModal`)
  }
})

test('AdminUpstreamProviders labels its model search and handles key reveals through an accessible dialog', () => {
  const source = read('./src/components/AdminUpstreamProviders.tsx')
  assert.ok(source.includes('aria-label="Search models by name"'), 'model search input is labelled')
  assert.ok(source.includes('Reveal bearer keys'), 'reveal justification has a labelled input')
  assert.ok(source.includes('useConfirm'), 'provider/catalog confirms use the shared confirm hook')
})

test('Admin and NotFound have a single top-level h1 heading', () => {
  const admin = read('./src/pages/Admin.tsx')
  const notFound = read('./src/pages/NotFound.tsx')
  assert.ok(admin.includes('<h1'), 'Admin page has an h1')
  assert.ok(admin.includes('Admin console'), 'Admin h1 names the console')
  assert.ok(notFound.includes('<h1'), 'NotFound page has an h1')
  assert.ok(notFound.includes('Page not found'), 'NotFound h1 names the error')
})

test('navigation marks the current link on the anchor, never on an inner span', () => {
  const shell = read('./src/components/AppShell.tsx')
  const bottom = read('./src/components/nav/MobileBottomNav.tsx')
  const menu = read('./src/components/nav/MobileMenu.tsx')
  const ui = read('./src/components/ui.tsx')
  for (const [name, source] of [['AppShell', shell], ['MobileBottomNav', bottom], ['MobileMenu', menu]] as const) {
    assert.ok(!source.includes('<span aria-current'), `${name} does not put aria-current on a span`)
    assert.ok(source.includes('NavLink'), `${name} uses NavLink (which sets aria-current on the anchor)`)
  }
  assert.ok(ui.includes('aria-selected'), 'shared tab controls expose selected state')
})

test('shared tabs and inline admin/key actions keep 44px touch targets', () => {
  const ui = read('./src/components/ui.tsx')
  const promos = read('./src/components/AdminPromos.tsx')
  const apiDocs = read('./src/pages/ApiDocs.tsx')
  assert.ok(ui.includes('min-h-[44px] px-3 py-2 text-sm font-medium'), 'shared tab triggers are 44px tall')
  assert.ok(promos.includes('inline-flex min-h-[44px] items-center text-xs text-muted hover:text-content'), 'promo copy button is 44px')
  assert.ok(apiDocs.includes('ml-auto inline-flex min-h-[44px] items-center text-xs text-accent hover:underline'), 'per-key usage link is 44px')
})

test('Admin tabs use the shared keyboard-enabled Tabs primitives', () => {
  const admin = read('./src/pages/Admin.tsx')
  const ui = read('./src/components/ui.tsx')
  assert.ok(admin.includes('TabsList') && admin.includes('TabsTrigger') && admin.includes('TabsContent'), 'Admin reuses shared tabs')
  assert.ok(!admin.includes('function TabButton'), 'manual tab button is gone')
  assert.ok(ui.includes("e.key === 'Home'") && ui.includes("e.key === 'End'"), 'shared tabs support Home/End')
  assert.ok(ui.includes('tabIndex={isActive ? 0 : -1}'), 'shared tabs use roving tabindex')
})

test('shared ConfirmModal gives every instance its own label id and can host a labelled input', () => {
  const ui = read('./src/components/ui.tsx')
  assert.ok(ui.includes("aria-labelledby={titleId}"), 'dialog title id is unique per instance')
  assert.ok(ui.includes('children?: ReactNode'), 'ConfirmModal can host prompt content')
  assert.ok(ui.includes('confirmDisabled'), 'ConfirmModal can disable its action while input is invalid')
})
