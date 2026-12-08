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

export interface ClaimPageData {
  page: 'eligible' | 'paid' | 'visit_later' | 'disabled';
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
  disallowEmail: boolean;
  streak: number;
  streakMultiplier: number;
  site: SiteConfig;
  flash: ClaimFlash | null;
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
    ? `${result.tierMin.toLocaleString('en-US')} sun`
    : `${result.tierMin.toLocaleString('en-US')}–${result.tierMax.toLocaleString('en-US')} sun`;
  const streakNote = result.streakMultiplier > 1
    ? `<p class="claim-reveal-note">Includes your ${Math.round((result.streakMultiplier - 1) * 100)}% streak bonus.</p>`
    : '';

  return `<section class="claim-reveal" aria-labelledby="claim-result-title">
    <div class="claim-scan" aria-hidden="true"><span></span></div>
    <div class="claim-reveal-copy">
      <p class="claim-reveal-kicker">Reward revealed · payment successful</p>
      <h2 id="claim-result-title">You received ${escapeHtml(formatTRX(result.reward))}</h2>
      <p>${escapeHtml(data.flash.message)}</p>
      <p class="claim-reveal-note">Selected from the ${escapeHtml(tier)} tier (${(result.tierProbability * 100).toFixed(2)}% tier chance). The reward was selected by the server before this reveal.</p>
      ${streakNote}
      <p class="claim-reveal-note">The scan is only a visual reveal; it does not affect your reward or payment.</p>
      <button type="button" class="claim-scan-skip" id="claim-scan-skip">Skip animation</button>
    </div>
  </section>${renderAdSlot(data.site, 'ad-claim-result')}
  <script>
    (() => {
      const scan = document.querySelector('.claim-scan');
      const skip = document.getElementById('claim-scan-skip');
      if (!scan || !skip || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        scan?.classList.add('is-complete');
        if (skip) skip.hidden = true;
        return;
      }
      scan.classList.add('is-scanning');
      const finish = () => {
        scan.classList.remove('is-scanning');
        scan.classList.add('is-complete');
        skip.hidden = true;
      };
      skip.addEventListener('click', finish, { once: true });
      scan.addEventListener('animationend', finish, { once: true });
    })();
  </script>`;
}

function renderHeader(data: ClaimPageData): string {
  return `<div class="container">
  <h1 class="trx-title text-center"><a class="brand-lockup" href="https://hasit.in" aria-label="Hasit home"><img src="/brand/mark.svg" alt="" width="28" height="28"><span class="brand-name">Hasit</span><span class="brand-sep" aria-hidden="true">/</span><span class="brand-app">TRX Faucet</span></a></h1>
  <p class="trx-short">Claim free TRX on our TRON faucet! Instant FaucetPay payouts, no fees.</p>
  <p class="text-center text-muted disclaimer">I run this page just for fun, not a paid/unpaid promotion.</p>

  <div class="row">
    <div class="col-md-6">
      <div class="balance-panel">
        <strong>[TRX] Balance:</strong> <span id="trx-balance">${escapeHtml(data.balance)}</span> satoshi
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

  <p class="text-center claims-left"><strong>${data.claimsLeft === null ? '—' : data.claimsLeft >= 0 ? data.claimsLeft : '∞'}</strong> ${data.claimsLeft === null ? 'daily claims left after entering your address.' : 'daily claims left.'}</p>
  ${data.streak > 1 ? `<p class="text-center streak-info">🔥 ${data.streak}-day streak — <strong>+${Math.round((data.streakMultiplier - 1) * 100)}%</strong> bonus on every claim</p>` : ''}`;
}

function renderClaimForm(data: ClaimPageData): string {
  if (data.page !== 'eligible') return '';

  return `<section class="claim-section" aria-labelledby="claim-title">
  <h2 id="claim-title" class="section-title">Claim your TRX</h2>
  <p class="claim-instructions">Enter your TRON address, complete the security check and card match, then submit your claim.</p>
  <form action="/" method="post" id="claimForm" class="mt-3">
  <input type="hidden" name="session" value="${escapeHtml(data.sessionToken)}">
  <input type="hidden" name="csrf" value="${escapeHtml(data.csrf)}">
  <input type="hidden" name="ref" value="${escapeHtml(data.ref)}">
  <input type="hidden" name="input_name" value="trx_addr">

  <div class="form-group">
    <div class="row">
      <div class="col-lg-4 col form-group mb-2">
        <label for="trxAddress">TRON address</label>
        <input type="text" class="form-control" id="trxAddress" name="address" placeholder="Enter your TRON address" value="${escapeHtml(data.address)}" required autocomplete="off" ${!data.enabled ? 'disabled' : ''}>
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
  <p id="claim-readiness" class="claim-readiness" role="status" aria-live="polite">Enter your address, complete the security check, and match all card pairs to continue.</p>
</form>
</section>`;
}

function renderVisitLaterPageContent(data: ClaimPageData): string {
  return `<p class="alert alert-info text-center">You have to wait ${escapeHtml(data.timer)} minutes before claiming again.</p>`;
}

function renderDisabledPageContent(): string {
  return `<p class="alert alert-danger text-center">FAUCET DISABLED. Go to <a href="/admin">admin page</a> and fill all required data!</p>`;
}

function renderReferralSection(data: ClaimPageData): string {
  return `<section class="referral-section panel panel-info" aria-labelledby="referral-title">
  <div class="panel-heading">
    <h2 class="panel-title" id="referral-title">Referral program</h2>
  </div>
  <div class="panel-body">
    <p>Share this link with your friends and earn <strong>${escapeHtml(data.referralPct)}% referral commission</strong>.</p>
    <div class="form-group">
       <label for="referral-link">Your referral link</label>
      <div class="input-group">
        <input type="text" class="form-control" id="referral-link" value="${escapeHtml(data.refLink)}" readonly>
        <span class="input-group-btn">
           <button class="btn btn-default copy-trigger" type="button" id="copy-referral" aria-label="Copy referral link" data-copy="${escapeHtml(data.refLink)}">Copy</button>
        </span>
     </div>
     <p id="referral-copy-status" class="sr-only" role="status" aria-live="polite"></p>
    </div>
    <p class="referral-stats">📒 Total referred users: <strong id="referral-count">${escapeHtml(data.refUsers)}</strong></p>
    <p class="text-muted small">Referral info appears here when you claim with a referral link (<code>?r=address</code>).</p>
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

  const visible = payouts.slice(0, 8);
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
    return `<g class="payout-wheel-segment" data-payout-index="${index}" role="button" tabindex="0" aria-label="Select payout ${index + 1}: ${escapeHtml(payout.reward.toLocaleString('en-US'))} satoshi">
      <path d="M ${cx} ${cy} L ${point(start)} A ${radius} ${radius} 0 ${largeArc} 1 ${point(end)} Z" />
      <text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" aria-hidden="true">${index + 1}</text>
    </g>`;
  }).join('');
  const entries = payouts.map((payout, index) => {
    const validTime = Number.isFinite(payout.time) && payout.time > 0;
    const isoTime = validTime ? new Date(payout.time * 1000).toISOString() : '';
    const dateLabel = validTime ? new Date(payout.time * 1000).toLocaleString() : 'Date unavailable';
    const address = payout.address || 'Address unavailable';
    const shortened = address.length > 18 ? `${address.slice(0, 8)}…${address.slice(-6)}` : address;
    return `<li class="payout-entry${index === 0 ? ' is-selected' : ''}" data-payout-entry="${index}">
      <button class="payout-entry-button" type="button" data-payout-index="${index}" aria-pressed="${index === 0 ? 'true' : 'false'}">
        <span class="payout-entry-main"><span class="payout-address" title="${escapeHtml(address)}">${escapeHtml(shortened)}</span><time${isoTime ? ` datetime="${isoTime}"` : ''}>${escapeHtml(dateLabel)}</time></span>
        <span class="payout-reward">${escapeHtml(Number.isFinite(payout.reward) ? payout.reward.toLocaleString('en-US') : '0')} <small>satoshi</small></span>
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
