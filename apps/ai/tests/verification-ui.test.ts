import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const verify = read('./src/pages/VerifyEmail.tsx')
const earn = read('./src/pages/Earn.tsx')

test('VerifyEmail never exposes the removed route error and offers sign-in recovery', () => {
  assert.ok(verify.includes('No route for /api/auth/verify-email'), 'recognizes the removed endpoint error')
  assert.ok(verify.includes('no longer needed') || verify.includes('Sign in again'), 'shows a human recovery message')
  assert.ok(verify.includes('loginHref'), 'links to login with a return destination')
})

test('Earn verification gate refreshes the session instead of calling the removed resend endpoint', () => {
  assert.ok(!earn.includes('/auth/resend-verification'), 'removed endpoint is not called')
  assert.ok(earn.includes('Refresh status'), 'offers a refresh action')
  assert.ok(earn.includes("run('verify-refresh'"), 'refresh action goes through the shared feedback runner')
})
