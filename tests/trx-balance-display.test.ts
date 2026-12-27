import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { formatSatoshi, formatTRX } from '../src/lib/validator.ts';

/**
 * FaucetPay amounts are integers at eight decimals, so a raw value is
 * 100,000,000ths of a coin. Every user-visible surface must convert; printing
 * a raw value shows 577 TRX for a 5.77 TRX balance.
 *
 * This pins the surfaces that were still raw after the display fix: the admin
 * dashboard's Faucet Balance tile and the JSON APIs (which any client, script
 * or third-party dashboard may render directly).
 */

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

test('the conversion is the FaucetPay 8-decimal scale, not TRX sun', () => {
  assert.equal(formatTRX(577_360_650), '5.7736065 TRX');
  assert.equal(formatTRX(12_000), '0.00012 TRX');
  // The old /1e6 bug would have produced these instead.
  assert.notEqual(formatTRX(577_360_650), '577.36065 TRX');
  // formatSatoshi is the legacy alias kept for existing callers.
  assert.equal(formatSatoshi(577_360_650), formatTRX(577_360_650));
});

test('the formatter labels unavailable balances safely', () => {
  assert.equal(formatTRX(Number.NaN), 'Unavailable');
});

test('the admin dashboard formats the faucet balance', () => {
  const admin = read('src/apps/trx/routes/admin.ts');
  // The tile must go through formatTRX; printing data.balance raw showed
  // 577360650 in a card labelled "Faucet Balance".
  const tile = admin.match(/Faucet Balance<\/div>/);
  assert.ok(tile, 'the Faucet Balance tile is gone; update this test');
  assert.match(
    admin,
    /formatTRX\(Number\(data\.balance\)\)/,
    'the admin balance tile prints raw FaucetPay units',
  );
});

test('/api/balance returns a display-ready TRX string beside the raw units', () => {
  const api = read('src/apps/trx/routes/api.ts');
  const block = api.slice(api.indexOf("apiRoutes.get('/balance'"));
  const body = block.slice(0, block.indexOf('});'));
  assert.match(body, /balanceTrx:\s*formatTRX/, 'no formatted companion field');
  // The raw field stays: existing consumers and FaucetPay reconciliation use it.
  assert.match(body, /balance:\s*balance\?\.value/, 'the raw units field was removed');
});

test('/api/stats returns formatted companions for balance and total paid', () => {
  const api = read('src/apps/trx/routes/api.ts');
  const block = api.slice(api.indexOf("apiRoutes.get('/stats'"));
  const body = block.slice(0, block.indexOf('});'));
  assert.match(body, /balanceTrx:\s*formatTRX/, 'balance has no formatted companion');
  assert.match(body, /totalPaidTrx:\s*formatTRX/, 'totalPaid has no formatted companion');
});

test('/api/claims returns only aggregates with a formatted total', () => {
  const api = read('src/apps/trx/routes/api.ts');
  const block = api.slice(api.indexOf("apiRoutes.get('/claims/"));
  const body = block.slice(0, block.indexOf('});'));
  // The endpoint no longer exposes the per-claim timeline (privacy fix in
  // #60); the aggregate total still goes through formatTRX so no raw units
  // are ever printed to a client.
  assert.match(body, /totalRewardTrx:\s*formatTRX/, 'the claims total exposes raw units only');
  assert.doesNotMatch(body, /time:\s*row\.time/, 'per-claim timestamps leaked');
});
