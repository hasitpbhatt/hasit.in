import { isValidTRXAddress } from './validator.ts';

export type TrxRecipientKind = 'email' | 'tron';

export type NormalizedTrxRecipient = {
  value: string;
  kind: TrxRecipientKind;
};

// FaucetPay accepts a registered email as a payout destination. Keep validation
// deliberately conservative: the provider remains the final authority on whether
// the account exists and can receive TRX.
const EMAIL_PATTERN = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function isFaucetPayEmail(input: unknown): boolean {
  if (typeof input !== 'string') return false;
  const value = input.trim();
  if (value.length === 0 || value.length > 254 || value.includes('..')) return false;
  const at = value.lastIndexOf('@');
  if (at <= 0 || at !== value.indexOf('@') || at > 64) return false;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  return !local.startsWith('.') && !local.endsWith('.') && domain.length <= 253 && EMAIL_PATTERN.test(value);
}

/**
 * Return the canonical recipient used by claims and referrals. New claim and
 * referral identities are emails; TRON addresses remain accepted for legacy
 * referral links, historical rows, and explicit admin payouts.
 */
export function normalizeTrxRecipient(input: unknown): NormalizedTrxRecipient | null {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  if (isValidTRXAddress(value)) return { value, kind: 'tron' };
  if (!isFaucetPayEmail(value)) return null;
  return { value: value.toLowerCase(), kind: 'email' };
}

/** Public labels never disclose a complete email local part. */
export function maskTrxRecipient(input: unknown): string {
  if (typeof input !== 'string' || !input.trim()) return 'Recipient unavailable';
  const normalized = normalizeTrxRecipient(input);
  if (!normalized) return 'Recipient unavailable';
  if (normalized.kind === 'tron') return normalized.value;
  const at = normalized.value.lastIndexOf('@');
  const local = normalized.value.slice(0, at);
  const domain = normalized.value.slice(at + 1);
  return `${local.slice(0, 1)}…@${domain}`;
}
