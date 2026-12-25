import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HERO, PRODUCT_PILLARS, developerSnippet } from '../src/lib/landing'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const landing = read('./src/pages/Landing.tsx')

test('the hero makes exactly one proposition', () => {
  assert.ok(HERO.headline.length > 10 && HERO.headline.length < 90, 'headline is one short line')
  assert.ok(HERO.subhead.length > 40, 'subhead explains the product')
  assert.ok(!/\band\b.*\band\b/.test(HERO.headline), 'headline is not a run-on of propositions')
  assert.equal(HERO.primaryCta.href, '/chat', 'one primary action is starting a chat')
})

test('the hero names what the product is, concretely', () => {
  const text = (HERO.headline + ' ' + HERO.subhead).toLowerCase()
  assert.ok(/model/.test(text), 'names models')
  assert.ok(/cost|price|credit/.test(text), 'names cost transparency')
})

test('there are at most four pillars, each with a route', () => {
  assert.ok(PRODUCT_PILLARS.length <= 4, `expected <= 4 pillars, got ${PRODUCT_PILLARS.length}`)
  for (const pillar of PRODUCT_PILLARS) {
    assert.ok(pillar.title.trim().length > 0)
    assert.ok(pillar.to.startsWith('/'), `${pillar.title} routes in-app`)
  }
})

test('developer entry point is visible and carries a copyable snippet', () => {
  const targets = PRODUCT_PILLARS.map((p) => p.to)
  assert.ok(targets.includes('/developers'), 'API is surfaced on the landing page')
  assert.ok(developerSnippet().includes('/v1/chat/completions'), 'snippet shows the real endpoint')
  assert.ok(developerSnippet().includes('Bearer'), 'snippet shows the auth scheme')
})

test('landing surfaces the starter grant and the trust page', () => {
  assert.ok(landing.includes('to="/trust"'), 'trust is linked from the landing page')
  assert.ok(landing.includes('STARTER_CREDITS'), 'starter grant is stated from the constant, not typed')
})

test('the rewards story is demoted below the product story', () => {
  const productIndex = landing.indexOf('PRODUCT_PILLARS')
  const rewardsIndex = landing.indexOf('How you earn')
  assert.ok(productIndex > -1, 'product pillars render')
  assert.ok(rewardsIndex > -1, 'rewards section still exists')
  assert.ok(productIndex < rewardsIndex, 'product story comes before the rewards story')
})

test('landing keeps the ads but not ahead of the product', () => {
  const firstAd = landing.indexOf('<AdSlot')
  const pillars = landing.indexOf('PRODUCT_PILLARS')
  assert.ok(firstAd === -1 || pillars > -1 && firstAd > pillars, 'no ad before the product section')
})
