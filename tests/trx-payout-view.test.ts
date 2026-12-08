import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const template = readFileSync(path.resolve(import.meta.dirname, '../src/apps/trx/routes/templates.ts'), 'utf8')
const css = readFileSync(path.resolve(import.meta.dirname, '../public/styles-trx.css'), 'utf8')
const script = readFileSync(path.resolve(import.meta.dirname, '../public/payout-explorer.js'), 'utf8')
const game = readFileSync(path.resolve(import.meta.dirname, '../public/memory-game.js'), 'utf8')
const interactions = readFileSync(path.resolve(import.meta.dirname, '../public/interactions.js'), 'utf8')

test('claim and referral flows expose labels, visible action, progress, and copy feedback', () => {
  assert.match(template, /<label for="trxAddress">TRON address<\/label>/)
  assert.match(template, /<button type="submit" class="btn btn-primary btn-block" id="claimbtn" disabled/)
  assert.doesNotMatch(template, /id="claimbtn"[^>]*d-none/)
  assert.match(template, /id="game-progress" role="status" aria-live="polite"/)
  assert.match(template, /id="game_status" class="game-status" role="status" aria-live="polite"/)
  assert.match(template, /<label for="referral-link">Your referral link<\/label>/)
  assert.match(template, /aria-label="Copy referral link"/)
  assert.match(template, /id="referral-copy-status" class="sr-only" role="status" aria-live="polite"/)
  assert.match(game, /setAttribute\('aria-label', 'Card '/)
  assert.match(game, /of ' \+ EMOJI_PAIRS\.length \+ ' pairs matched/)
  assert.doesNotMatch(game, /submitBtn\.style\.display = 'none'/)
  assert.match(interactions, /Referral link copied to clipboard/)
  assert.match(interactions, /aria-invalid/)
})

test('payout view offers a selectable real-record wheel and complete accessible list', () => {
  assert.match(template, /const visible = payouts\.slice\(0, 8\)/)
  assert.match(template, /data-payout-index="\$\{index\}"/)
  assert.match(template, /<ol class="payout-list" aria-label="Recent payout records">\$\{entries\}<\/ol>/)
  assert.match(template, /aria-live="polite"/)
  assert.match(template, /payout\.reward\.toLocaleString\('en-US'\)/)
  assert.match(template, /\/payout-explorer\.js/)
  assert.match(template, /const showWheel = visible\.length >= 2/)
  assert.match(template, /<time\$\{isoTime \? ` datetime=/)
  assert.match(script, /event\.key === 'ArrowRight'/)
  assert.match(script, /aria-pressed/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/)
  assert.match(css, /@media \(max-width: 700px\)/)
})

test('payout data is escaped and empty history stays informative without a wheel', () => {
  assert.match(template, /escapeHtml\(address\)/)
  assert.match(template, /escapeHtml\(dateLabel\)/)
  assert.match(template, /Number\.isFinite\(payout\.reward\) \? payout\.reward\.toLocaleString\('en-US'\) : '0'/)
  assert.match(template, /No recent payouts yet/)
  assert.match(template, /if \(!payouts\.length\)/)
})

test('claim result reveal is server-selected, skippable, and reports payout separately', () => {
  assert.match(template, /payment successful/)
  assert.match(template, /Selected from the \$\{escapeHtml\(tier\)\} tier/)
  assert.match(template, /The reward was selected by the server before this reveal/)
  assert.match(template, /id="claim-scan-skip"/)
  assert.match(template, /prefers-reduced-motion/)
  assert.match(template, /data\.flash\.claimResult/)
  assert.match(template, /ad-claim-result/)
  assert.match(template, /<details class="payout-odds">/)
  assert.match(template, /chance of selecting each configured tier/)
})
