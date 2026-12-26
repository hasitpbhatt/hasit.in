import type { Env } from '../env';

/**
 * Hasit Points (HP) are a separate, anonymous points wallet. They never replace
 * the TRX payout or the fitness reward-scrip balance.
 *
 * The browser carries a random bearer token in an HttpOnly cookie shared by
 * hasit.in subdomains. Only its SHA-256 hash is stored in D1. The token is not
 * put in URLs, logs, or AI account records.
 */
export const HP_WALLET_COOKIE = 'hasit_hp_wallet';
export const DEFAULT_HP_TRX_UNITS_PER_HP = 10;
export const DEFAULT_HP_AI_CREDITS_PER_HP = 1;

const HP_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
const HP_TOKEN_PATTERN = /^[a-f0-9]{64}$/i;

export type HpEnv = {
  HP_TRX_UNITS_PER_HP?: string;
  HP_AI_CREDITS_PER_HP?: string;
};

export type HpWallet = {
  id: string;
  /** The raw token is returned only so the route can set/refresh the cookie. */
  token: string;
  balanceHp: number;
  isNew: boolean;
};

export type HpCreditResult = {
  wallet: HpWallet;
  hpEarned: number;
  applied: boolean;
};

function positiveInteger(value: string | number | undefined, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Faucet reward units needed to make one HP. Pilot default: 10 units = 1 HP. */
export function hpTrxUnitsPerHp(env?: HpEnv): number {
  return positiveInteger(env?.HP_TRX_UNITS_PER_HP, DEFAULT_HP_TRX_UNITS_PER_HP);
}

/** AI credits received for one HP. Pilot default: 1 HP = 1 AI credit. */
export function hpAiCreditsPerHp(env?: HpEnv): number {
  return positiveInteger(env?.HP_AI_CREDITS_PER_HP, DEFAULT_HP_AI_CREDITS_PER_HP);
}

/** Convert a FaucetPay integer reward to HP without floating-point rounding. */
export function hpForTrxReward(rewardUnits: number, unitsPerHp = DEFAULT_HP_TRX_UNITS_PER_HP): number {
  if (!Number.isSafeInteger(rewardUnits) || rewardUnits <= 0 || !Number.isSafeInteger(unitsPerHp) || unitsPerHp <= 0) {
    return 0;
  }
  // BigInt keeps the quotient exact even at Number.MAX_SAFE_INTEGER. The
  // quotient cannot exceed rewardUnits, so it is safe to convert back.
  return Number(BigInt(rewardUnits) / BigInt(unitsPerHp));
}

/** Return null instead of allowing an unsafe integer into a D1 write. */
export function aiCreditsForHp(hpAmount: number, creditsPerHp = DEFAULT_HP_AI_CREDITS_PER_HP): number | null {
  if (!Number.isSafeInteger(hpAmount) || hpAmount <= 0 || !Number.isSafeInteger(creditsPerHp) || creditsPerHp <= 0) {
    return null;
  }
  const credits = BigInt(hpAmount) * BigInt(creditsPerHp);
  return credits <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(credits) : null;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return toHex(new Uint8Array(digest));
}

function randomToken(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

function cookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return null;
}

function cookieDomain(env?: Env): string {
  // Match the existing claim-session convention: production subdomains share
  // the wallet, while localhost can use a host-only cookie.
  return env?.ENVIRONMENT === 'development' ? '' : '; Domain=.hasit.in';
}

export function setHpWalletCookie(token: string, env?: Env): string {
  return `${HP_WALLET_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${HP_COOKIE_MAX_AGE}${cookieDomain(env)}`;
}

export async function findHpWallet(
  db: D1Database,
  cookieHeader: string | null,
): Promise<HpWallet | null> {
  const token = cookieValue(cookieHeader, HP_WALLET_COOKIE);
  if (!token || !HP_TOKEN_PATTERN.test(token)) return null;
  const row = await db
    .prepare('SELECT id, balance_hp FROM hasit_hp_wallets WHERE token_hash = ?')
    .bind(await hashToken(token))
    .first<{ id: string; balance_hp: number }>();
  if (!row) return null;
  return { id: String(row.id), token, balanceHp: Number(row.balance_hp), isNew: false };
}

/**
 * Find or create the anonymous wallet. A caller that has no valid cookie gets
 * a fresh random token; an attacker-supplied unknown token is never adopted.
 */
export async function ensureHpWallet(
  db: D1Database,
  cookieHeader: string | null,
): Promise<HpWallet> {
  const existing = await findHpWallet(db, cookieHeader);
  if (existing) return existing;

  const token = randomToken();
  const id = crypto.randomUUID();
  const now = Date.now();
  await db
    .prepare(
      `INSERT OR IGNORE INTO hasit_hp_wallets
        (id, token_hash, balance_hp, created_at, updated_at)
       VALUES (?, ?, 0, ?, ?)`,
    )
    .bind(id, await hashToken(token), now, now)
    .run();
  const row = await db
    .prepare('SELECT id, balance_hp FROM hasit_hp_wallets WHERE token_hash = ?')
    .bind(await hashToken(token))
    .first<{ id: string; balance_hp: number }>();
  if (!row) throw new Error('HP wallet could not be created');
  return { id: String(row.id), token, balanceHp: Number(row.balance_hp), isNew: true };
}

/**
 * Apply one positive HP credit exactly once. `ref` is a stable operation ID,
 * not user-provided payment data. The ledger row's applied_at flag is the
 * durable retry guard; operation_guard proves the balance update happened
 * before the ledger is marked applied. D1 batch rollback covers the other
 * failure cases.
 */
export async function creditHpWallet(
  db: D1Database,
  cookieHeader: string | null,
  input: { amount: number; reason: 'trx_claim' | 'fitness_reward' | 'adjustment'; ref: string; meta?: Record<string, unknown> },
): Promise<HpCreditResult> {
  const wallet = await ensureHpWallet(db, cookieHeader);
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0 || !input.ref || input.ref.length > 200) {
    return { wallet, hpEarned: 0, applied: false };
  }

  const ref = input.ref;
  const existing = await db
    .prepare('SELECT wallet_id, applied_at, delta, reason FROM hasit_hp_ledger WHERE ref = ?')
    .bind(ref)
    .first<{ wallet_id: string; applied_at: number | null; delta: number; reason: string }>();
  if (existing?.applied_at != null) return { wallet, hpEarned: 0, applied: false };
  // A pending reference is a recovery path only when it describes this exact
  // operation. Never add a different amount to an existing ledger row.
  if (existing && (
    existing.wallet_id !== wallet.id
    || Number(existing.delta) !== input.amount
    || existing.reason !== input.reason
  )) return { wallet, hpEarned: 0, applied: false };

  const ledgerId = `hp:${ref}`;
  const now = Date.now();
  const results = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO hasit_hp_ledger
          (id, wallet_id, delta, reason, ref, meta, applied_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .bind(ledgerId, wallet.id, input.amount, input.reason, ref, JSON.stringify(input.meta ?? {}), now),
    db
      .prepare(
        `UPDATE hasit_hp_wallets
            SET balance_hp = balance_hp + ?, operation_guard = ?, updated_at = ?
          WHERE id = ? AND EXISTS (
            SELECT 1 FROM hasit_hp_ledger
             WHERE id = ? AND wallet_id = ? AND ref = ? AND applied_at IS NULL
          )`,
      )
      .bind(input.amount, ledgerId, now, wallet.id, ledgerId, wallet.id, ref),
    db
      .prepare(
        `UPDATE hasit_hp_ledger SET applied_at = ?
          WHERE id = ? AND applied_at IS NULL AND EXISTS (
            SELECT 1 FROM hasit_hp_wallets WHERE id = ? AND operation_guard = ?
          ) AND EXISTS (
            SELECT 1 FROM hasit_hp_ledger WHERE id = ? AND wallet_id = ?
          )`,
      )
      .bind(now, ledgerId, wallet.id, ledgerId, ledgerId, wallet.id),
  ]) as unknown as Array<{ meta?: { changes?: number } }>;

  const applied = (results[1]?.meta?.changes ?? 0) > 0;
  return {
    wallet,
    hpEarned: applied ? input.amount : 0,
    applied,
  };
}

/** Award HP only after the existing FaucetPay payout has succeeded. */
export async function recordTrxHpClaim(
  db: D1Database,
  cookieHeader: string | null,
  rewardUnits: number,
  claimReference: string,
  env?: Env,
  payout?: { id?: string | number },
): Promise<HpCreditResult> {
  const amount = hpForTrxReward(rewardUnits, hpTrxUnitsPerHp(env));
  if (amount <= 0) {
    const wallet = await ensureHpWallet(db, cookieHeader);
    return { wallet, hpEarned: 0, applied: false };
  }
  return creditHpWallet(db, cookieHeader, {
    amount,
    reason: 'trx_claim',
    ref: `trx_claim:${claimReference}`,
    meta: {
      source: 'trx_faucet',
      reward_units: rewardUnits,
      ...(payout?.id !== undefined ? { payout_id: String(payout.id) } : {}),
    },
  });
}
