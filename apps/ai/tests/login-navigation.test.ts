import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loginHref } from '../src/lib/login-redirect'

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
  for (const to of ['/dashboard', '/chat', '/earn', '/models']) {
    assert.ok(menu.includes(`to: '${to}'`) || menu.includes(`to="${to}"`), `drawer includes ${to}`)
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
