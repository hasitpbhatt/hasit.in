#!/usr/bin/env node
/**
 * Emit an INSERT for one Interview user with a freshly derived PBKDF2 hash.
 *
 * Passwords are never committed and never stored outside this command's
 * output. The hash format matches src/apps/interview/auth.ts exactly:
 *
 *   pbkdf2$<iterations>$<salt base64>$<hash base64>
 *
 * Usage:
 *   node apps/interview/scripts/seed-users.mjs hasit 'correct horse battery'
 *   node apps/interview/scripts/seed-users.mjs monika '...' --remote
 *
 * Then run the printed SQL, e.g.:
 *   wrangler d1 execute hasit-in --remote --command "<sql>"
 *
 * Re-running replaces the user's password (id is stable).
 */

import { webcrypto } from 'node:crypto';

const ITERATIONS = 210_000;
const KEY_BYTES = 32;
const SALT_BYTES = 16;

const { subtle } = webcrypto;

const [, , usernameArg, password, ...rest] = process.argv;
const username = String(usernameArg ?? '').trim().toLowerCase();
const remote = rest.includes('--remote') || process.argv.includes('--remote');

if (!username || !password) {
  console.error("usage: node apps/interview/scripts/seed-users.mjs <hasit|monika> '<password>' [--remote]");
  process.exit(1);
}
if (username !== 'hasit' && username !== 'monika') {
  console.error('username must be hasit or monika');
  process.exit(1);
}
if (password.length < 10) {
  console.error('password must be at least 10 characters');
  process.exit(1);
}

const salt = webcrypto.getRandomValues(new Uint8Array(SALT_BYTES));
const key = await subtle.importKey(
  'raw',
  new TextEncoder().encode(password),
  'PBKDF2',
  false,
  ['deriveBits'],
);
const bits = await subtle.deriveBits(
  { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
  key,
  KEY_BYTES * 8,
);

const hash = `pbkdf2$${ITERATIONS}$${Buffer.from(salt).toString('base64')}$${Buffer.from(bits).toString('base64')}`;
const id = `u_${username}`;

const sql = `INSERT INTO interview_users (id, username, password_hash, display_name)
VALUES ('${id}', '${username}', '${hash}', '${username}')
ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash;`;

console.log(sql);
console.error(
  remote
    ? 'Apply with: wrangler d1 execute hasit-in --remote --command "<sql>"'
    : 'Apply with: wrangler d1 execute hasit-in --local --command "<sql>"  (add --remote for production)',
);
