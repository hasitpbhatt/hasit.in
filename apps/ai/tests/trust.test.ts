import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TRUST_TOPICS, trustSummary } from '../src/lib/trust'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const app = read('./src/App.tsx')
const page = read('./src/pages/Trust.tsx')
const landing = read('./src/pages/Landing.tsx')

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
