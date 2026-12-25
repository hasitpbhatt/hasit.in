import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TRUST_TOPICS, trustSummary } from '../src/lib/trust'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const app = read('./src/App.tsx')
const page = read('./src/pages/Trust.tsx')
const landing = read('./src/pages/Landing.tsx')
const sitemap = read('./public/sitemap.xml')
const sitemapGen = read('./generate-sitemap.mjs')

test('the /trust route exists and is lazily loaded', () => {
  assert.ok(app.includes("path='/trust'"), 'route registered')
  assert.ok(app.includes("import('./pages/Trust')"), 'lazily imported')
})

test('trust page answers the questions a hesitant professional actually asks', () => {
  const required = [
    'stored',
    'training',
    'provider',
    'encrypt',
    'delet',
    'retention',
  ]
  const text = (page + TRUST_TOPICS.map((t) => t.title + ' ' + t.body).join(' ')).toLowerCase()
  for (const topic of required) {
    assert.ok(text.includes(topic), `trust copy addresses "${topic}"`)
  }
})

test('trust page makes no absolute privacy claim', () => {
  const lowered = page.toLowerCase()
  for (const overclaim of ['100% private', '100% secure', 'never stored anywhere', 'fully anonymous']) {
    assert.ok(!lowered.includes(overclaim), `no overclaim: ${overclaim}`)
  }
})

test('every trust topic has a real answer, not a placeholder', () => {
  assert.ok(TRUST_TOPICS.length >= 6, `expected at least 6 topics, got ${TRUST_TOPICS.length}`)
  for (const topic of TRUST_TOPICS) {
    assert.ok(topic.title.trim().length > 0)
    assert.ok(topic.body.trim().length > 40, `topic "${topic.title}" has a substantive answer`)
    assert.ok(!/lorem|tbd|todo/i.test(topic.body), 'no placeholder copy')
  }
})

test('trustSummary points at the page and is used on the landing page', () => {
  assert.match(trustSummary(), /data/i)
  assert.ok(landing.includes('to="/trust"'), 'landing links to the trust page')
})

test('trust page is reachable from primary navigation config', () => {
  const nav = read('./src/components/nav/nav-config.ts')
  assert.ok(nav.includes("to: '/trust'"), 'nav exposes trust')
})


test('trust copy matches the storage and credential model the code implements', () => {
  const text = [page, trustSummary(), ...TRUST_TOPICS.map((t) => `${t.title} ${t.body}`)].join('\n')
  // Grounded facts: only pool upstream keys are AES-256-GCM; personal tokens
  // are hashed; browser sessions are opaque tokens; responses idempotency
  // keeps response JSON for at most 24 hours.
  assert.match(text, /AES-256-GCM/, 'names the encryption used for upstream provider keys')
  assert.match(text, /SHA-256 hash/i, 'personal API tokens are described as hash-only')
  assert.match(text, /opaque/i, 'session cookie is described as an opaque token')
  assert.match(text, /Idempotency-Key/, 'discloses the /v1/responses idempotency cache')
  assert.match(text, /24 hours/, 'discloses the cache lifetime')
  assert.match(text, /response JSON/i, 'discloses what the cache keeps')

  const forbidden = [
    'personal API tokens are encrypted at rest',
    'browser sessions use a signed token',
    'we store the encrypted value and a short prefix',
    'published terms',
    'we store no message content',
    'no message storage',
    'your requests are not stored either',
  ]
  for (const claim of forbidden) {
    assert.ok(!text.toLowerCase().includes(claim), `trust copy must not claim: "${claim}"`)
  }
})


test('trust copy does not claim things the gateway does not do', () => {
  const text = [page, trustSummary(), ...TRUST_TOPICS.map((t) => `${t.title} ${t.body}`)].join('\n').toLowerCase()
  // No per-model training claim beyond what the code can promise; no
  // "encrypted at rest" claim for the token hash; refresh/session wording
  // matches the signed JWT + opaque session store.
  for (const wrong of [
    'published terms',
    'personal api tokens are encrypted',
    'signed token',
    'the encrypted value and a short prefix',
    'no message content',
    'no message storage',
    'not stored either',
  ]) {
    assert.ok(!text.includes(wrong), `trust page must not claim: "${wrong}"`)
  }
  assert.match(text, /hash/, 'says personal tokens are stored as a hash')
  assert.match(text, /opaque/, 'says the session cookie is an opaque token')
  assert.match(text, /jwt/, 'names the JWT for browser requests')
  assert.match(text, /idempotency-key/, 'discloses the responses cache')
  assert.match(text, /24 hours/, 'names the cache lifetime')
})


test('the public trust page is discoverable in the generated sitemap', () => {
  assert.match(sitemap, /https:\/\/ai\.hasit\.in\/trust/, 'trust included in sitemap')
  assert.match(sitemapGen, /\/trust/, 'generator includes trust')
})
