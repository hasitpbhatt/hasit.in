import type { D1Database } from '@cloudflare/workers-types';

import { trx } from './db/trx-queries.ts';
import {
  normalizeTrxRecipient,
  type NormalizedTrxRecipient,
} from './trx-recipient.ts';

const TOKEN_PREFIX = 'r_';
const TOKEN_BODY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface ResolvedTrxReferral {
  recipient: NormalizedTrxRecipient;
  refId: number | null;
  legacy: boolean;
}

export interface CreatedTrxReferral {
  token: string;
  link: string;
}

/** Opaque, URL-safe tokens are distinguishable from legacy TRON addresses. */
export function isTrxReferralToken(input: unknown): input is string {
  return typeof input === 'string'
    && input.startsWith(TOKEN_PREFIX)
    && TOKEN_BODY_PATTERN.test(input.slice(TOKEN_PREFIX.length));
}

/** Only a hash is persisted; the raw token remains in the referral URL. */
export async function hashTrxReferralToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function makeTrxReferralToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const body = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  return `${TOKEN_PREFIX}${body}`;
}

/** Create or find the private referral row for a normalized recipient. */
export async function ensureTrxReferral(
  db: D1Database,
  input: string
): Promise<{ id: number; recipient: NormalizedTrxRecipient }> {
  const recipient = normalizeTrxRecipient(input);
  if (!recipient) throw new Error('Invalid FaucetPay recipient');

  await trx.refs.create(db, recipient.value);
  const row = await trx.refs.getByAddress(db, recipient.value) as { id?: number | string } | null;
  const id = Number(row?.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Could not create referral recipient');
  return { id, recipient };
}

/**
 * Create a new email referral identity and its opaque public link. Email is
 * deliberately not included in either the token or the returned URL.
 */
export async function createTrxReferralLink(
  db: D1Database,
  email: string,
  host: string
): Promise<CreatedTrxReferral> {
  const normalized = normalizeTrxRecipient(email);
  if (!normalized || normalized.kind !== 'email') {
    throw new Error('A valid FaucetPay email is required');
  }
  const referral = await ensureTrxReferral(db, normalized.value);
  const token = makeTrxReferralToken();
  const tokenHash = await hashTrxReferralToken(token);
  await trx.referralTokens.create(db, { tokenHash, refId: referral.id });
  return {
    token,
    link: `https://${host}/?r=${encodeURIComponent(token)}`,
  };
}

/**
 * Resolve a new opaque token or a legacy TRON-address referral link.
 * Raw email addresses are intentionally not accepted in the public `r` field.
 */
export async function resolveTrxReferral(
  db: D1Database,
  input: unknown
): Promise<ResolvedTrxReferral | null> {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  if (!value) return null;

  if (isTrxReferralToken(value)) {
    const tokenRow = await trx.referralTokens.getByHash(db, await hashTrxReferralToken(value)) as { ref_id?: number | string } | null;
    const refId = Number(tokenRow?.ref_id);
    if (!Number.isSafeInteger(refId) || refId <= 0) return null;
    const ref = await trx.refs.getById(db, refId) as { id?: number | string; address?: string } | null;
    const recipient = normalizeTrxRecipient(ref?.address);
    if (!recipient || !ref) return null;
    return { recipient, refId, legacy: false };
  }

  const legacy = normalizeTrxRecipient(value);
  // In particular, do not turn ?r=user@example.com into a public email link.
  if (!legacy || legacy.kind !== 'tron') return null;
  const ref = await trx.refs.getByAddress(db, legacy.value) as { id?: number | string } | null;
  const refId = Number(ref?.id);
  return {
    recipient: legacy,
    refId: Number.isSafeInteger(refId) && refId > 0 ? refId : null,
    legacy: true,
  };
}
