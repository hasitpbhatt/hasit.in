import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';

import { trx, toSettingsMap } from '../../../lib/db/trx-queries';
import { faucetpay } from '../../../lib/faucetpay';
import {
  isValidTRXAddress,
  verifyTurnstile,
  parseRewards,
  pickRewardSelection,
  formatRewardsDisplay,
  formatTRX,
  getClientIP,
  sanitizeInput,
} from '../../../lib/validator';
import {
  createClaimSession,
  readClaimSession,
  setClaimSessionCookie,
  clearClaimSession,
  createFlashCookie,
  createClaimResultToken,
  clearFlashCookie,
  readFlashCookie,
  validateCSRF,
} from '../../../middleware/session';
import { strictSecurityMiddleware } from '../../../middleware/security';
import { getSiteConfig } from '../../../lib/site-config';
import type { Env } from '../../../env';
import { computeStreak, streakLadder } from '../../../lib/streak';
import { resolveTrxHost } from '../../../lib/trx-host';
import { trxClaimRobotsTag } from '../../../lib/trx-seo';
import { getLegacyPageRedirect } from '../../../lib/trx-author-pages';
import { maximumCooldownSeconds, remainingCooldownSeconds } from '../../../lib/trx-cooldown';
import { renderClaimPage, type PayoutRow } from './templates';
import {
  ensureHpWallet,
  recordTrxHpClaim,
  setHpWalletCookie,
  hpAiCreditsPerHp,
  hpTrxUnitsPerHp,
  type HpWallet,
} from '../../../lib/hp';

export const claimRoutes = new Hono<{ Bindings: Env }>();

claimRoutes.use('*', cors({
  origin: ['https://trx.hasit.in', 'https://trx2.hasit.in'],
  credentials: true,
}));

// GET / - Main claim page
claimRoutes.get('/', async (c) => {
  const url = new URL(c.req.url);
  const destination = getLegacyPageRedirect(url);
  if (destination) return c.redirect(destination, 308);

  const ip = getClientIP(c.req.raw);
  const address = c.req.query('address') || '';
  const ref = c.req.query('r') || '';

  const settings = await trx.settings.getAll(c.env.DB);
  const settingsMap = toSettingsMap(settings.results ?? []);

  const timer = parseInt(settingsMap.get('timer') || '5', 10);
  const rewardsStr = settingsMap.get('rewards') || '12000-16000*90, 26000-34000*9.5, 120000*0.5';
  const referralPct = parseInt(settingsMap.get('referral') || '50', 10);
  const limit24h = parseInt(settingsMap.get('limit_number_of_claims_per_24h') || '3', 10);
  const disallowEmail = settingsMap.get('disallow_email_claiming') === 'on';
  // Prefer the live FaucetPay balance so the page is never stale. The stored
  // value is only a fallback if the provider is temporarily unreachable.
  const liveBalance = await faucetpay.getBalance(c.env);
  const balance = liveBalance?.balance || settingsMap.get('balance') || 'N/A';
  // The env var is authoritative: a legacy DB value can hold an old test key
  // that no longer matches TURNSTILE_SECRET, silently breaking every claim.
  const turnstileSiteKey = c.env.TURNSTILE_SITE_KEY || settingsMap.get('turnstile_site_key') || '';

  const rewards = parseRewards(rewardsStr);
  const rewardsDisplay = formatRewardsDisplay(rewards);

  const apikey = settingsMap.get('apikey') || c.env.FAUCETPAY_API_KEY;
  const enabled = !!(apikey && turnstileSiteKey && rewards.length > 0);

  const addressEligible = !address || !disallowEmail || !address.includes('@');
  const timeLeftIp = await checkTimeLeft(c.env.DB, 'ip', ip, timer);
  const timeLeftAddr = address ? await checkTimeLeft(c.env.DB, 'address', address, timer) : 0;
  const timeLeft = maximumCooldownSeconds(timeLeftIp, timeLeftAddr);
  const eligible = timeLeftIp === 0 && timeLeftAddr === 0 && addressEligible;

  // The limit is address-aware. Before the visitor enters an address, do not
  // imply that claims are unlimited; null means the count is not known yet.
  let claimsLeft: number | null = address ? -1 : null;
  if (limit24h > 0 && address) {
    const countResult = await trx.claimlog.countLast24h(c.env.DB, address, ip);
    const count = (countResult?.count as number) || 0;
    claimsLeft = count >= limit24h ? 0 : limit24h - count;
  }

  let page: 'eligible' | 'visit_later' | 'disabled' = 'eligible';
  if (!enabled) page = 'disabled';
  else if (!eligible) page = 'visit_later';

  const trxHost = resolveTrxHost(c.req.raw);
  const refLink = `https://${trxHost}/?r=${address || 'YOUR_ADDRESS'}`;

  const recentPayouts = await trx.claimlog.recent(c.env.DB, 10);
  const payouts: PayoutRow[] = recentPayouts.results.map((row) => ({
    address: String(row.address ?? ''),
    time: Number(row.time ?? 0),
    reward: Number(row.reward ?? 0),
  }));

  let sessionToken = '';
  let csrf = '';
  if (page === 'eligible') {
    const session = await createClaimSession(c.env, address);
    sessionToken = session.token;
    csrf = session.csrf;
  }

  const streakRow = address ? await trx.streaks.get(c.env.DB, address) : null;
  const ladder = streakLadder(streakRow);

  // Public activity counters. These are real ledger numbers, not invented
  // "X people are claiming now" copy — the page should never overstate traffic.
  // The 24h query is windowed (indexed); the lifetime scan only runs as a
  // fallback when there were no claims in the window, so a quiet page still
  // shows something honest instead of nothing.
  const since = Math.floor(Date.now() / 1000) - 86400;
  const windowRow = await trx.claimlog.activity24h(c.env.DB, since);
  const claims24h = Number(windowRow?.claims24h ?? 0);
  const users24h = Number(windowRow?.users24h ?? 0);
  const totalsRow = claims24h > 0 ? null : await trx.claimlog.totals(c.env.DB);
  const activity = {
    claims24h,
    users24h,
    totalClaims: Number(totalsRow?.totalClaims ?? 0),
    totalUsers: Number(totalsRow?.totalUsers ?? 0),
  };

  const flash = await readFlashCookie(c.env, c.req.header('Cookie') ?? null);

  // HP is additive to the faucet, never a replacement for its payout. If the
  // forward migration has not run yet, keep the existing faucet page available.
  let hpWallet: HpWallet | null = null;
  let hpAvailable = true;
  try {
    hpWallet = await ensureHpWallet(c.env.DB, c.req.header('Cookie') ?? null);
  } catch (error) {
    hpAvailable = false;
    console.error('trx HP wallet unavailable', error);
  }

  const html = renderClaimPage({
    page,
    timer: timeLeft,
    rewards: rewardsDisplay,
    claimsLeft,
    balance,
    turnstileSiteKey,
    address: sanitizeInput(address),
    refLink,
    ref,
    recentPayouts: payouts,
    referralPct,
    refUsers: settingsMap.get('ref_users') || '0',
    sessionToken,
    csrf,
    trxHost,
    enabled,
    disallowEmail,
    ladder,
    activity,
    site: getSiteConfig(c.env),
    flash,
    hp: {
      balance: hpWallet?.balanceHp ?? 0,
      available: hpAvailable,
      creditsPerHp: hpAiCreditsPerHp(c.env),
      trxUnitsPerHp: hpTrxUnitsPerHp(c.env),
    },
  });

  const headers = new Headers();
  // The remaining cooldown is computed from the current time and per-user
  // claim timestamps. Never let a browser or intermediary reuse old HTML,
  // which would leave the displayed wait stuck at its original value.
  headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  headers.set('Pragma', 'no-cache');
  headers.set('Expires', '0');
  if (sessionToken) headers.append('Set-Cookie', setClaimSessionCookie(sessionToken, c.env));
  if (hpWallet) headers.append('Set-Cookie', setHpWalletCookie(hpWallet.token, c.env));
  if (flash) headers.append('Set-Cookie', clearFlashCookie(c.env));
  // `/?r=<address>` and `/?address=<address>` are referral/entry variants of
  // `/`, which already declares itself canonical. Mark the variants noindex so
  // crawlers drop them from the index instead of reporting them as alternates.
  const robots = trxClaimRobotsTag(url.search);
  if (robots) headers.set('X-Robots-Tag', robots);
  headers.set('Content-Type', 'text/html; charset=utf-8');

  return new Response(html, { headers });
});

// POST / - Process claim
//
// The memory game is client side and proves nothing to the server. The gates
// that matter are Turnstile and the claim limits below.
claimRoutes.post(
  '/',
  strictSecurityMiddleware(),
  async (c) => {
    const formData = await c.req.formData();
    const address = sanitizeInput((formData.get('address') as string) || '');
    const turnstileToken = (formData.get('cf-turnstile-response') as string) || '';
    const sessionToken = (formData.get('session') as string) || '';
    const csrf = (formData.get('csrf') as string) || '';
    const ref = sanitizeInput((formData.get('ref') as string) || '');

    const settings = await trx.settings.getAll(c.env.DB);
    const settingsMap = toSettingsMap(settings.results ?? []);
    const turnstileSecret = settingsMap.get('turnstile_secret') || c.env.TURNSTILE_SECRET;
    const timer = parseInt(settingsMap.get('timer') || '5', 10);
    const rewardsStr = settingsMap.get('rewards') || '';
    const referralPct = parseInt(settingsMap.get('referral') || '50', 10);
    const limit24h = parseInt(settingsMap.get('limit_number_of_claims_per_24h') || '3', 10);
    const disallowEmail = settingsMap.get('disallow_email_claiming') === 'on';

    const ip = getClientIP(c.req.raw);
    const hpCookie = c.req.header('Cookie') ?? null;

    const session = await readClaimSession(c.env, sessionToken);
    // A plain GET mints an unbound session before the user pastes an address;
    // only reject sessions bound to a *different* non-empty address.
    if (!session || (session.address && session.address !== address)) {
      return flashBack(c, 'Your session expired — reload the page and try again.');
    }

    if (!validateCSRF(session.csrf, csrf)) {
      return flashBack(c, 'Your form expired — reload the page and try again.');
    }

    if (!isValidTRXAddress(address)) {
      return flashBack(c, 'That is not a valid TRON (TRX) address.');
    }

    if (disallowEmail && address.includes('@')) {
      return flashBack(c, 'Email addresses are not allowed. Use a TRON wallet address.');
    }

    const timeLeftIp = await checkTimeLeft(c.env.DB, 'ip', ip, timer);
    const timeLeftAddr = await checkTimeLeft(c.env.DB, 'address', address, timer);
    if (timeLeftIp > 0 || timeLeftAddr > 0) {
      return flashBack(c, 'Please wait before claiming again.');
    }

    if (limit24h > 0) {
      const countResult = await trx.claimlog.countLast24h(c.env.DB, address, ip);
      const count = (countResult?.count as number) || 0;
      if (count >= limit24h) {
        return flashBack(c, 'Daily claim limit reached — come back tomorrow.');
      }
    }

    const captchaValid = await verifyTurnstile(turnstileToken, turnstileSecret, ip);
    if (!captchaValid) {
      return flashBack(c, 'Captcha check failed — please try again.');
    }

    // Serialise claims per IP and per address. The cooldown and daily-limit
    // checks must run while the lock is held: checked outside it, two requests
    // can both read "no recent claim", and both get paid.
    const gotIpLock = await trx.locks.acquire(c.env.DB, 'ip', ip);
    if (!gotIpLock) {
      return flashBack(c, 'Please wait before claiming again.');
    }
    const gotAddressLock = await trx.locks.acquire(c.env.DB, 'address', address);
    if (!gotAddressLock) {
      await trx.locks.release(c.env.DB, 'ip', ip);
      return flashBack(c, 'Please wait before claiming again.');
    }

    try {
      const lockedTimeLeftIp = await checkTimeLeft(c.env.DB, 'ip', ip, timer);
      const lockedTimeLeftAddr = await checkTimeLeft(c.env.DB, 'address', address, timer);
      if (lockedTimeLeftIp > 0 || lockedTimeLeftAddr > 0) {
        return flashBack(c, 'Please wait before claiming again.');
      }
      if (limit24h > 0) {
        const lockedCount = await trx.claimlog.countLast24h(c.env.DB, address, ip);
        if (((lockedCount?.count as number) || 0) >= limit24h) {
          return flashBack(c, 'Daily claim limit reached — come back tomorrow.');
        }
      }

      // Spend the claim session. The JWT itself is stateless and would
      // otherwise be replayable for 30 minutes. The lock is never released,
      // so this session cannot pay twice, even if the first attempt fails.
      const sessionSpent = await trx.locks.acquireSession(c.env.DB, session.csrf, 30);
      if (!sessionSpent) {
        return flashBack(c, 'Your session expired — reload the page and try again.');
      }

      const rewards = parseRewards(rewardsStr);
      const selection = pickRewardSelection(rewards);
      const streakRow = await trx.streaks.get(c.env.DB, address);
      const streak = computeStreak(streakRow);
      const reward = Math.max(1, Math.floor(selection.amount * streak.multiplier));

      const result = await faucetpay.sendCoins(c.env, address, reward, ip);

      if (!result.success) {
        if (result.status === 403 || result.status === 452) {
          await trx.settings.set(c.env.DB, 'apikey', '');
          await trx.claimlog.setBalance(c.env.DB, '0');
        }

        const flash = createFlashCookie(result.message || 'Payment failed', 'error', c.env);
        return c.body(null, 302, { Location: '/', 'Set-Cookie': flash });
      }

      // Coins have already been sent. A bookkeeping failure here must never
      // surface as a 500: that tells the user the claim failed while the payout
      // stands, and it skips the rate-limit rows below, letting the same IP and
      // address claim again immediately against a faucet that pays every time.
      try {
        await trx.claimlog.insert(c.env.DB, { address, ip, reward });
        await trx.ips.setLastUsed(c.env.DB, ip);
        await trx.addresses.setLastUsed(c.env.DB, address);
        await trx.streaks.upsert(c.env.DB, address, streak.streak, streak.day);

        if (result.balance?.balance) {
          await trx.claimlog.setBalance(c.env.DB, result.balance.balance);
        }
      } catch (error) {
        console.error('trx claim bookkeeping failed after payout', { address, ip, reward, error });
      }

      if (ref && ref !== address && isValidTRXAddress(ref)) {
        try {
          const refRecord = await trx.refs.getByAddress(c.env.DB, ref);
          if (refRecord) {
            const refAmount = Math.floor((reward * referralPct) / 100);
            if (refAmount > 0) {
              await faucetpay.sendReferralEarnings(c.env, ref, refAmount, ip);
            }
          }
        } catch (error) {
          console.error('trx referral payout failed', { ref, reward, error });
        }
      }

      // HP is a separate points reward. Run it only after the established
      // claim and referral payout paths, and never let its storage affect them.
      let hpClaim: Awaited<ReturnType<typeof recordTrxHpClaim>> | null = null;
      try {
        hpClaim = await recordTrxHpClaim(c.env.DB, hpCookie, reward, session.csrf, c.env, { id: result.payout_id });
      } catch (error) {
        console.error('trx HP claim bookkeeping failed after payout', { address, reward, error });
      }

      const headers = new Headers({ Location: '/' });
      headers.append('Set-Cookie', clearClaimSession(c.env));
      if (hpClaim) headers.append('Set-Cookie', setHpWalletCookie(hpClaim.wallet.token, c.env));
      const hpNote = hpClaim?.applied
        ? ` +${hpClaim.hpEarned.toLocaleString('en-US')} HP`
        : '';
      let resultToken: string | undefined;
      try {
        resultToken = await createClaimResultToken(c.env, {
          reward,
          tierMin: selection.range.min,
          tierMax: selection.range.max,
          tierProbability: selection.probability,
          streakMultiplier: streak.multiplier,
          paymentStatus: 'paid',
        });
      } catch (error) {
        // Payout is already complete. A receipt-signing issue must not turn a
        // successful payout into an apparent failed claim or a 500 response.
        console.error('trx claim reveal token could not be signed', { address, reward, error });
      }
      headers.append('Set-Cookie', createFlashCookie({
        message: `Successfully claimed ${formatTRX(reward)}!${hpNote}` +
          (streak.streak > 1 ? ` (${streak.streak}-day streak, +${Math.round((streak.multiplier - 1) * 100)}%)` : ''),
        type: 'success',
        ...(resultToken ? { claimResultToken: resultToken } : {}),
      }, 'success', c.env));
      return new Response(null, { status: 302, headers });
    } finally {
      await trx.locks.release(c.env.DB, 'ip', ip);
      await trx.locks.release(c.env.DB, 'address', address);
    }
  }
);

// Helper functions

/**
 * Reject a claim attempt the way the rest of this route already does: a redirect
 * back to the form with a one-shot flash message.
 *
 * These gates used to return `c.json({ error })`. The claim form is a plain
 * HTML POST — `interactions.js` has no fetch handler for it — so a validation
 * failure replaced the whole page with a JSON blob and the user had no way back
 * except the browser's Back button. The success and payout-failure paths above
 * already redirect with a flash cookie; this makes the early rejections match.
 *
 * 303, not 400/429: a browser only follows `Location` on a 3xx, so returning 400
 * with a `Location` header still renders an empty page. 303 also tells the
 * browser to re-request as GET, so a refresh cannot silently re-post the claim.
 *
 * No status code is lost: nothing but the browser form POSTs to this route, and
 * `/api/eligibility/:address` is the machine-readable interface, with its own
 * checks.
 */
function flashBack(c: Context<{ Bindings: Env }>, message: string) {
  const flash = createFlashCookie(message, 'error', c.env);
  return c.body(null, 303, { Location: '/', 'Set-Cookie': flash });
}

async function checkTimeLeft(
  db: D1Database,
  kind: 'ip' | 'address',
  key: string,
  timerMinutes: number
): Promise<number> {
  const row = kind === 'ip'
    ? await trx.ips.getLastUsed(db, key)
    : await trx.addresses.getLastUsed(db, key);
  if (!row) return 0;

  const lastUsed = Number((row as Record<string, unknown>).last_used ?? 0);
  return remainingCooldownSeconds(lastUsed, timerMinutes);
}
