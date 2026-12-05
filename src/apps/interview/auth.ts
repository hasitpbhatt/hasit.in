/**
 * Interview auth.
 *
 * Google-only: the shared `auth.hasit.in` broker verifies the address, this
 * module derives a workspace username and mints the same ES256 session JWT
 * the rest of the site issues.
 */

import type { Env } from '../../env.ts';
import { signJWT, verifyJWT } from '../../lib/auth/jwt.ts';

export const INTERVIEW_COOKIE = 'interview_session';

const SESSION_SECONDS = 30 * 24 * 60 * 60;

/**
 * Derive a stable, display-safe username from a verified Google address.
 *
 * Any Google account is welcome (the AI gateway enforces the token/credit
 * budget). The local part keeps the browser labels readable and does not
 * control what data the app stores.
 */
export function interviewUsernameFromEmail(email: string | undefined): string | null {
  const normalized = String(email ?? '').trim().toLowerCase();
  if (!normalized.includes('@')) return null;

  const local = normalized
    .split('@')[0]
    .split('+')[0]
    .replace(/[^a-z0-9._-]+/g, '.')
    .replace(/\.{2,}/g, '.')
    .replace(/^[._-]+|[._-]+$/g, '');

  return local ? local.slice(0, 64) : null;
}

export async function signInterviewSession(
  env: Env,
  username: string,
  identity: { email?: string; sub?: string } = {},
): Promise<string> {
  return signJWT(
    {
      sub: identity.sub ? `interview:google:${identity.sub}` : `interview:${username}`,
      email: identity.email ?? `${username}@interview.hasit.in`,
      name: username,
      picture: '',
      app: 'interview',
      scope: 'interview',
      email_verified: true,
    },
    env,
    `${SESSION_SECONDS}s`,
  );
}

const SESSION_USERNAME = /^[a-z0-9._-]{1,64}$/;

export async function getInterviewSession(
  request: Request,
  env: Env,
): Promise<{ username: string } | null> {
  const cookie = request.headers.get('cookie') ?? '';
  const match = cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${INTERVIEW_COOKIE}=`));
  if (!match) return null;

  const token = decodeURIComponent(match.slice(INTERVIEW_COOKIE.length + 1));
  const payload = await verifyJWT(token, env);
  if (!payload || payload.app !== 'interview' || payload.scope !== 'interview') return null;
  const username = typeof payload.name === 'string' ? payload.name.trim().toLowerCase() : '';
  return SESSION_USERNAME.test(username) ? { username } : null;
}

export function interviewSessionCookie(token: string, environment: string | undefined): string {
  const secure = environment === 'production' ? '; Secure' : '';
  return `${INTERVIEW_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}

export function clearInterviewSessionCookie(environment: string | undefined): string {
  const secure = environment === 'production' ? '; Secure' : '';
  return `${INTERVIEW_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}
