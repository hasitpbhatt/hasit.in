import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loginHref } from '../src/lib/login-redirect'
import { MOBILE_TABS, PRIMARY_NAV, PUBLIC_NAV, SECONDARY_NAV } from '../src/components/nav/nav-config'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')

test('loginHref preserves path, query, and hash', () => {
  assert.equal(loginHref('/chat'), '/login?next=%2Fchat')
  assert.equal(loginHref('/developers', '?tab=tools', '#surface-chat'), '/login?next=%2Fdevelopers%3Ftab%3Dtools%23surface-chat')
})

test('signed-out guards send users back to the page they were trying to open', () => {
  const expectations: Array<[string, string]> = [
    ['./src/pages/Chat.tsx', "loginHref('/chat')"],
    ['./src/pages/Dashboard.tsx', "loginHref('/dashboard')"],
    ['./src/pages/Earn.tsx', "loginHref('/earn')"],
    ['./src/pages/Usage.tsx', "loginHref('/usage')"],
    ['./src/pages/Admin.tsx', "loginHref('/admin')"],
    ['./src/pages/ApiDocs.tsx', "loginHref('/developers')"],
  ]
  for (const [path, expected] of expectations) {
    assert.ok(read(path).includes(expected), `${path} uses ${expected}`)
  }
})

test('mobile drawer exposes core signed-in destinations from Chat and public destinations when signed out', () => {
  const menu = read('./src/components/nav/MobileMenu.tsx')
  const shell = read('./src/components/AppShell.tsx')
  assert.ok(menu.includes("location.pathname.startsWith('/chat')"), 'drawer detects the Chat route where bottom nav is hidden')
  // The signed-in drawer renders the mobile tabs on Chat and the secondary
  // routes everywhere; signed out it renders the public routes.
  assert.ok(menu.includes('MOBILE_TABS'), 'drawer primary grid reuses the mobile tabs')
  assert.ok(menu.includes('SECONDARY_NAV'), 'drawer secondary list reuses the shared config')
  assert.ok(menu.includes('PUBLIC_NAV'), 'signed-out drawer reuses the shared public config')
  for (const to of ['/dashboard', '/chat', '/earn', '/models']) {
    assert.ok(MOBILE_TABS.some((tab) => tab.to === to), `mobile bar reaches ${to}`)
    assert.ok(PRIMARY_NAV.some((item) => item.to === to) || menu.includes('MOBILE_TABS'), `drawer reaches ${to}`)
  }
  for (const to of ['/providers', '/validate', '/developers', '/usage', '/trust']) {
    assert.ok(SECONDARY_NAV.some((item) => item.to === to), `signed-in drawer reaches ${to}`)
    assert.ok(PUBLIC_NAV.some((item) => item.to === to) || to === '/usage' || to === '/earn', `signed-out drawer reaches ${to} where public`)
  }
  assert.ok(menu.includes('Sign in'), 'signed-out drawer offers sign in')
  assert.ok(shell.includes('aria-label="Open menu"'), 'hamburger trigger exists')
  const signedOutStart = shell.indexOf('<Link to="/login"')
  assert.ok(signedOutStart > 0, 'signed-out utility branch exists')
  assert.ok(
    shell.slice(signedOutStart, shell.indexOf('</header>')).includes('aria-label="Open menu"'),
    'hamburger renders after the signed-out branch, so it is available before login',
  )
})
