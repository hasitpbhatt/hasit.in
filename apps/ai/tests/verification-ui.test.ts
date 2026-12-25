import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const read = (path: string) => readFileSync(path, 'utf8')

test('the dead email verification page, route, and Resend helper are removed', () => {
  assert.equal(existsSync('./src/pages/VerifyEmail.tsx'), false, 'VerifyEmail page is gone')
  assert.equal(existsSync('./functions/lib/email.ts'), false, 'dead Resend verification helper is gone')

  const app = read('./src/App.tsx')
  assert.ok(!app.includes('VerifyEmail'), 'App no longer lazy-loads VerifyEmail')
  assert.ok(!app.includes('/verify-email'), 'App no longer registers /verify-email')

  const robots = read('./public/robots.txt')
  assert.ok(!robots.includes('/verify-email'), 'robots no longer reserves the removed route')

  for (const path of [
    './src/pages/Earn.tsx',
    './src/pages/Dashboard.tsx',
    './src/pages/ApiDocs.tsx',
    './functions/routes/economy.ts',
    './functions/routes/games.ts',
    './functions/routes/apikeys.ts',
  ]) {
    const source = read(path)
    assert.ok(!source.includes('/auth/verify-email'), `${path} does not call the removed verify endpoint`)
    assert.ok(!source.includes('/auth/resend-verification'), `${path} does not call the removed resend endpoint`)
    assert.ok(
      !/verification link|Check your inbox|get a verification link/i.test(source),
      `${path} has no dead verification-link copy`,
    )
  }
})

test('Earn verification gate refreshes the Google-verified session instead of asking for an email link', () => {
  const earn = read('./src/pages/Earn.tsx')
  assert.ok(earn.includes('Refresh status'), 'offers a refresh action')
  assert.ok(earn.includes("run('verify-refresh'"), 'refresh action goes through the shared feedback runner')
  assert.ok(earn.includes('Google'), 'explains that verification comes from Google sign-in')
  assert.ok(earn.includes('loginHref'), 'offers a sign-in retry preserving the current page')
})

test('Dashboard and API docs point to Google sign-in for verification, not a verification link', () => {
  const dashboard = read('./src/pages/Dashboard.tsx')
  const docs = read('./src/pages/ApiDocs.tsx')
  assert.ok(!dashboard.includes('get a verification link'), 'dashboard has no dead link promise')
  assert.ok(dashboard.includes('Google'), 'dashboard explains Google-verified email')
  assert.ok(dashboard.includes('loginHref'), 'dashboard offers a sign-in retry')
  assert.ok(!docs.includes('verify it on the Earn page'), 'API docs have no dead link promise')
  assert.ok(docs.includes('Google'), 'API docs explain Google-verified email')
})

test('server verification errors describe a verified Google account instead of an inbox link', () => {
  const economy = read('./functions/routes/economy.ts')
  const games = read('./functions/routes/games.ts')
  const apikeys = read('./functions/routes/apikeys.ts')
  for (const source of [economy, games, apikeys]) {
    assert.ok(source.includes('verified Google account'), 'error explains Google verification')
  }
})
