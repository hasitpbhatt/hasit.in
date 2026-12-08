import { signJWT, verifyJWT, type HasitJWTPayload } from '../lib/auth/jwt';
import { encodeFlash, decodeFlash } from '../lib/flash-cookie';
import type { Env } from '../env';

const CLAIM_SESSION_TTL = 30 * 60; // 30 minutes
const SESSION_COOKIE_NAME = 'claim_session';

/**
 * `Domain=.hasit.in` is required in production so the cookie is shared across
 * subdomains, but browsers reject it on localhost, so it is skipped locally.
 */
function cookieDomain(env?: Env): string {
  return env?.ENVIRONMENT === 'development' ? '' : '; Domain=.hasit.in';
}

interface ClaimSessionData {
  address: string;
  createdAt: number;
  csrf: string;
}

export interface ClaimSession {
  token: string;
  csrf: string;
}

export interface ClaimResultReceipt {
  reward: number;
  tierMin: number;
  tierMax: number;
  tierProbability: number;
  streakMultiplier: number;
  paymentStatus: 'paid';
}

/**
 * A claim session is minted when the claim page is rendered and carries the
 * CSRF token that the POST must echo back.
 *
 * Note: the memory game is client side by design and proves nothing to the
 * server. The bot gates are Turnstile, the rate limit and the claim limits.
 */
export async function createClaimSession(env: Env, address: string): Promise<ClaimSession> {
  const csrf = crypto.randomUUID();

  const token = await signJWT(
    {
      sub: 'claim_session',
      email: '',
      name: '',
      picture: '',
      app: 'trx',
      scope: 'claim',
      address,
      csrf,
    },
    env,
    '30m'
  );

  return { token, csrf };
}

export async function readClaimSession(
  env: Env,
  token: string | undefined
): Promise<ClaimSessionData | null> {
  if (!token) return null;

  const payload = await verifyJWT(token, env);
  if (!payload || payload.sub !== 'claim_session') return null;

  const claims = payload as HasitJWTPayload;
  return {
    address: typeof claims.address === 'string' ? claims.address : '',
    createdAt: typeof claims.iat === 'number' ? claims.iat * 1000 : Date.now(),
    csrf: typeof claims.csrf === 'string' ? claims.csrf : '',
  };
}

/** Sign the post-payout reveal so a visitor cannot forge a paid receipt cookie. */
export async function createClaimResultToken(env: Env, result: ClaimResultReceipt): Promise<string> {
  return signJWT({
    sub: 'claim_result', email: '', name: '', picture: '', app: 'trx', scope: 'claim_result',
    email_verified: false, ...result,
  }, env, '2m');
}

export async function readClaimResultToken(env: Env, token: unknown): Promise<ClaimResultReceipt | null> {
  if (typeof token !== 'string') return null;
  const payload = await verifyJWT(token, env);
  if (!payload || payload.sub !== 'claim_result' || payload.app !== 'trx' || payload.scope !== 'claim_result') return null;
  const result = payload as typeof payload & Record<string, unknown>;
  const fields = [result.reward, result.tierMin, result.tierMax, result.tierProbability, result.streakMultiplier];
  if (!fields.every(value => typeof value === 'number' && Number.isFinite(value))) return null;
  if (Number(result.reward) <= 0 || Number(result.tierMin) <= 0 || Number(result.tierMax) < Number(result.tierMin)) return null;
  if (Number(result.tierProbability) <= 0 || Number(result.tierProbability) > 1 || Number(result.streakMultiplier) < 1) return null;
  if (result.paymentStatus !== 'paid') return null;
  return {
    reward: Number(result.reward),
    tierMin: Number(result.tierMin),
    tierMax: Number(result.tierMax),
    tierProbability: Number(result.tierProbability),
    streakMultiplier: Number(result.streakMultiplier),
    paymentStatus: 'paid',
  };
}

export function clearClaimSession(env?: Env): string {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0${cookieDomain(env)}`;
}

export function setClaimSessionCookie(token: string, env?: Env): string {
  return `${SESSION_COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${CLAIM_SESSION_TTL}${cookieDomain(env)}`;
}

// Admin session
const ADMIN_SESSION_TTL = 8 * 60 * 60; // 8 hours
const ADMIN_COOKIE_NAME = 'admin_session';

export interface AdminSession {
  token: string;
  userId: number;
  csrf: string;
}

/** The token is already known by the caller on the read path. */
export interface AdminSessionData {
  userId: number;
  csrf: string;
}

export async function createAdminSession(env: Env, userId: number): Promise<AdminSession> {
  const csrf = crypto.randomUUID();

  const token = await signJWT(
    {
      sub: 'admin',
      email: '',
      name: '',
      picture: '',
      app: 'admin',
      scope: 'admin',
      userId,
      csrf,
    },
    env,
    '8h'
  );

  return { token, userId, csrf };
}

export async function readAdminSession(
  env: Env,
  token: string | undefined
): Promise<AdminSessionData | null> {
  if (!token) return null;

  const payload = await verifyJWT(token, env);
  if (!payload || payload.sub !== 'admin') return null;

  const claims = payload as HasitJWTPayload;
  return {
    userId: Number(claims.userId ?? 0),
    csrf: typeof claims.csrf === 'string' ? claims.csrf : '',
  };
}

export function clearAdminSession(env?: Env): string {
  return `${ADMIN_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0${cookieDomain(env)}`;
}

export function setAdminSessionCookie(token: string, env?: Env): string {
  return `${ADMIN_COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${ADMIN_SESSION_TTL}${cookieDomain(env)}`;
}

// Flash messages (one-time notifications)
const FLASH_TTL = 60; // 1 minute
const FLASH_COOKIE_NAME = 'flash';

/**
 * Flash cookies carry a base64 payload in a cookie header. The encoding lives in
 * `src/lib/flash-cookie.ts` because `btoa()` alone throws on any character above
 * U+00FF — see the note there.
 */
export function createFlashCookie(
  message: string | { message: string; type?: 'success' | 'error' | 'info'; claimResultToken?: string },
  type: 'success' | 'error' | 'info' = 'info',
  env?: Env
): string {
  const payload = typeof message === 'string' ? { message, type } : message;
  const data = encodeFlash(JSON.stringify(payload));
  return `${FLASH_COOKIE_NAME}=${data}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${FLASH_TTL}${cookieDomain(env)}`;
}

export async function readFlashCookie(env: Env, cookieHeader: string | null): Promise<{ message: string; type: string; claimResult?: ClaimResultReceipt } | null> {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`${FLASH_COOKIE_NAME}=([^;]+)`));
  if (!match) return null;
  try {
    const raw = JSON.parse(decodeFlash(match[1])) as Record<string, unknown>;
    const payload = raw as { message?: unknown; type?: unknown };
    if (typeof payload.message !== 'string' || typeof payload.type !== 'string') return null;
    const claimResult = await readClaimResultToken(env, raw.claimResultToken);
    return {
      message: payload.message,
      type: payload.type,
      ...(claimResult ? { claimResult } : {}),
    };
  } catch {
    return null;
  }
}

export function clearFlashCookie(env?: Env): string {
  return `${FLASH_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0${cookieDomain(env)}`;
}

// CSRF protection
export function generateCSRF(): string {
  return crypto.randomUUID();
}

export function validateCSRF(sessionCSRF: string, formCSRF: string): boolean {
  return sessionCSRF === formCSRF && sessionCSRF.length > 0;
}
