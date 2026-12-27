import { Hono } from 'hono';
import { cors } from 'hono/cors';

import { trx, toSettingsMap } from '../../../lib/db/trx-queries';
import { parseRewards, formatTRX } from '../../../lib/validator';
import { getClientIP } from '../../../lib/validator';
import type { Env } from '../../../env';

/**
 * Masks all but the first and last few characters of a wallet address so a
 * public endpoint can prove a referral/claim relationship exists without
 * leaking the full identifier (which would let anyone reconstruct the graph).
 */
function redactAddress(address: string): string {
  if (address.length <= 8) return `${address.slice(0, 2)}…${address.slice(-1)}`;
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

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

// GET /api/referral/:address - Get referral stats
apiRoutes.get('/referral/:address', async (c) => {
  const address = c.req.param('address');
  
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) {
    return c.json({ error: 'Invalid address' }, 400);
  }
  
  const referred = await trx.refs.getReferredUsers(c.env.DB, address);
  const count = referred.results.length;

  // Redact referred wallet addresses and drop `lastUsed`: the public endpoint
  // must not let anyone enumerate another wallet's referral graph or see the
  // timing of its activity. The aggregate count is enough for transparency.
  return c.json({
    address,
    referredCount: count,
    referredUsers: referred.results.map((r) => ({
      address: redactAddress(String(r.address)),
    })),
  });
});

// GET /api/claims/:address - Get user claim history
apiRoutes.get('/claims/:address', async (c) => {
  const address = c.req.param('address');
  const limit = parseInt(c.req.query('limit') || '20', 10);
  
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) {
    return c.json({ error: 'Invalid address' }, 400);
  }
  
  const claims = await trx.claimlog.byAddress(c.env.DB, address, limit);
  const totalReward = claims.results.reduce(
    (sum, row) => sum + Number(row.reward ?? 0),
    0,
  );

  // Return aggregates only. Per-claim timestamps and the full reward timeline
  // would reveal a wallet's payout activity to anyone who knows its address, so
  // we no longer expose them on this unauthenticated endpoint.
  return c.json({
    address,
    claimCount: claims.results.length,
    totalReward,
    totalRewardTrx: formatTRX(totalReward),
  });
});

// GET /api/eligibility/:address - Check if address can claim
apiRoutes.get('/eligibility/:address', async (c) => {
  const address = c.req.param('address');
  const ip = getClientIP(c.req.raw);
  
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) {
    return c.json({ error: 'Invalid address' }, 400);
  }
  
  const settings = await trx.settings.getAll(c.env.DB);
  const settingsMap = toSettingsMap(settings.results ?? []);
  const timer = parseInt(settingsMap.get('timer') || '5', 10) * 60 * 1000;
  const limit24h = parseInt(settingsMap.get('limit_number_of_claims_per_24h') || '3', 10);
  const disallowEmail = settingsMap.get('disallow_email_claiming') === 'on';
  
  if (disallowEmail && address.includes('@')) {
    return c.json({ eligible: false, reason: 'Email addresses not allowed' });
  }
  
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