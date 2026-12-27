import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// The TRX route modules use extensionless imports that only resolve under the
// bundler, not Node's native ESM, so we assert the security contract directly
// against the handler source (the same approach trx-balance-display.test.ts
// uses). These checks fail if the leaked fields are reintroduced.
const api = readFileSync(
  path.resolve(import.meta.dirname, '../src/apps/trx/routes/api.ts'),
  'utf8',
);

test('TRX /api/referral no longer leaks referred wallets or lastUsed', () => {
  // The old handler returned the raw referred address and its lastUsed timestamp.
  assert.doesNotMatch(api, /lastUsed:\s*r\.last_used/, 'per-referral lastUsed must be removed');
  assert.doesNotMatch(api, /address:\s*r\.address,/, 'raw referred address must be redacted');
  // Redaction + an aggregate count must be present instead.
  assert.match(api, /redactAddress\(/, 'referred addresses must be redacted');
  assert.match(api, /referredCount/, 'aggregate referred count must be returned');
});

test('TRX /api/claims no longer exposes per-claim timestamps', () => {
  assert.doesNotMatch(api, /time:\s*row\.time/, 'per-claim timestamps must be removed');
  assert.doesNotMatch(api, /claims:\s*claims\.results\.map/, 'per-claim history must be removed');
  assert.match(api, /claimCount/, 'aggregate claim count must be returned');
  assert.match(api, /totalReward/, 'aggregate reward total must be returned');
});
