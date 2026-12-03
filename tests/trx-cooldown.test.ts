import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maximumCooldownMinutes, remainingCooldownMinutes } from '../src/lib/trx-cooldown.ts';

test('remaining cooldown falls as time elapses instead of returning the configured timer', () => {
  const lastUsed = 1_000_000;
  const now = lastUsed * 1000 + 60_000;
  assert.equal(remainingCooldownMinutes(lastUsed, 480, now), 479);
  assert.equal(remainingCooldownMinutes(lastUsed, 480, now + 60 * 60_000), 419);
});

test('expired, missing, and invalid timestamps do not keep a caller waiting', () => {
  const now = 2_000_000_000_000;
  assert.equal(remainingCooldownMinutes(now / 1000 - 480 * 60, 480, now), 0);
  assert.equal(remainingCooldownMinutes(null, 480, now), 0);
  assert.equal(remainingCooldownMinutes(Number.NaN, 480, now), 0);
});

test('the displayed cooldown is the longer of the IP and address cooldowns', () => {
  assert.equal(maximumCooldownMinutes(12, 47), 47);
  assert.equal(maximumCooldownMinutes(12, 0), 12);
});
