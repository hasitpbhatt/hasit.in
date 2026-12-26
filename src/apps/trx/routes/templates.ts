// HTML templates for TRX faucet pages

import { escapeHtml } from '../../../lib/html.ts';
import {
  renderAdSlot,
  renderAdsenseLoader,
  renderAnalyticsTags,
  type SiteConfig,
} from '../../../lib/site-config.ts';
import { renderNoDataState } from '../../../lib/ui-components.ts';
import { renderAuthorNav, renderQuoteOfDay } from '../../../lib/quotes.ts';
import { renderCmcWidget, renderFaucetFooterLinks } from '../../../lib/cmc-widget.ts';
import { renderAppSwitcher } from '../../../lib/app-nav.ts';
import { THEME_HEAD, THEME_RUNTIME, renderThemeToggle } from '../../../lib/theme.ts';
import { formatTRX } from '../../../lib/validator.ts';
import { maskTrxRecipient } from '../../../lib/trx-recipient.ts';
import type { StreakLadder } from '../../../lib/streak.ts';

export interface FaucetActivity {
  claims24h: number;
  users24h: number;
  totalClaims: number;
  totalUsers: number;
}

export interface ClaimPageData {
  page: 'eligible' | 'paid' | 'visit_later' | 'disabled';
  /** Remaining cooldown in whole seconds (not minutes). */
  timer: number;
  rewards: string;
  claimsLeft: number | null;
  balance: string;
  turnstileSiteKey: string;
  address: string;
  refLink: string;
  ref: string;
  recentPayouts: PayoutRow[];
  referralPct: number;
  refUsers: string;
  sessionToken: string;
  csrf: string;
  trxHost: string;
  enabled: boolean;
  /** @deprecated The former TRON-only email block is no longer used. */
  disallowEmail?: boolean;
  ladder: StreakLadder;
  activity: FaucetActivity;
  site: SiteConfig;
  flash: ClaimFlash | null;
  /** Optional so older render fixtures remain valid; the route always supplies it. */
  hp?: {
    balance: number;
    available: boolean;
    creditsPerHp: number;
    trxUnitsPerHp?: number;
  };
  /** True only for an already-ready legacy TRON referral URL. */
  referralReady?: boolean;
}

export interface ClaimFlash {
  message: string;
  type: string;
  claimResult?: {
    reward: number;
    tierMin: number;
    tierMax: number;
    tierProbability: number;
    streakMultiplier: number;
    paymentStatus: 'paid';
  };
}

export interface PayoutRow {
  address: string;
  time: number;
  reward: number;
}

function renderNav(trxOrigin: string): string {
  return `<nav class="nav" role="navigation" aria-label="Hasit.in Network">
  <div class="nav-inner">
    <a href="https://hasit.in" class="nav-logo" aria-label="Hasit.in Home"><img src="/brand/mark.svg" alt="" width="24" height="24"></a>
    ${renderAuthorNav(trxOrigin)}
    <div class="nav-links">
      <a href="https://hasit.in" class="nav-link">Home</a>
      <a href="https://blog.hasit.in" class="nav-link">Blog</a>
      ${renderAppSwitcher('Apps', trxOrigin)}
      ${renderThemeToggle()}
    </div>
  </div>
</nav>`;
}

function renderHead(data: ClaimPageData): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  ${THEME_HEAD}
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Hasit's Tron (TRX) Faucet</title>
  <meta name="keywords" content="trx,tron,trx faucet,tron faucet,free trx,crypto faucet,faucet,payments">
  <meta name="description" content="Claim free TRX on our TRON faucet! Get instant payouts, no fees, and enjoy a seamless experience. Withdraw instantly with Faucetpay!">
  <meta name="referrer" content="no-referrer">
  <link rel="icon" type="image/svg+xml" href="/brand/favicon.svg">
  <link rel="canonical" href="https://${escapeHtml(data.trxHost)}/">
  <meta property="og:title" content="Hasit's Tron (TRX) Faucet">
  <meta property="og:description" content="Claim free TRX on our TRON faucet! Get instant payouts, no fees, and enjoy a seamless experience. Withdraw instantly with Faucetpay!">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Hasit Bhatt">
  <meta property="og:url" content="https://${escapeHtml(data.trxHost)}/">
  <meta property="og:image" content="https://hasit.in/og.png">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:image" content="https://hasit.in/og.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="//cdn.jsdelivr.net/bootstrap/3.3.4/css/bootstrap.min.css">
  <link rel="stylesheet" href="/theme.css">
  <!-- The header lockup uses .brand-lockup/.brand-name/.brand-app. Without this
       file those classes matched nothing and the lockup fell back to Bootstrap's
       plain anchor styling. Loaded before the app stylesheet, as everywhere else. -->
  <link rel="stylesheet" href="/brand.css">
  <link rel="stylesheet" href="/styles-trx.css">
  ${renderAnalyticsTags(data.site)}
  ${renderAdsenseLoader(data.site)}
</head>`;
}

function renderFlash(data: ClaimPageData): string {
  if (!data.flash) return '';
  const type = data.flash.type === 'error' ? 'danger' : data.flash.type === 'success' ? 'success' : 'info';
  const result = data.flash.claimResult;
  if (!result || data.flash.type !== 'success') {
    return `<div class="alert alert-${type} text-center" role="alert">${escapeHtml(data.flash.message)}</div>`;
  }

  const tier = result.tierMin === result.tierMax
    ? formatTRX(result.tierMin)
    : `${formatTRX(result.tierMin)}–${formatTRX(result.tierMax)}`;
  const streakNote = result.streakMultiplier > 1
    ? `<p class="claim-reveal-note">Includes your ${Math.round((result.streakMultiplier - 1) * 100)}% streak bonus.</p>`
    : '';

  return `<section class="claim-reveal" aria-labelledby="claim-result-title">
    <div class="claim-scan is-scanning" aria-hidden="true">
      <span class="claim-scan-needle"></span>
      <span class="claim-scan-core">TRX</span>
    </div>
    <div class="claim-reveal-copy">
      <p class="claim-reveal-kicker">Reward revealed · payment successful</p>
      <h2 id="claim-result-title">You received ${escapeHtml(formatTRX(result.reward))}</h2>
      <p>${escapeHtml(data.flash.message)}</p>
      <p class="claim-reveal-note">Selected from the ${escapeHtml(tier)} tier (${(result.tierProbability * 100).toFixed(2)}% tier chance). The reward was selected by the server before this reveal.</p>
      ${streakNote}
      <p class="claim-reveal-note">The scan is only a visual reveal; it does not affect your reward or payment.</p>
      <button type="button" class="claim-scan-skip" id="claim-scan-skip" hidden>Skip animation</button>
    </div>
  </section>${renderAdSlot(data.site, 'ad-claim-result')}
  <script>
    (() => {
      const scan = document.querySelector('.claim-scan');
      const skip = document.getElementById('claim-scan-skip');
      if (!scan) return;

      let fallback;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(fallback);
        scan.classList.remove('is-scanning');
        scan.classList.add('is-complete');
        if (skip) skip.hidden = true;
      };
      const onAnimationEnd = (event) => {
        if (event.animationName === 'claim-scan-sweep' || event.animationName === 'claim-scan-needle') {
          finish();
        }
      };
      const reduceMotion = window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduceMotion) {
        finish();
        return;
      }

      if (skip) skip.hidden = false;
      skip?.addEventListener('click', finish, { once: true });
      scan.addEventListener('animationend', onAnimationEnd);
      // Pseudo-element animation events are not consistently bubbled across
      // browsers. The timeout guarantees a final state even if none arrives.
      fallback = window.setTimeout(finish, 2600);
    })();
  </script>`;
}

function renderHpWallet(data: ClaimPageData): string {
  if (!data.hp) return '';
  if (!data.hp.available) {
    return `<section class="hp-wallet hp-wallet-unavailable" aria-labelledby="hp-wallet-title">
      <div><p class="hp-wallet-kicker">Hasit Points</p><h2 id="hp-wallet-title">HP wallet temporarily unavailable</h2>
      <p>Your TRX claim and referrals still work. Please try the HP wallet again later.</p></div>
    </section>`;
  }
  const balance = Math.max(0, Math.floor(data.hp.balance)).toLocaleString('en-US');
  const rate = Math.max(1, Math.floor(data.hp.creditsPerHp)).toLocaleString('en-US');
  const unitsPerHp = Number.isSafeInteger(data.hp.trxUnitsPerHp) && (data.hp.trxUnitsPerHp ?? 0) > 0
    ? data.hp.trxUnitsPerHp!
    : 10;
  return `<section class="hp-wallet" aria-labelledby="hp-wallet-title">
    <div class="hp-wallet-copy">
      <p class="hp-wallet-kicker">Hasit Points · no account needed</p>
      <h2 id="hp-wallet-title"><span class="num">${balance}</span> HP</h2>
      <p>Successful TRX claims earn HP in addition to your payout. Keep it here or use it in Hasit AI.</p>
      <p class="hp-wallet-journey">Claim → Earn HP → Convert in AI</p>
    </div>
    <div class="hp-wallet-action">
      <a class="btn btn-primary" href="https://ai.hasit.in/earn#hp-conversion">Use HP in AI <span aria-hidden="true">→</span></a>
      <p><strong>${unitsPerHp} faucet reward units = 1 HP</strong> · <strong>1 HP = ${rate} AI credit${rate === '1' ? '' : 's'}</strong>. Sign-in is optional until you choose to convert.</p>
    </div>
  </section>`;
}

function renderActivity(activity: FaucetActivity): string {
  // Only claim what the ledger actually supports. With little history the strip
  // shows totals instead of a misleading "0 claims in 24h".
  const items: string[] = [];
  if (activity.claims24h > 0) {
    items.push(`<span class="activity-stat"><strong>${activity.claims24h.toLocaleString('en-US')}</strong> claims</span>`);
  }
  if (activity.users24h > 0) {
    items.push(`<span class="activity-stat"><strong>${activity.users24h.toLocaleString('en-US')}</strong> ${activity.users24h === 1 ? 'recipient' : 'recipients'} paid</span>`);
  }
  if (!items.length && activity.totalClaims > 0) {
    items.push(`<span class="activity-stat"><strong>${activity.totalClaims.toLocaleString('en-US')}</strong> claims paid so far</span>`);
  }
  if (!items.length) return '';

  // The window label is stated once for the whole strip, not repeated per stat.
  const window = items.length && (activity.claims24h > 0 || activity.users24h > 0)
    ? '<span class="activity-window">in the last 24h</span>'
    : '';

  return `<div class="activity-strip" role="status">
    <span class="activity-dot" aria-hidden="true"></span>
    ${items.join('<span class="activity-sep" aria-hidden="true">·</span>')}
    ${window}
  </div>`;
}

/**
 * The 7-day bonus ladder. The bonus already existed but was only ever mentioned
 * *after* a claim, so nobody could see what returning tomorrow was worth. This
 * renders the whole ladder up front and marks where the visitor stands.
 */
function renderStreakLadder(ladder: StreakLadder): string {
  const steps = ladder.days.map((step) => {
    const classes = ['streak-step', `is-${step.state}`];
    const label = step.state === 'today'
      ? `Day ${step.day}, +${step.bonusPct}% bonus, claim now`
      : step.state === 'claimed'
        ? `Day ${step.day}, +${step.bonusPct}% bonus, claimed`
        : `Day ${step.day}, +${step.bonusPct}% bonus`;
    return `<li class="${classes.join(' ')}" aria-label="${escapeHtml(label)}">
      <span class="streak-day">D${step.day}</span>
      <span class="streak-bonus">${step.bonusPct > 0 ? `+${step.bonusPct}%` : '—'}</span>
    </li>`;
  }).join('');

  const countdown = ladder.atRisk && ladder.secondsToKeepStreak !== null
    ? `<span class="streak-countdown trx-countdown" data-seconds="${ladder.secondsToKeepStreak}">${formatCountdown(ladder.secondsToKeepStreak)}</span>`
    : '';
  let statusLine: string;
  if (ladder.claimedToday) {
    statusLine = ladder.nextBonusPct > 0
      ? `Claimed today. Come back tomorrow for <strong>+${ladder.nextBonusPct}%</strong> on every claim.`
      : 'Claimed today. Come back tomorrow to start building your bonus.';
  } else if (ladder.atRisk) {
    // The deadline is the whole point of this state, so it leads the sentence.
    statusLine = `Your ${ladder.claimedDays}-day streak ends in ${countdown} — claim before midnight UTC for day ${ladder.todayStreak} and <strong>+${ladder.nextBonusPct}%</strong>.`;
  } else if (ladder.todayStreak > 1) {
    statusLine = `Claim now to reach day ${ladder.todayStreak} and lock in <strong>+${ladder.nextBonusPct}%</strong>.`;
  } else {
    statusLine = `Claim today, then daily, to build up to <strong>+${ladder.maxBonusPct}%</strong> on every claim.`;
  }

  return `<section class="streak-ladder" aria-labelledby="streak-title">
    <div class="streak-ladder-head">
      <h2 id="streak-title" class="streak-ladder-title">🔥 Daily streak bonus</h2>
      <span class="streak-ladder-cap">up to +${ladder.maxBonusPct}%</span>
    </div>
    <ol class="streak-steps">${steps}</ol>
    <p class="streak-status">${statusLine}</p>
  </section>`;
}

function formatCountdown(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return [hours, mins, secs].map((part) => String(part).padStart(2, '0')).join(':');
}

function renderHeader(data: ClaimPageData): string {
  return `<div class="container">
  <h1 class="trx-title text-center"><a class="brand-lockup" href="https://hasit.in" aria-label="Hasit home"><img src="/brand/mark.svg" alt="" width="28" height="28"><span class="brand-name">Hasit</span><span class="brand-sep" aria-hidden="true">/</span><span class="brand-app">TRX Faucet</span></a></h1>
  <p class="trx-short">Claim free TRX on our TRON faucet! Instant FaucetPay payouts, no fees.</p>
  <p class="text-center text-muted disclaimer">I run this page just for fun, not a paid/unpaid promotion.</p>

  ${renderActivity(data.activity)}

  <div class="row">
    <div class="col-md-6">
      <div class="balance-panel">
        <strong>TRX balance:</strong> <span id="trx-balance">${escapeHtml(data.balance === 'N/A' ? 'Unavailable' : formatTRX(Number(data.balance)))}</span>
      </div>
    </div>
    <div class="col-md-6">
      <div class="cmc-widget">
        <div class="price-ticker">
          <strong>TRX Price:</strong>
          ${renderCmcWidget()}
        </div>
      </div>
    </div>
  </div>

  <details class="payout-odds">
    <summary>Reward ranges and chances</summary>
    <ul class="list-inline lead text-center payout-tiers">
      ${data.rewards
        .split(', ')
        .filter(Boolean)
        .map((r) => `<li><span class="frame box">• ${escapeHtml(r)}</span></li>`)
        .join('')}
    </ul>
    <p class="claim-reveal-note">Percentages are the chance of selecting each configured tier. The amount within a range varies, and a streak bonus may increase the final amount.</p>
  </details>

  ${data.page === 'visit_later' ? '' : renderStreakLadder(data.ladder)}

  <p class="text-center claims-left"><strong>${data.claimsLeft === null ? '—' : data.claimsLeft >= 0 ? data.claimsLeft : '∞'}</strong> ${data.claimsLeft === null ? 'daily claims left after entering your address.' : 'daily claims left.'}</p>`;
}

function renderClaimForm(data: ClaimPageData): string {
  if (data.page !== 'eligible') return '';

  return `<section class="claim-section" aria-labelledby="claim-title">
  <h2 id="claim-title" class="section-title">Claim your TRX</h2>
  <p class="claim-instructions">Enter the email registered with FaucetPay, complete the security check and card match, then submit your claim. New claims use email; legacy TRON referral links remain supported.</p>
  <form action="/" method="post" id="claimForm" class="mt-3">
  <input type="hidden" name="session" value="${escapeHtml(data.sessionToken)}">
  <input type="hidden" name="csrf" value="${escapeHtml(data.csrf)}">
  <input type="hidden" name="ref" value="${escapeHtml(data.ref)}">
  <input type="hidden" name="input_name" value="trx_addr">

  <div class="form-group">
    <div class="row">
      <div class="col-lg-4 col form-group mb-2">
        <label for="faucetpayEmail">FaucetPay email</label>
        <input type="text" class="form-control" id="faucetpayEmail" name="address" inputmode="email" autocomplete="email" placeholder="you@example.com" value="${escapeHtml(data.address)}" required aria-describedby="faucetpay-email-help" ${!data.enabled ? 'disabled' : ''}>
        <p class="text-muted small" id="faucetpay-email-help">Use your registered FaucetPay email. Your payout goes to that FaucetPay account.</p>
      </div>
      <div class="col form-group mb-2">
        <div class="cf-turnstile" data-sitekey="${escapeHtml(data.turnstileSiteKey)}" data-theme="auto" data-action="claim" data-callback="trxTurnstileSolved" data-expired-callback="trxTurnstileExpired"></div>
      </div>
    </div>
  </div>

  <div id="game_area" data-game="trx">
    <h3 class="game-title">Match the card pairs</h3>
    <div class="game-header">
      <span class="trx-badge trx-badge-accent">Complete the check to unlock your claim</span>
      <span class="trx-badge trx-badge-warning" id="game-progress" role="status" aria-live="polite" aria-atomic="true">0 of 6 pairs matched</span>
    </div>
    <div id="game_cards" class="game-cards"></div>
    <div id="game_status" class="game-status" role="status" aria-live="polite" aria-atomic="true">Match the pairs to unlock the claim button.</div>
  </div>

  <button type="submit" class="btn btn-primary btn-block" id="claimbtn" disabled aria-describedby="claim-readiness" ${!data.enabled ? 'disabled' : ''}>Claim your TRX</button>
  <p id="claim-readiness" class="claim-readiness" role="status" aria-live="polite">Enter your FaucetPay email, complete the security check, and match all card pairs to continue.</p>
</form>
</section>`;
}

function renderVisitLaterPageContent(data: ClaimPageData): string {
  // A bare "wait N minutes" is a dead end. Show the countdown, what waiting is
  // worth, and the recent payouts so the visit still ends on the reward.
  const seconds = Math.max(0, Math.round(data.timer));
  // The ladder below already states the streak position, so this line covers
  // what the countdown itself means instead of repeating it.
  const waitNote = data.claimsLeft !== null && data.claimsLeft > 0
    ? `You still have <strong>${data.claimsLeft}</strong> ${data.claimsLeft === 1 ? 'claim' : 'claims'} left in the next 24 hours.`
    : 'Your next claim is already banked — the timer only limits how often you can claim.';

  return `<section class="cooldown" aria-labelledby="cooldown-title">
    <p class="cooldown-kicker">Next claim unlocks in</p>
    <p class="cooldown-clock trx-countdown" id="cooldown-clock" data-seconds="${seconds}" data-reload="true" role="timer" aria-live="off">${formatCountdown(seconds)}</p>
    <h2 id="cooldown-title" class="cooldown-title">Come back for your next TRX</h2>
    <p class="cooldown-note">${waitNote}</p>
    <p class="cooldown-note cooldown-note-muted">This page refreshes on its own when the timer ends.</p>
  </section>
  ${renderStreakLadder(data.ladder)}
  ${renderReferralSection(data)}
  ${renderRecentPayouts(data.recentPayouts)}`;
}

function renderDisabledPageContent(): string {
  return `<p class="alert alert-danger text-center">FAUCET DISABLED. Go to <a href="/admin">admin page</a> and fill all required data!</p>`;
}

function renderReferralSection(data: ClaimPageData): string {
  const ready = data.referralReady === true;
  const link = ready ? data.refLink : '';
  const addressEditor = !ready
    ? `<div class="form-group referral-address-editor">
        <label for="referral-address">FaucetPay email for your referral link</label>
        <input type="text" class="form-control" id="referral-address" name="referral_email" inputmode="email" autocomplete="email" value="${escapeHtml(data.address)}" placeholder="you@example.com">
        <button type="button" class="btn btn-default mt-2" id="create-referral">Create private referral link</button>
        <p class="text-muted small" id="referral-address-help">The link uses a random token, so your email is not placed in the URL.</p>
      </div>`
    : '';
  return `<section class="referral-section panel panel-info" aria-labelledby="referral-title">
  <div class="panel-heading">
    <h2 class="panel-title" id="referral-title">Referral program</h2>
  </div>
  <div class="panel-body">
    <p>Share this link with your friends and earn <strong>${escapeHtml(data.referralPct)}% referral commission</strong>. Referrals stay login-free.</p>
    ${addressEditor}
    <div class="form-group">
      <label for="referral-link">Your referral link</label>
      <div class="input-group">
        <input type="text" class="form-control" id="referral-link" value="${escapeHtml(link)}" placeholder="${ready ? 'Your personal referral link' : 'Create a private link from your email above'}" readonly aria-describedby="referral-link-help" ${ready ? '' : 'disabled'}>
        <span class="input-group-btn">
          <button class="btn btn-default copy-trigger" type="button" id="copy-referral" aria-label="Copy referral link" data-copy="${escapeHtml(link)}" ${ready ? '' : 'disabled'}>Copy link</button>
        </span>
      </div>
      <p class="text-muted small" id="referral-link-help">${ready ? 'Your personal referral link is ready to copy.' : 'Enter your FaucetPay email and create a private referral link.'}</p>
      <p id="referral-copy-status" class="referral-copy-status" role="status" aria-live="polite"></p>
    </div>
    <p class="referral-stats">📒 Total referred users: <strong id="referral-count">${escapeHtml(data.refUsers)}</strong></p>
    <p class="text-muted small">Referral links use random tokens. Legacy TRON-address links still work.</p>
  </div>
</section>`;
}

function renderRecentPayouts(payouts: PayoutRow[]): string {
  if (!payouts.length) {
    return `<section id="recent-payouts" class="payout-explorer" aria-labelledby="payout-title">
      <h2 id="payout-title">Recent payouts</h2>
      ${renderNoDataState('No recent payouts yet', 'Payouts appear here once claims start flowing.')}
    </section>`;
  }

  // Keep the wheel, list, and selection indexes on the same records. The route
  // fetches at most 10 rows; cap here as well for future callers.
  const visible = payouts.slice(0, 10);
  const showWheel = visible.length >= 2;
  const cx = 120;
  const cy = 120;
  const radius = 112;
  const sectors = visible.map((payout, index) => {
    const start = (index / visible.length) * Math.PI * 2 - Math.PI / 2;
    const end = ((index + 1) / visible.length) * Math.PI * 2 - Math.PI / 2;
    const point = (angle: number) => `${cx + radius * Math.cos(angle)},${cy + radius * Math.sin(angle)}`;
    const largeArc = end - start > Math.PI ? 1 : 0;
    const mid = (start + end) / 2;
    const labelX = cx + 76 * Math.cos(mid);
    const labelY = cy + 76 * Math.sin(mid);
    return `<g class="payout-wheel-segment" data-payout-index="${index}" role="button" tabindex="0" aria-label="Select payout ${index + 1}: ${escapeHtml(formatTRX(payout.reward))}">
      <path d="M ${cx} ${cy} L ${point(start)} A ${radius} ${radius} 0 ${largeArc} 1 ${point(end)} Z" />
      <text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" aria-hidden="true">${index + 1}</text>
    </g>`;
  }).join('');
  const entries = visible.map((payout, index) => {
    const validTime = Number.isFinite(payout.time) && payout.time > 0;
    const isoTime = validTime ? new Date(payout.time * 1000).toISOString() : '';
    const dateLabel = validTime ? new Date(payout.time * 1000).toLocaleString() : 'Date unavailable';
    const address = maskTrxRecipient(payout.address);
    const shortened = address.length > 18 ? `${address.slice(0, 8)}…${address.slice(-6)}` : address;
    return `<li class="payout-entry${index === 0 ? ' is-selected' : ''}" data-payout-entry="${index}">
      <button class="payout-entry-button" type="button" data-payout-index="${index}" aria-pressed="${index === 0 ? 'true' : 'false'}">
        <span class="payout-entry-main"><span class="payout-address" title="${escapeHtml(address)}">${escapeHtml(shortened)}</span><time${isoTime ? ` datetime="${isoTime}"` : ''}>${escapeHtml(dateLabel)}</time></span>
        <span class="payout-reward">${escapeHtml(formatTRX(Number.isFinite(payout.reward) ? payout.reward : 0))}</span>
      </button>
    </li>`;
  }).join('');

  return `<section id="recent-payouts" class="payout-explorer" aria-labelledby="payout-title">
    <header class="payout-heading"><div><h2 id="payout-title">Recent payouts</h2><p>Real claims, recorded recently. Select a segment or payout to explore.</p></div><span class="payout-count">${visible.length} on wheel</span></header>
    <div class="payout-explorer-layout${showWheel ? '' : ' payout-list-only'}">
      ${showWheel ? `<div class="payout-wheel-wrap">
        <svg class="payout-wheel" viewBox="0 0 240 240" role="group" aria-label="Explore the latest ${visible.length} payouts">${sectors}<circle class="payout-wheel-center" cx="120" cy="120" r="38" aria-hidden="true"/><text class="payout-wheel-center-label" x="120" y="116" aria-hidden="true">RECENT</text><text class="payout-wheel-center-label" x="120" y="132" aria-hidden="true">PAYOUTS</text></svg>
        <p class="payout-wheel-hint">Choose a numbered segment</p>
      </div>` : ''}
      <ol class="payout-list" aria-label="Recent payout records">${entries}</ol>
    </div>
    <p class="sr-only" id="payout-selection-status" aria-live="polite">Payout 1 selected.</p>
  </section>`;
}

function renderFooter(data: ClaimPageData): string {
  return `${renderFaucetFooterLinks(`https://${data.trxHost}`)}

${renderAdSlot(data.site, 'ad-bottom')}`;
}

export function renderClaimPage(data: ClaimPageData): string {
  const hasClaimResult = Boolean(data.flash?.claimResult && data.flash.type === 'success');
  const content =
    data.page === 'visit_later'
      ? renderVisitLaterPageContent(data)
      : data.page === 'disabled'
        ? renderDisabledPageContent()
        : renderClaimForm(data) + (hasClaimResult ? '' : renderAdSlot(data.site, 'ad-post-game')) + renderReferralSection(data) + renderRecentPayouts(data.recentPayouts);

  return `${renderHead(data)}
<body>
<a href="#main" class="skip-link">Skip to content</a>
${renderNav(`https://${data.trxHost}`)}
${renderHeader(data)}
<main id="main" class="container">
${renderFlash(data)}
${renderHpWallet(data)}
${content}
${renderQuoteOfDay()}
</main>
${renderFooter(data)}

<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
<script src="/memory-game.js"></script>
<script>
  window.trx = {
    host: "${escapeHtml(data.trxHost)}",
    sessionToken: "${escapeHtml(data.sessionToken)}",
    csrf: "${escapeHtml(data.csrf)}",
  };
</script>
<script src="//cdn.jsdelivr.net/jquery/2.1.4/jquery.min.js"></script>
<script src="//cdn.jsdelivr.net/bootstrap/3.3.4/js/bootstrap.min.js"></script>
<script src="/interactions.js" defer></script>
<script src="/payout-explorer.js" defer></script>
${THEME_RUNTIME}
</body>
</html>`;
}
