import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  parseRewards,
  validateRewards,
  pickReward,
  pickRewardSelection,
  formatRewardsDisplay,
} from '../src/lib/validator.ts';

test('parseRewards reads Faucet-in-a-BOX range*weight format', () => {
  const r = parseRewards('12000-16000*90, 26000-34000*9.5, 120000*0.5');
  assert.equal(r.length, 3);
  assert.deepEqual(r[0], { weight: 90, min: 12000, max: 16000 });
  assert.deepEqual(r[1], { weight: 9.5, min: 26000, max: 34000 });
  assert.deepEqual(r[2], { weight: 0.5, min: 120000, max: 120000 });
});

test('parseRewards handles the legacy VPS seed string', () => {
  const r = parseRewards('3019-90559*98.95, 90559-150932*1, 3018631*0.05');
  assert.deepEqual(r[0], { weight: 98.95, min: 3019, max: 90559 });
  assert.deepEqual(r[2], { weight: 0.05, min: 3018631, max: 3018631 });
});

test('parseRewards skips malformed segments', () => {
  const r = parseRewards('bad, 100-200*5, , 300*0');
  assert.equal(r.length, 1);
  assert.deepEqual(r[0], { weight: 5, min: 100, max: 200 });
});

test('formatRewardsDisplay normalizes weights to percentages', () => {
  // Weights are normalized to sum 100: 90 + 0.5 = 90.5 => 99.45% / 0.55%.
  const display = formatRewardsDisplay(parseRewards('12000-16000*90, 120000*0.5'));
  assert.match(display, /99\.45%/);
  assert.match(display, /0\.55%/);
});

test('pickReward always returns a value inside a picked range', () => {
  const ranges = parseRewards('100-200*90, 1000-2000*10');
  for (let i = 0; i < 500; i += 1) {
    const v = pickReward(ranges);
    const inFirst = v >= 100 && v <= 200;
    const inSecond = v >= 1000 && v <= 2000;
    assert.ok(inFirst || inSecond, `reward ${v} outside all ranges`);
  }
});

test('pickRewardSelection reports the server-selected tier and its normalized chance', () => {
  const ranges = parseRewards('100-200*90, 1000-2000*10');
  const rolls = [0.95, 0.5];
  const selection = pickRewardSelection(ranges, () => rolls.shift() ?? 0);

  assert.equal(selection.range, ranges[1]);
  assert.equal(selection.amount, 1500);
  assert.equal(selection.probability, 0.1);
});

test('pickRewardSelection rejects an empty reward configuration', () => {
  assert.throws(() => pickRewardSelection([]), /positively weighted reward tier/);
});

test('validateRewards accepts valid range*weight configurations', () => {
  const res = validateRewards('1-5*1,10*2,25-50*1');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.deepEqual(res.ranges, [
      { min: 1, max: 5, weight: 1 },
      { min: 10, max: 10, weight: 2 },
      { min: 25, max: 50, weight: 1 },
    ]);
  }

  const decimal = validateRewards('12000-16000*90, 26000-34000*9.5, 120000*0.5');
  assert.equal(decimal.ok, true);
  if (decimal.ok) assert.equal(decimal.ranges.length, 3);
});

test('validateRewards rejects reversed weight*range syntax and malformed tiers', () => {
  // Reversed syntax from the old placeholder: parseFloat('1-5') would silently return 1.
  const reversed = validateRewards('1*1-5,2*10,1*25-50');
  assert.equal(reversed.ok, false);
  if (!reversed.ok) assert.match(reversed.error, /1\*1-5/);

  for (const bad of ['', '   ', '100-200*0', '100-200*-5', '200-100*5', '0*1', '100-200*5,', '100*1*2', '10.5*1', 'abc*1']) {
    const res = validateRewards(bad);
    assert.equal(res.ok, false, `expected "${bad}" to be rejected`);
  }
});

test('TRX admin settings documents range*weight, validates saves, previews tiers, and renders flash', () => {
  const admin = readFileSync(path.resolve(import.meta.dirname, '../src/apps/trx/routes/admin.ts'), 'utf8');
  assert.doesNotMatch(admin, /weight\*min-max/);
  assert.doesNotMatch(admin, /1\*1-5/);
  assert.match(admin, /range\*weight/);
  assert.match(admin, /1-5\*1,10\*2,25-50\*1/);
  assert.match(admin, /validateRewards\(/);
  assert.match(admin, /id="rewards-preview"/);
  assert.match(admin, /renderAdminSettings\(settingsMap,\s*c\.get\('adminCsrf'\)\s*\?\?\s*'',\s*flash\)/);
});
