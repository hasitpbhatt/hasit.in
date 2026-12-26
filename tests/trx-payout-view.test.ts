import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { renderClaimPage, type ClaimPageData } from '../src/apps/trx/routes/templates.ts'
import { streakLadder } from '../src/lib/streak.ts'

const template = readFileSync(path.resolve(import.meta.dirname, '../src/apps/trx/routes/templates.ts'), 'utf8')
const css = readFileSync(path.resolve(import.meta.dirname, '../public/styles-trx.css'), 'utf8')
const script = readFileSync(path.resolve(import.meta.dirname, '../public/payout-explorer.js'), 'utf8')
const game = readFileSync(path.resolve(import.meta.dirname, '../public/memory-game.js'), 'utf8')
const interactions = readFileSync(path.resolve(import.meta.dirname, '../public/interactions.js'), 'utf8')

test('claim and referral flows expose labels, visible action, progress, and copy feedback', () => {
  assert.match(template, /<label for="faucetpayEmail">FaucetPay email<\/label>/)
  assert.match(template, /id="faucetpayEmail" name="address"/)
  assert.match(template, /inputMode="email"|inputmode="email"/)
  assert.match(template, /Create private referral link/)
  assert.doesNotMatch(template, /Enter your TRON address/)
  assert.match(template, /<button type="submit" class="btn btn-primary btn-block" id="claimbtn" disabled/)
  assert.doesNotMatch(template, /id="claimbtn"[^>]*d-none/)
  assert.match(template, /id="game-progress" role="status" aria-live="polite"/)
  assert.match(template, /id="game_status" class="game-status" role="status" aria-live="polite"/)
  assert.match(template, /<label for="referral-link">Your referral link<\/label>/)
  assert.match(template, /aria-label="Copy referral link"/)
  assert.match(template, /id="referral-copy-status" class="referral-copy-status" role="status" aria-live="polite"/)
  assert.match(game, /enter your FaucetPay email/)
  assert.doesNotMatch(game, /enter your TRON address/)
  assert.match(game, /setAttribute\('aria-label', 'Card '/)
  assert.match(game, /of ' \+ EMOJI_PAIRS\.length \+ ' pairs matched/)
  assert.doesNotMatch(game, /submitBtn\.style\.display = 'none'/)
  assert.match(interactions, /Referral link copied to clipboard/)
  assert.match(interactions, /aria-invalid/)
})

test('payout view offers a selectable real-record wheel and complete accessible list', () => {
  assert.match(template, /const visible = payouts\.slice\(0, 10\)/)
  assert.match(template, /const entries = visible\.map/)
  assert.match(template, /data-payout-index="\$\{index\}"/)
  assert.match(template, /<ol class="payout-list" aria-label="Recent payout records">\$\{entries\}<\/ol>/)
  assert.match(template, /aria-live="polite"/)
  assert.match(template, /formatTRX\(payout\.reward\)/)
  assert.match(template, /\/payout-explorer\.js/)
  assert.match(template, /const showWheel = visible\.length >= 2/)
  assert.match(template, /<time\$\{isoTime \? ` datetime=/)
  assert.match(script, /event\.key === 'ArrowRight'/)
  assert.match(script, /aria-pressed/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/)
  assert.match(css, /@media \(max-width: 700px\)/)
})

test('public payout rows mask email recipients before rendering', () => {
  const html = renderClaimPage(pageData({
    recentPayouts: [{ address: 'person@example.com', time: 1_700_000_000, reward: 12_000 }],
  }))
  assert.equal(html.includes('person@example.com'), false)
  assert.match(html, /p…@example\.com/)
})

test('payout data is escaped and empty history stays informative without a wheel', () => {
  assert.match(template, /escapeHtml\(address\)/)
  assert.match(template, /escapeHtml\(dateLabel\)/)
  assert.match(template, /formatTRX\(Number\.isFinite\(payout\.reward\) \? payout\.reward : 0\)/)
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

const emptySite: ClaimPageData['site'] = {
  gaId: '',
  adsenseClient: '',
  adsensePublisherId: '',
  turnstileSiteKey: '',
  adsTxt: '',
}

function pageData(overrides: Partial<ClaimPageData> = {}): ClaimPageData {
  return {
    page: 'eligible',
    timer: 0,
    rewards: '',
    claimsLeft: null,
    balance: '0',
    turnstileSiteKey: '',
    address: '',
    refLink: '',
    ref: '',
    recentPayouts: [],
    referralPct: 50,
    refUsers: '0',
    sessionToken: '',
    csrf: '',
    trxHost: 'trx.hasit.in',
    enabled: true,
    disallowEmail: false,
    ladder: streakLadder(null, 0),
    activity: { claims24h: 0, users24h: 0, totalClaims: 0, totalUsers: 0 },
    site: emptySite,
    flash: null,
    ...overrides,
  }
}

test('HP wallet and referral actions make the next step visible without a login gate', () => {
  const html = renderClaimPage(pageData({
    hp: { balance: 1_200, available: true, creditsPerHp: 1 },
    referralReady: true,
    address: 'T-test-address',
    refLink: 'https://trx.hasit.in/?r=T-test-address',
  }))
  assert.match(html, /1,200<\/span> HP/)
  assert.match(html, /https:\/\/ai\.hasit\.in\/earn#hp-conversion/)
  assert.match(html, /Sign-in is optional until you choose to convert/)
  assert.match(html, /10 faucet reward units = 1 HP/)
  assert.match(html, /Claim → Earn HP → Convert in AI/)
  assert.match(html, /value="https:\/\/trx\.hasit\.in\/\?r=T-test-address"/)
  assert.match(html, /id="copy-referral"[^>]*>Copy link/)

  const unavailable = renderClaimPage(pageData({ hp: { balance: 0, available: false, creditsPerHp: 1 } }))
  assert.match(unavailable, /HP wallet temporarily unavailable/)
  assert.match(unavailable, /TRX claim and referrals still work/)
})

test('the wheel and list render the same ten payout records', () => {
  const payouts = Array.from({ length: 10 }, (_, index) => ({
    address: `T-address-${index}`,
    time: 1_700_000_000 + index,
    reward: 12_000 + index,
  }))
  const html = renderClaimPage(pageData({ recentPayouts: payouts }))
  const wheelSegments = html.match(/class="payout-wheel-segment"/g) ?? []
  const entries = html.match(/<li class="payout-entry(?:\s[^"]*)?"/g) ?? []

  assert.equal(wheelSegments.length, 10)
  assert.equal(entries.length, 10)
  assert.match(html, /10 on wheel/)
  assert.equal((html.match(/data-payout-index="9"/g) ?? []).length, 2)
})

test('a successful claim renders the radar animation without requiring JavaScript to start it', () => {
  const html = renderClaimPage(pageData({
    page: 'visit_later',
    flash: {
      message: 'Successfully claimed!',
      type: 'success',
      claimResult: {
        reward: 12_000,
        tierMin: 12_000,
        tierMax: 16_000,
        tierProbability: 0.9,
        streakMultiplier: 1,
        paymentStatus: 'paid',
      },
    },
  }))

  assert.match(html, /class="claim-scan is-scanning"/)
  assert.match(html, /class="claim-scan-needle"/)
  assert.match(html, /class="claim-scan-core">TRX</)
  assert.match(html, /id="claim-scan-skip" hidden/)
  assert.match(html, /window\.setTimeout\(finish, 2600\)/)
  assert.match(html, /event\.animationName === 'claim-scan-sweep'/)
  assert.match(css, /@keyframes claim-scan-pulse/)
})
