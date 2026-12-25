import type { UserRow } from './types.ts';
import { newId } from './crypto.ts';
import { generateReferralCode } from './validate.ts';

export const STARTER_CREDITS = 100_000;

type CentralIdentity = {
  sub: string;
  email: string;
  name?: string | null;
  picture?: string | null;
  email_verified?: boolean;
};

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function adminEmails(value: string | undefined): Set<string> {
  return new Set((value ?? '').split(',').map(normalizeEmail).filter(Boolean));
}

function usernameFor(email: string): string {
  const local = normalizeEmail(email).split('@')[0] ?? 'user';
  const clean = local.replace(/[^a-z0-9_]/g, '').slice(0, 24) || 'user';
  return `${clean}${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
}

const IDENTITY_SQL = `SELECT u.* FROM freellm_auth_identities i
  JOIN freellm_users u ON u.id = i.user_id
  WHERE i.provider = 'google' AND i.subject = ?`;

const EMAIL_SQL = 'SELECT * FROM freellm_users WHERE lower(email) = lower(?)';

/**
 * `auth.hasit.in` owns Google sign-in. This maps its JWT subject to the
 * Hasit AI account used by credits, usage, and admin roles. Provisioning is
 * idempotent so concurrent first logins cannot create duplicate accounts.
 */
export async function resolveFreellmUser(
  db: D1Database,
  identity: CentralIdentity,
  adminEmail?: string,
): Promise<UserRow> {
  const sub = identity.sub;
  const email = normalizeEmail(identity.email);
  if (!sub || !email) throw new Error('central identity requires sub and email');

  const configuredAdmins = adminEmails(adminEmail);
  const bySubject = await db.prepare(IDENTITY_SQL).bind(sub).first<UserRow>();
  if (bySubject) {
    const verified = await ensureVerifiedEmail(db, bySubject, identity);
    return ensureConfiguredAdmin(db, verified, configuredAdmins);
  }

  const byEmail = await db.prepare(EMAIL_SQL).bind(email).first<UserRow>();
  if (byEmail) {
    await linkIdentity(db, byEmail.id, sub, email, identity.email_verified !== false);
    const verified = await ensureVerifiedEmail(db, byEmail, identity);
    return ensureConfiguredAdmin(db, verified, configuredAdmins);
  }

  const now = Date.now();
  const id = newId();
  const starterCredits = identity.email_verified === false ? 0 : STARTER_CREDITS;
  const user: UserRow = {
    id,
    email,
    username: usernameFor(email),
    display_name: identity.name?.trim() || null,
    avatar_url: identity.picture?.trim() || null,
    password_hash: null,
    referral_code: generateReferralCode(),
    balance_credits: starterCredits,
    role: configuredAdmins.has(email) ? 'admin' : 'user',
    tier: 'free',
    email_verified: identity.email_verified === false ? 0 : 1,
    referred_by: null,
    created_at: now,
    updated_at: now,
  };

  await db.prepare(
    `INSERT OR IGNORE INTO freellm_users (
      id, email, username, display_name, avatar_url, password_hash, referral_code,
      role, tier, email_verified, balance_credits, referred_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    user.id, user.email, user.username, user.display_name, user.avatar_url,
    user.password_hash, user.referral_code, user.role, user.tier, user.email_verified,
    user.balance_credits, user.referred_by, user.created_at, user.updated_at,
  ).run();

  const created = await db.prepare(EMAIL_SQL).bind(email).first<UserRow>();
  const finalUser = created ?? user;
  if (starterCredits > 0 && finalUser.email_verified === 1) {
    // Deterministic ID makes the starter grant idempotent even if two first
    // logins race to provision the same account.
    await db.prepare(
      `INSERT OR IGNORE INTO freellm_credit_ledger (id, user_id, delta, reason, meta, created_at)
       VALUES (?, ?, ?, 'signup_bonus', ?, ?)`,
    ).bind(
      `starter:${finalUser.id}`, finalUser.id, STARTER_CREDITS,
      JSON.stringify({ source: 'starter_credits' }), now,
    ).run();
  }
  await linkIdentity(db, finalUser.id, sub, email, finalUser.email_verified === 1);
  return finalUser;
}

async function ensureVerifiedEmail(
  db: D1Database,
  user: UserRow,
  identity: CentralIdentity,
): Promise<UserRow> {
  if (identity.email_verified === false || user.email_verified === 1) return user;
  const updatedAt = Date.now();
  await db.prepare("UPDATE freellm_users SET email_verified = 1, updated_at = ? WHERE id = ?")
    .bind(updatedAt, user.id).run();
  return { ...user, email_verified: 1, updated_at: updatedAt };
}

async function ensureConfiguredAdmin(
  db: D1Database,
  user: UserRow,
  configuredAdmins: Set<string>,
): Promise<UserRow> {
  if (!configuredAdmins.has(normalizeEmail(user.email)) || user.role === 'admin') return user;

  const updatedAt = Date.now();
  await db.prepare("UPDATE freellm_users SET role = 'admin', updated_at = ? WHERE id = ?")
    .bind(updatedAt, user.id).run();
  return { ...user, role: 'admin', updated_at: updatedAt };
}

async function linkIdentity(
  db: D1Database,
  userId: string,
  sub: string,
  email: string,
  verified: boolean,
): Promise<void> {
  await db.prepare(
    `INSERT OR IGNORE INTO freellm_auth_identities (
      id, user_id, provider, subject, email, email_verified, created_at
    ) VALUES (?, ?, 'google', ?, ?, ?, ?)`,
  ).bind(newId(), userId, sub, email, verified ? 1 : 0, Date.now()).run();
}
