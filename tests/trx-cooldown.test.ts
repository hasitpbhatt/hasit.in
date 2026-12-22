import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  maximumCooldownMinutes,
  maximumCooldownSeconds,
  remainingCooldownMinutes,
  remainingCooldownSeconds,
} from '../src/lib/trx-cooldown.ts';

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
  assert.equal(maximumCooldownSeconds(90, 45), 90);
  assert.equal(maximumCooldownSeconds(0, 45), 45);
});

test('the page countdown is second-accurate, not rounded up to whole minutes', () => {
  const now = 1_000_000_000_000;
  const lastUsed = now / 1000;
  // 5-minute cooldown, 20s in: 280s left, not the 5 minutes ceil() would give.
  assert.equal(remainingCooldownSeconds(lastUsed, 5, now + 20_000), 280);
  assert.equal(remainingCooldownMinutes(lastUsed, 5, now + 20_000), 5);
  // One second before the end it still reads 1s; at the boundary it is open.
  assert.equal(remainingCooldownSeconds(lastUsed, 5, now + 299_000), 1);
  assert.equal(remainingCooldownSeconds(lastUsed, 5, now + 300_000), 0);
  // Missing / invalid rows are never blocked.
  assert.equal(remainingCooldownSeconds(null, 5, now), 0);
  assert.equal(remainingCooldownSeconds(Number.NaN, 5, now), 0);
  assert.equal(remainingCooldownSeconds(lastUsed, 0, now), 0);
});
