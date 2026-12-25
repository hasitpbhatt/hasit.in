import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveFreellmUser } from '../apps/ai/functions/lib/central-identity.ts';

type Row = Record<string, unknown>;

function fakeD1(users: Row[] = [], identities: Row[] = []) {
  const userRows = new Map<string, Row>(users.map((row) => [String(row.id), { ...row }]));
  const identityRows = new Map<string, Row>(
    identities.map((row) => [`${row.provider}:${row.subject}`, { ...row }]),
  );
  const ledgerRows = new Map<string, Row>();

  const db = {
    prepare(sql: string) {
      let args: unknown[] = [];
      return {
        bind(...values: unknown[]) {
          args = values;
          return this;
        },
        async first<T>() {
          if (/FROM freellm_auth_identities[\s\S]*JOIN freellm_users/.test(sql)) {
            const identity = identityRows.get(`google:${args[0]}`);
            return (identity ? userRows.get(String(identity.user_id)) : null) as T | null;
          }
          if (/FROM freellm_users WHERE lower\(email\)/.test(sql)) {
            const row = [...userRows.values()].find(
              (user) => String(user.email).toLowerCase() === String(args[0]).toLowerCase(),
            );
            return (row ?? null) as T | null;
          }
          throw new Error(`unexpected SELECT: ${sql}`);
        },
        async run() {
          if (/UPDATE freellm_users SET email_verified = 1/.test(sql)) {
            const row = userRows.get(String(args[1]));
            if (row) {
              row.email_verified = 1;
              row.updated_at = args[0];
            }
            return { success: true };
          }
          if (/UPDATE freellm_users SET role = 'admin'/.test(sql)) {
            const row = userRows.get(String(args[1]));
            if (row) {
              row.role = 'admin';
              row.updated_at = args[0];
            }
            return { success: true };
          }
          if (/INSERT OR IGNORE INTO freellm_users/.test(sql)) {
            const row = {
              id: args[0], email: args[1], username: args[2], display_name: args[3],
              avatar_url: args[4], password_hash: args[5], referral_code: args[6],
              role: args[7], tier: args[8], email_verified: args[9], balance_credits: args[10],
              referred_by: args[11], created_at: args[12], updated_at: args[13],
            };
            if (![...userRows.values()].some((u) => String(u.email).toLowerCase() === String(row.email).toLowerCase())) {
              userRows.set(String(row.id), row);
            }
            return { success: true };
          }
          if (/INSERT OR IGNORE INTO freellm_credit_ledger/.test(sql)) {
            const row = {
              id: args[0], user_id: args[1], delta: args[2], reason: 'signup_bonus',
              meta: args[3], created_at: args[4],
            };
            if (!ledgerRows.has(String(row.id))) ledgerRows.set(String(row.id), row);
            return { success: true };
          }
          if (/INSERT OR IGNORE INTO freellm_auth_identities/.test(sql)) {
            const row = {
              id: args[0], user_id: args[1], provider: 'google', subject: args[2],
              email: args[3], email_verified: args[4], created_at: args[5],
            };
            const key = `${row.provider}:${row.subject}`;
            if (!identityRows.has(key)) identityRows.set(key, row);
            return { success: true };
          }
          throw new Error(`unexpected write: ${sql}`);
        },
      };
    },
  } as unknown as D1Database;
  return { db: db as D1Database, userRows, identityRows, ledgerRows };
}

const jwt = {
  sub: 'google-sub-1',
  email: 'User@Example.com',
  name: 'User Example',
  picture: 'https://example.test/avatar.png',
  email_verified: true,
};

test('central auth maps an existing Google identity to its FreeLLM user', async () => {
  const user = {
    id: 'user-1', email: 'user@example.com', username: 'user', display_name: 'Legacy',
    avatar_url: null, password_hash: null, referral_code: 'abc23456', balance_credits: 10,
    role: 'user', tier: 'free', email_verified: 1, referred_by: null,
    created_at: 1, updated_at: 2,
  };
  const { db, identityRows } = fakeD1([user], [{
    id: 'identity-1', user_id: 'user-1', provider: 'google', subject: jwt.sub,
    email: user.email, email_verified: 1, created_at: 1,
  }]);

  const resolved = await resolveFreellmUser(db, jwt, 'admin@example.com');

  assert.equal(resolved.id, 'user-1');
  assert.equal(resolved.display_name, 'Legacy');
  assert.equal(identityRows.size, 1);
});

test('central auth links an existing FreeLLM user by email', async () => {
  const user = {
    id: 'user-2', email: 'user@example.com', username: 'user', display_name: null,
    avatar_url: null, password_hash: null, referral_code: 'abc23456', balance_credits: 0,
    role: 'user', tier: 'free', email_verified: 0, referred_by: null,
    created_at: 1, updated_at: 2,
  };
  const { db, userRows, identityRows } = fakeD1([user]);

  const resolved = await resolveFreellmUser(db, jwt, 'admin@example.com');

  assert.equal(resolved.id, 'user-2');
  assert.equal(resolved.email_verified, 1, 'Google-verified sign-in refreshes the account flag');
  assert.equal(userRows.get('user-2')?.email_verified, 1);
  assert.equal(userRows.size, 1);
  assert.equal(identityRows.get(`google:${jwt.sub}`)?.user_id, 'user-2');
});

test('central auth refreshes email verification for an existing Google identity', async () => {
  const user = {
    id: 'user-unverified', email: 'user@example.com', username: 'user', display_name: null,
    avatar_url: null, password_hash: null, referral_code: 'abc23456', balance_credits: 0,
    role: 'user', tier: 'free', email_verified: 0, referred_by: null,
    created_at: 1, updated_at: 2,
  };
  const { db, userRows } = fakeD1([user], [{
    id: 'identity-unverified', user_id: 'user-unverified', provider: 'google', subject: jwt.sub,
    email: user.email, email_verified: 1, created_at: 1,
  }]);

  const resolved = await resolveFreellmUser(db, jwt, 'admin@example.com');

  assert.equal(resolved.email_verified, 1);
  assert.equal(userRows.get('user-unverified')?.email_verified, 1);
});

test('central auth provisions a new FreeLLM user with the admin role when configured', async () => {
  const { db, userRows, identityRows, ledgerRows } = fakeD1();
  const adminJwt = { ...jwt, email: 'Admin@Example.com' };

  const resolved = await resolveFreellmUser(db, adminJwt, 'admin@example.com');

  assert.equal(String(resolved.email).toLowerCase(), 'admin@example.com');
  assert.equal(resolved.role, 'admin');
  assert.equal(resolved.email_verified, 1);
  assert.equal(resolved.balance_credits, 100_000);
  assert.equal(ledgerRows.size, 1);
  assert.equal(ledgerRows.values().next().value?.reason, 'signup_bonus');
  assert.equal(ledgerRows.values().next().value?.delta, 100_000);
  assert.match(resolved.username, /^admin[a-z0-9]{8}$/);
  assert.equal(userRows.size, 1);
  assert.equal(identityRows.get(`google:${jwt.sub}`)?.user_id, resolved.id);
});

test('central auth grants starter credits once and does not duplicate the ledger on return visits', async () => {
  const { db, ledgerRows } = fakeD1();

  const first = await resolveFreellmUser(db, jwt, 'admin@example.com');
  const second = await resolveFreellmUser(db, jwt, 'admin@example.com');

  assert.equal(first.balance_credits, 100_000);
  assert.equal(second.balance_credits, 100_000);
  assert.equal(ledgerRows.size, 1);
});

test('central auth upgrades an existing account when its email is configured as admin', async () => {
  const existing = {
    id: 'user-existing-admin', email: 'admin@example.com', username: 'admin', display_name: null,
    avatar_url: null, password_hash: null, referral_code: 'abc23456', balance_credits: 250,
    role: 'user', tier: 'free', email_verified: 1, referred_by: null,
    created_at: 1, updated_at: 2,
  };
  const { db } = fakeD1([existing]);

  const resolved = await resolveFreellmUser(db, { ...jwt, email: 'Admin@Example.com' }, 'admin@example.com');

  assert.equal(resolved.id, existing.id);
  assert.equal(resolved.role, 'admin');
  assert.equal(resolved.balance_credits, 250);
});
