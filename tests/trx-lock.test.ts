import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { trx } from '../src/lib/db/trx-queries.ts';

// Runs the production SQL against a real SQLite engine. D1 is SQLite, so the
// statement's atomicity (check-then-insert in one statement) carries over.
function d1(db: DatabaseSync) {
  return {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async run() {
              const info = db.prepare(sql).run(...(args as never[]));
              return { success: true, meta: { changes: Number(info.changes) } };
            },
            async first() {
              return db.prepare(sql).get(...(args as never[])) ?? null;
            },
          };
        },
      };
    },
  } as unknown as D1Database;
}

function freshDb() {
  const db = new DatabaseSync(':memory:');
  // Match production: the legacy table only permits these two kinds.
  db.exec(`CREATE TABLE trx_locks (
    kind TEXT NOT NULL CHECK (kind IN ('ip', 'address')),
    key TEXT NOT NULL, expires_at INTEGER NOT NULL,
    PRIMARY KEY (kind, key))`);
  return db;
}

test('a second claim cannot take a lock that is still held', async () => {
  const db = freshDb();
  const D1 = d1(db);
  assert.equal(await trx.locks.acquire(D1, 'ip', '1.2.3.4'), true, 'first claim gets the lock');
  assert.equal(await trx.locks.acquire(D1, 'ip', '1.2.3.4'), false, 'concurrent claim is refused');
  assert.equal(await trx.locks.acquire(D1, 'ip', '5.6.7.8'), true, 'other IPs are independent');
  assert.equal(await trx.locks.acquire(D1, 'address', '1.2.3.4'), true, 'address and IP locks are separate');
});

test('a released lock can be taken again', async () => {
  const db = freshDb();
  const D1 = d1(db);
  assert.equal(await trx.locks.acquire(D1, 'address', 'TXYZ'), true);
  await trx.locks.release(D1, 'address', 'TXYZ');
  assert.equal(await trx.locks.acquire(D1, 'address', 'TXYZ'), true);
});

test('an expired lock is replaced, so a crashed claim cannot block forever', async () => {
  const db = freshDb();
  const D1 = d1(db);
  assert.equal(await trx.locks.acquire(D1, 'ip', '9.9.9.9', 5), true);
  db.exec(`UPDATE trx_locks SET expires_at = unixepoch() - 1`);
  assert.equal(await trx.locks.acquire(D1, 'ip', '9.9.9.9', 5), true);
});

test('two overlapping claims for one address produce exactly one winner', async () => {
  const db = freshDb();
  const D1 = d1(db);
  const results = await Promise.all([
    trx.locks.acquire(D1, 'address', 'TRACE'),
    trx.locks.acquire(D1, 'address', 'TRACE'),
    trx.locks.acquire(D1, 'address', 'TRACE'),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
});

test('a claim session can be spent once and stays spent', async () => {
  const db = freshDb();
  const D1 = d1(db);
  const csrf = '6f1c2a0e-session-token';
  assert.equal(await trx.locks.acquireSession(D1, csrf, 30), true, 'first use spends the session');
  // The claim route never releases a session lock, so later attempts are refused.
  assert.equal(await trx.locks.acquireSession(D1, csrf, 30), false, 'replay is refused');
  assert.equal(await trx.locks.acquireSession(D1, 'other-session', 30), true, 'other sessions are unaffected');

  const row = db.prepare('SELECT kind, key FROM trx_locks WHERE key = ?').get(`session:${csrf}`) as { kind: string; key: string };
  assert.equal(row.kind, 'ip', 'session locks fit the production CHECK constraint');
  assert.equal(row.key, `session:${csrf}`);
  assert.deepEqual(
    db.prepare('SELECT DISTINCT kind FROM trx_locks ORDER BY kind').all().map((r) => (r as { kind: string }).kind),
    ['ip'],
  );
});
