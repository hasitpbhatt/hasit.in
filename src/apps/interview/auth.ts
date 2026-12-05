/**
 * Interview auth.
 *
 * Two fixed usernames, passwords stored as PBKDF2-SHA256 hashes in D1, and the
 * same ES256 JWT the rest of the site already issues. The standalone Pages app
 * used bcrypt plus a hand-rolled HMAC cookie; both are gone.
 */

import type { Env } from '../../env.ts';
import { signJWT, verifyJWT } from '../../lib/auth/jwt.ts';

export const INTERVIEW_COOKIE = 'interview_session';
export const INTERVIEW_USERS = ['hasit', 'monika'] as const;
export type InterviewUser = (typeof INTERVIEW_USERS)[number];

const SESSION_SECONDS = 30 * 24 * 60 * 60;
const KDF_ITERATIONS = 210_000;
const SALT_BYTES = 16;
const KEY_BYTES = 32;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    KEY_BYTES * 8,
  );
  return new Uint8Array(bits);
}

function equals(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** `pbkdf2$<iterations>$<salt>$<hash>`, all base64 after the iteration count. */
export async function hashPassword(password: string, iterations = KDF_ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(password, salt, iterations);
  return `pbkdf2$${iterations}$${toBase64(salt)}$${toBase64(hash)}`;
}

export async function verifyPasswordHash(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) return false;
  try {
    const salt = fromBase64(parts[2]);
    const expected = fromBase64(parts[3]);
    const actual = await derive(password, salt, iterations);
    return equals(actual, expected);
  } catch {
    return false;
  }
}

export function normalizeInterviewUser(value: unknown): InterviewUser | null {
  const username = String(value ?? '').toLowerCase().trim();
  return (INTERVIEW_USERS as readonly string[]).includes(username) ? (username as InterviewUser) : null;
}

/**
 * Map a verified Google address onto one of the two workspace users.
 *
 * `INTERVIEW_ALLOWED_EMAILS` (comma-separated) narrows the door when set.
 * Either way the address itself must resolve to hasit or monika; strangers
 * who happen to have a Google account are rejected.
 */
export function interviewUserForEmail(
  env: Pick<Env, 'INTERVIEW_ALLOWED_EMAILS'>,
  email: string | undefined,
): InterviewUser | null {
  const normalized = String(email ?? '').toLowerCase().trim();
  if (!normalized.includes('@')) return null;

  const allowlist = (env.INTERVIEW_ALLOWED_EMAILS ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (allowlist.length > 0 && !allowlist.includes(normalized)) return null;

  const local = normalized.split('@')[0].split('+')[0];
  if (local.includes('monika')) return 'monika';
  if (local.includes('hasit')) return 'hasit';
  return null;
}

export async function verifyInterviewPassword(
  env: Pick<Env, 'DB'>,
  username: InterviewUser,
  password: string,
): Promise<boolean> {
  if (!password) return false;
  const row = await env.DB
    .prepare('SELECT password_hash FROM interview_users WHERE username = ?')
    .bind(username)
    .first<{ password_hash: string }>();
  if (!row?.password_hash) return false;
  return verifyPasswordHash(password, row.password_hash);
}

export async function signInterviewSession(env: Env, username: InterviewUser): Promise<string> {
  return signJWT(
    {
      sub: `interview:${username}`,
      email: `${username}@interview.hasit.in`,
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

export async function getInterviewSession(
  request: Request,
  env: Env,
): Promise<{ username: InterviewUser } | null> {
  const cookie = request.headers.get('cookie') ?? '';
  const match = cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${INTERVIEW_COOKIE}=`));
  if (!match) return null;

  const token = decodeURIComponent(match.slice(INTERVIEW_COOKIE.length + 1));
  const payload = await verifyJWT(token, env);
  if (!payload || payload.app !== 'interview' || payload.scope !== 'interview') return null;
  const username = normalizeInterviewUser(payload.name);
  return username ? { username } : null;
}

export function interviewSessionCookie(token: string, environment: string | undefined): string {
  const secure = environment === 'production' ? '; Secure' : '';
  return `${INTERVIEW_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}

export function clearInterviewSessionCookie(environment: string | undefined): string {
  const secure = environment === 'production' ? '; Secure' : '';
  return `${INTERVIEW_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}
