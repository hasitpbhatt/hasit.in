import { Hono } from 'hono';
import { cors } from 'hono/cors';

import { trx, toSettingsMap } from '../../../lib/db/trx-queries';
import { parseRewards, formatTRX } from '../../../lib/validator';
import { getClientIP } from '../../../lib/validator';
import { resolveTrxHost } from '../../../lib/trx-host.ts';
import {
  maskTrxRecipient,
  normalizeTrxRecipient,
} from '../../../lib/trx-recipient.ts';
import {
  createTrxReferralLink,
  resolveTrxReferral,
  type ResolvedTrxReferral,
} from '../../../lib/trx-referrals.ts';
import { readClaimSession, validateCSRF } from '../../../middleware/session.ts';
import type { Env } from '../../../env';

export const apiRoutes = new Hono<{ Bindings: Env }>();

apiRoutes.use('*', cors({
  origin: ['https://trx.hasit.in', 'https://trx2.hasit.in'],
  credentials: true,
}));

// GET /api/stats - Get faucet stats
apiRoutes.get('/stats', async (c) => {
  const totalClaims = await c.env.DB.prepare('SELECT COUNT(*) as count FROM trx_claimlog WHERE address != \'\'').first();
  const totalUsers = await c.env.DB.prepare('SELECT COUNT(DISTINCT address) as count FROM trx_claimlog WHERE address != \'\'').first();
  const totalPaid = await c.env.DB.prepare('SELECT SUM(reward) as total FROM trx_claimlog WHERE address != \'\'').first();
  const balance = await trx.claimlog.getBalance(c.env.DB);
  
  return c.json({
    totalClaims: (totalClaims?.count as number) || 0,
    totalUsers: (totalUsers?.count as number) || 0,
    totalPaid: (totalPaid?.total as number) || 0,
    // Human-readable companions to the raw FaucetPay integer fields above.
    // FaucetPay amounts are integers at 8 decimals, so `totalPaid` and
    // `balance` are 100,000,000ths of a coin — a UI that prints them raw shows
    // 577 TRX for a 5.77 TRX balance. Prefer these when displaying.
    totalPaidTrx: formatTRX((totalPaid?.total as number) || 0),
    balanceTrx: formatTRX(Number(balance?.value ?? 0)),
    balance: balance?.value || 'N/A',
  });
});

// POST /api/referral - Create an opaque referral link for a FaucetPay email.
// The email travels in the POST body only; the returned URL contains a random
// token, and D1 stores only that token's SHA-256 hash.
apiRoutes.post('/referral', async (c) => {
  const contentType = c.req.header('Content-Type') || '';
  let body: Record<string, unknown> | FormData;
  try {
    const parsed: unknown = contentType.includes('application/json')
      ? await c.req.json()
      : await c.req.formData();
    if (parsed instanceof FormData) {
      body = parsed;
    } else if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    } else {
      return c.json({ error: 'Invalid referral request body' }, 400);
    }
  } catch {
    return c.json({ error: 'Invalid referral request body' }, 400);
  }
  const value = (key: string): string => {
    const entry = body instanceof FormData ? body.get(key) : body[key];
    return typeof entry === 'string' ? entry : '';
  };

  const session = await readClaimSession(c.env, value('session'));
  if (!session || !validateCSRF(session.csrf, value('csrf'))) {
    return c.json({ error: 'Your referral session expired. Reload the page and try again.' }, 403);
  }

  const email = value('email');
  const recipient = normalizeTrxRecipient(email);
  if (!recipient || recipient.kind !== 'email') {
    return c.json({ error: 'Enter a valid FaucetPay email.' }, 400);
  }

  try {
    const created = await createTrxReferralLink(c.env.DB, recipient.value, resolveTrxHost(c.req.raw));
    return c.json({ link: created.link }, 200, { 'Cache-Control': 'no-store' });
  } catch (error) {
    // Do not log the submitted email or return it in an error response.
    console.error('trx referral link creation failed', error);
    return c.json({ error: 'Referral links are temporarily unavailable. Try again later.' }, 503);
  }
});

// GET /api/referral/:address - Get referral stats using an opaque token or a
// legacy TRON address. Raw email addresses are not accepted in this public URL.
apiRoutes.get('/referral/:address', async (c) => {
  const value = c.req.param('address');
  if (value.includes('@')) {
    return c.json({ error: 'Use an opaque referral token instead of an email address' }, 400);
  }

  let referral: ResolvedTrxReferral | null;
  try {
    referral = await resolveTrxReferral(c.env.DB, value);
  } catch (error) {
    console.error('trx referral stats lookup failed', error);
    return c.json({ error: 'Referral stats are temporarily unavailable' }, 503);
  }
  if (!referral) return c.json({ error: 'Invalid referral token or legacy address' }, 400);

  const referred = await trx.refs.getReferredUsers(c.env.DB, referral.recipient.value);
  return c.json({
    // Mask email recipients here as well as in the public payout template.
    address: maskTrxRecipient(referral.recipient.value),
    referredCount: referred.results.length,
    referredUsers: referred.results.map((row) => ({
      address: maskTrxRecipient(String(row.address ?? '')),
      lastUsed: row.last_used,
    })),
  });
});

// GET /api/claims/:address - Get user claim history. Email recipients are
// normalized for the private lookup and masked in the public response.
apiRoutes.get('/claims/:address', async (c) => {
  const value = c.req.param('address');
  const recipient = normalizeTrxRecipient(value);
  if (!recipient) return c.json({ error: 'Invalid FaucetPay recipient' }, 400);
  const address = recipient.value;
  const parsedLimit = parseInt(c.req.query('limit') || '20', 10);
  const limit = Number.isFinite(parsedLimit) ? Math.min(100, Math.max(1, parsedLimit)) : 20;

  const claims = await trx.claimlog.byAddress(c.env.DB, address, limit);

  return c.json({
    address: maskTrxRecipient(address),
    claims: claims.results.map((row) => ({
      time: row.time,
      // Raw FaucetPay units, plus the display string so a consumer never has
      // to guess the scale (see formatTRX).
      reward: row.reward,
      rewardTrx: formatTRX(Number(row.reward ?? 0)),
    })),
  });
});

// GET /api/eligibility/:address - Check if a recipient can claim. The legacy
// disallow_email_claiming flag is retired; new claims use normalized email.
apiRoutes.get('/eligibility/:address', async (c) => {
  const value = c.req.param('address');
  const recipient = normalizeTrxRecipient(value);
  if (!recipient) return c.json({ error: 'Invalid FaucetPay recipient' }, 400);
  const address = recipient.value;
  if (recipient.kind !== 'email') {
    return c.json({
      eligible: false,
      reason: 'New claims require a FaucetPay email',
      recipient: maskTrxRecipient(address),
      recipientKind: recipient.kind,
    });
  }
  const ip = getClientIP(c.req.raw);

  const settings = await trx.settings.getAll(c.env.DB);
  const settingsMap = toSettingsMap(settings.results ?? []);
  const timer = parseInt(settingsMap.get('timer') || '5', 10) * 60 * 1000;
  const limit24h = parseInt(settingsMap.get('limit_number_of_claims_per_24h') || '3', 10);

  // Check IP time
  const ipResult = await trx.ips.getLastUsed(c.env.DB, ip);
  const ipTimeLeft = ipResult
    ? Math.max(0, timer - (Date.now() - Number((ipResult as Record<string, unknown>).last_used ?? 0) * 1000))
    : 0;

  // Check address time
  const addrResult = await trx.addresses.getLastUsed(c.env.DB, address);
  const addrTimeLeft = addrResult
    ? Math.max(0, timer - (Date.now() - Number((addrResult as Record<string, unknown>).last_used ?? 0) * 1000))
    : 0;
  
  // Check daily limit
  let claimsLeft = -1;
  if (limit24h > 0) {
    const countResult = await trx.claimlog.countLast24h(c.env.DB, address, ip);
    const count = (countResult?.count as number) || 0;
    claimsLeft = Math.max(0, limit24h - count);
  }
  
  const eligible = ipTimeLeft === 0 && addrTimeLeft === 0 && (claimsLeft === -1 || claimsLeft > 0);
  
  return c.json({
    eligible,
    recipient: maskTrxRecipient(address),
    recipientKind: recipient.kind,
    ipTimeLeft: Math.ceil(ipTimeLeft / 1000 / 60),
    addressTimeLeft: Math.ceil(addrTimeLeft / 1000 / 60),
    claimsLeft,
    timerMinutes: timer / 60000,
  });
});

// GET /api/config - Report faucet readiness (no secrets leaked)
apiRoutes.get('/config', async (c) => {
  const settings = await trx.settings.getAll(c.env.DB);
  const settingsMap = toSettingsMap(settings.results ?? []);

  const apikey = settingsMap.get('apikey') || c.env.FAUCETPAY_API_KEY || '';
  const turnstileSiteKey = settingsMap.get('turnstile_site_key') || c.env.TURNSTILE_SITE_KEY || '';
  const turnstileSecret = settingsMap.get('turnstile_secret') || c.env.TURNSTILE_SECRET || '';
  const rewardsStr = settingsMap.get('rewards') || '12000-16000*90, 26000-34000*9.5, 120000*0.5';
  const rewards = parseRewards(rewardsStr);
  const hasJwtKeys = Boolean(c.env.JWT_PRIVATE_KEY && c.env.JWT_PUBLIC_KEY);

  return c.json({
    app: 'trx-faucet',
    environment: c.env.ENVIRONMENT,
    ready: Boolean(apikey && turnstileSiteKey && turnstileSecret && rewards.length > 0 && hasJwtKeys),
    checks: {
      faucetpayKey: Boolean(apikey),
      turnstileSiteKey: Boolean(turnstileSiteKey),
      turnstileSecret: Boolean(turnstileSecret),
      jwtKeys: hasJwtKeys,
      rewardTiers: rewards.length,
      adminPasswordSet: Boolean(settingsMap.get('password')),
    },
    timerMinutes: parseInt(settingsMap.get('timer') || '5', 10),
  });
});

// GET /api/balance - Get faucet balance
apiRoutes.get('/balance', async (c) => {
  const balance = await trx.claimlog.getBalance(c.env.DB);
  const units = Number(balance?.value ?? 0);
  return c.json({
    // Raw FaucetPay units (8-decimal integer). Kept for existing consumers.
    balance: balance?.value || '0',
    // The same amount in TRX, ready to display.
    balanceTrx: formatTRX(units),
  });
});