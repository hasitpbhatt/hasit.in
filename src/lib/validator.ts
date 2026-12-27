// TRX address validation (Tron mainnet addresses start with T, 34 chars base58)
export function isValidTRXAddress(address: string): boolean {
  if (!address || typeof address !== 'string') return false;
  const trimmed = address.trim();
  // Tron addresses: start with T, 34 characters, base58 (no 0, O, I, l)
  return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(trimmed);
}

// Generic address validation for other currencies
export function isValidAddress(currency: string, address: string): boolean {
  switch (currency.toUpperCase()) {
    case 'TRX':
      return isValidTRXAddress(address);
    case 'BTC':
      return /^(1|3|bc1)[a-zA-Z0-9]{25,62}$/.test(address);
    case 'ETH':
    case 'BNB':
    case 'USDT':
      return /^0x[a-fA-F0-9]{40}$/.test(address);
    case 'DOGE':
      return /^D[5-9A-HJ-NP-U]{33}$/.test(address);
    case 'LTC':
      return /^[LM3][a-km-zA-HJ-NP-Z1-9]{26,33}$/.test(address);
    default:
      return address.length >= 20 && address.length <= 100;
  }
}

// Turnstile verification
export async function verifyTurnstile(token: string, secret: string, ip?: string): Promise<boolean> {
  if (!token) return false;
  
  try {
    const formData = new FormData();
    formData.append('secret', secret);
    formData.append('response', token);
    if (ip) formData.append('remoteip', ip);

    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: formData,
    });

    const result = await response.json() as { success: boolean; 'error-codes'?: string[] };
    return result.success === true;
  } catch (err) {
    console.error('Turnstile verification error:', err);
    return false;
  }
}

// hCaptcha verification (fallback)
export async function verifyHCaptcha(token: string, secret: string): Promise<boolean> {
  if (!token) return false;
  
  try {
    const formData = new FormData();
    formData.append('secret', secret);
    formData.append('response', token);

    const response = await fetch('https://hcaptcha.com/siteverify', {
      method: 'POST',
      body: formData,
    });

    const result = await response.json() as { success: boolean };
    return result.success === true;
  } catch (err) {
    console.error('hCaptcha verification error:', err);
    return false;
  }
}

// Rate limiting helpers
export function getClientIP(request: Request): string {
  // Cloudflare sets these headers
  const cfIP = request.headers.get('CF-Connecting-IP');
  if (cfIP) return cfIP;
  
  const xff = request.headers.get('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim();
  
  const xRealIP = request.headers.get('X-Real-IP');
  if (xRealIP) return xRealIP;
  
  return 'unknown';
}

// Sanitize input
export function sanitizeInput(input: string, maxLength = 255): string {
  return input
    .trim()
    .slice(0, maxLength)
    .replace(/[<>"'&]/g, '');
}

/**
 * FaucetPay reports and accepts integer amounts at eight decimal places for
 * every coin: 1 coin = 100,000,000 units. That is not TRX's native on-chain
 * precision (1 TRX = 1,000,000 sun), so dividing by 1e6 inflates every figure
 * 100x — a 5.8 TRX faucet balance renders as 580 TRX.
 */
export const FAUCETPAY_UNITS_PER_COIN = 100_000_000;

/** Format a FaucetPay integer amount (units) as TRX. */
export function formatTRX(units: number): string {
  if (!Number.isFinite(units)) return 'Unavailable';
  const trx = units / FAUCETPAY_UNITS_PER_COIN;
  return `${trx.toFixed(8).replace(/0+$/, '').replace(/\.$/, '')} TRX`;
}

export function formatSatoshi(units: number): string {
  return formatTRX(units);
}

// Parse reward ranges
export interface RewardRange {
  weight: number;
  min: number;
  max: number;
}

export type RewardsValidationResult =
  | { ok: true; ranges: RewardRange[] }
  | { ok: false; error: string };

const UNSIGNED_INT_RE = /^\d+$/;
const POSITIVE_DECIMAL_RE = /^\d+(?:\.\d+)?$/;

/**
 * Strictly validate Faucet-in-a-BOX `range*weight` reward configs before saving.
 * Rejects reversed `weight*range` segments (where `parseFloat("1-5")` would
 * otherwise return `1`), inverted ranges, zero/negative values, and empty entries.
 */
export function validateRewards(rewardsStr: string): RewardsValidationResult {
  const trimmed = rewardsStr.trim();
  if (!trimmed) {
    return { ok: false, error: 'Rewards must contain at least one range*weight tier (e.g. 1-5*1,10*2,25-50*1).' };
  }

  const parts = trimmed.split(',').map((p) => p.trim());
  const ranges: RewardRange[] = [];

  for (const part of parts) {
    if (!part) {
      return { ok: false, error: 'Rewards contains an empty segment. Use range*weight separated by commas (e.g. 1-5*1,10*2,25-50*1).' };
    }

    const starParts = part.split('*');
    if (starParts.length !== 2) {
      return { ok: false, error: `Invalid reward tier "${part}". Expected range*weight (e.g. 1-5*1,10*2,25-50*1).` };
    }

    const rangeStr = starParts[0].trim();
    const weightStr = starParts[1].trim();
    if (!POSITIVE_DECIMAL_RE.test(weightStr)) {
      return { ok: false, error: `Invalid weight in "${part}". Expected range*weight with a positive numeric weight.` };
    }
    const weight = Number(weightStr);
    if (!Number.isFinite(weight) || weight <= 0) {
      return { ok: false, error: `Weight must be greater than 0 in "${part}".` };
    }

    if (rangeStr.includes('-')) {
      const bounds = rangeStr.split('-').map((b) => b.trim());
      if (bounds.length !== 2 || !UNSIGNED_INT_RE.test(bounds[0]) || !UNSIGNED_INT_RE.test(bounds[1])) {
        return { ok: false, error: `Invalid range in "${part}". Expected min-max*weight with positive integers.` };
      }
      const min = Number(bounds[0]);
      const max = Number(bounds[1]);
      if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 1 || max < min) {
        return { ok: false, error: `Range must have 1 <= min <= max in "${part}".` };
      }
      ranges.push({ weight, min, max });
    } else {
      if (!UNSIGNED_INT_RE.test(rangeStr)) {
        return { ok: false, error: `Invalid amount in "${part}". Expected value*weight with a positive integer.` };
      }
      const value = Number(rangeStr);
      if (!Number.isSafeInteger(value) || value < 1) {
        return { ok: false, error: `Reward amount must be at least 1 in "${part}".` };
      }
      ranges.push({ weight, min: value, max: value });
    }
  }

  return { ok: true, ranges };
}

export function parseRewards(rewardsStr: string): RewardRange[] {
  const rewards: RewardRange[] = [];
  const parts = rewardsStr.split(',').map(p => p.trim());
  
  for (const part of parts) {
    // Faucet-in-a-BOX format is `range*weight`, e.g. `3304-99113*98.95`
    // means "pick from 3304..99113 with weight 98.95".
    const [rangeStr, weightStr] = part.split('*');
    if (!rangeStr || !weightStr) continue;

    const weight = parseFloat(weightStr);
    if (isNaN(weight) || weight <= 0) continue;

    if (rangeStr.includes('-')) {
      const [min, max] = rangeStr.split('-').map(Number);
      if (!isNaN(min) && !isNaN(max)) {
        rewards.push({ weight, min, max });
      }
    } else {
      const value = parseInt(rangeStr);
      if (!isNaN(value)) {
        rewards.push({ weight, min: value, max: value });
      }
    }
  }
  
  return rewards;
}

export function pickReward(ranges: RewardRange[]): number {
  return pickRewardSelection(ranges).amount;
}

export interface RewardSelection {
  range: RewardRange;
  amount: number;
  probability: number;
}

/** Pick one configured tier and an amount within it, retaining the tier metadata. */
export function pickRewardSelection(ranges: RewardRange[], random = Math.random): RewardSelection {
  const totalWeight = ranges.reduce((sum, r) => sum + r.weight, 0);
  if (!ranges.length || totalWeight <= 0) {
    throw new Error('At least one positively weighted reward tier is required');
  }
  const tierRoll = random() * totalWeight;
  
  let cumulative = 0;
  for (const range of ranges) {
    cumulative += range.weight;
    if (tierRoll < cumulative) {
      const amount = range.min === range.max
        ? range.min
        : Math.floor(random() * (range.max - range.min + 1)) + range.min;
      return { range, amount, probability: range.weight / totalWeight };
    }
  }

  // Floating point rounding can put a roll exactly at the upper bound.
  const range = ranges[ranges.length - 1];
  const amount = range.min === range.max
    ? range.min
    : Math.floor(random() * (range.max - range.min + 1)) + range.min;
  return { range, amount, probability: range.weight / totalWeight };
}

// Format rewards for display
export function formatRewardsDisplay(ranges: RewardRange[]): string {
  const totalWeight = ranges.reduce((sum, r) => sum + r.weight, 0);
  return ranges.map(r => {
    const pct = ((r.weight / totalWeight) * 100).toFixed(2);
    if (r.min === r.max) {
      return `${formatTRX(r.min)} (${pct}%)`;
    }
    // Share one TRX suffix across the range instead of repeating it twice.
    return `${formatTRX(r.min).replace(/ TRX$/, '')}–${formatTRX(r.max)} (${pct}%)`;
  }).join(', ');
}
