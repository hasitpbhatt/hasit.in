import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path: string) => readFileSync(path, 'utf8')

test('Landing no longer claims there is no arcade', () => {
  const landing = read('./src/pages/Landing.tsx')
  assert.ok(!landing.includes('No arcade, no gimmicks'), 'stale anti-arcade copy is gone')
  assert.ok(landing.includes('Play the arcade'), 'Landing still describes the arcade accurately')
})

test('API docs model list shows capabilities, context, and flat-rate fallback', () => {
  const docs = read('./src/pages/ApiDocs.tsx')
  assert.ok(docs.includes('m.capabilities'), 'model capabilities are rendered')
  assert.ok(docs.includes('m.context_window'), 'context window is rendered')
  assert.ok(docs.includes('m.flat_rate_credits'), 'flat-rate fallback is rendered')
})

test('Models copy-slug action reports success and failure', () => {
  const models = read('./src/pages/Models.tsx')
  assert.ok(models.includes('copySlug'), 'has a copy handler')
  assert.ok(models.includes('Copied!') || models.includes('Copied '), 'shows copied feedback')
  assert.ok(models.includes('Copy failed'), 'shows failure feedback')
  assert.ok(models.includes('role="status"'), 'copy feedback is announced')
})

test('SeasonalEvents avoids dynamic Tailwind border classes and offers an error retry', () => {
  const seasonal = read('./src/components/SeasonalEvents.tsx')
  assert.ok(!seasonal.includes('border-${event.banner_color'), 'no dynamic Tailwind border class')
  assert.ok(seasonal.includes('validHexColor'), 'banner colors are sanitized before CSS use')
  assert.ok(seasonal.includes('Could not load events.'), 'load errors still surface')
  const retryOccurrences = (seasonal.match(/>Retry<\/Button>|>Retry<\/button>/g) ?? []).length
  assert.ok(retryOccurrences >= 2, 'both the empty list and populated list offer Retry')
})

test('Usage explains header global balance vs total spendable and uses calendar burn copy', () => {
  const usage = read('./src/pages/Usage.tsx')
  const shell = read('./src/components/AppShell.tsx')
  assert.ok(usage.includes('Global') && usage.includes('Scoped'), 'Usage distinguishes global and scoped balance')
  assert.ok(usage.includes('header'), 'Usage explains that the header balance is global only')
  assert.ok(usage.includes('calendar days'), 'burn copy says calendar days')
  assert.ok(shell.includes('Global credit balance'), 'header balance is labelled global')
})

test('earn tile copy matches the real total badge rewards and first-play floor', () => {
  const earn = read('./src/pages/Earn.tsx')
  assert.ok(!earn.includes('Up to 300k cr'), 'badge tile does not understate the 1.5M total')
  assert.ok(earn.includes('Up to 1.5M cr'), 'badge tile shows the real total')
  assert.ok(!earn.includes('First game bonus'), 'first-play copy does not invent a separate bonus')
  assert.ok(earn.includes('from +2,500 cr'), 'first-play copy states the real minimum')
})

test('NotFound has a title and does not duplicate signed-in Dashboard/Chat actions', () => {
  const notFound = read('./src/pages/NotFound.tsx')
  assert.ok(notFound.includes('<Helmet>'), 'sets a document title')
  assert.ok(notFound.includes('Page not found — Hasit AI'), 'title names the error')
  assert.ok(notFound.includes('<h1'), 'has an h1')
  assert.ok(notFound.includes('useAuth'), 'adapts actions to the session')
  const dashboardActions = notFound.match(/>Go to Dashboard<|>Open Chat</g) ?? []
  assert.equal(dashboardActions.length, 2, 'signed-in actions are a single Dashboard + Chat pair')
  assert.ok(notFound.includes('loginHref'), 'signed-out visitors get a sign-in action')
})
