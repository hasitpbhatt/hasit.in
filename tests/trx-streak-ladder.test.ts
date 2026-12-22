import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { streakLadder, utcDay, STREAK_MAX_MULTIPLIER } from '../src/lib/streak.ts';

const DAY = 86_400_000;
const now = 1_800_000_000_000;
const day = utcDay(now);

const states = (row: Parameters<typeof streakLadder>[0]) =>
  streakLadder(row, now).days.map((d) => d.state);

test('a new visitor sees day 1 marked as today and nothing claimed', () => {
  const ladder = streakLadder(null, now);
  assert.equal(ladder.claimedToday, false);
  assert.equal(ladder.claimedDays, 0);
  assert.equal(ladder.nextBonusPct, 0);
  assert.equal(ladder.atRisk, false);
  assert.equal(ladder.days.length, 7);
  assert.deepEqual(states(null), [
    'today', 'upcoming', 'upcoming', 'upcoming', 'upcoming', 'upcoming', 'upcoming',
  ]);
});

test('a streak from yesterday marks banked days and today as the next step', () => {
  const ladder = streakLadder({ streak: 3, last_claim_day: day - 1 }, now);
  assert.equal(ladder.claimedDays, 3);
  assert.equal(ladder.todayStreak, 4);
  assert.equal(ladder.nextDay, 4);
  assert.equal(ladder.nextBonusPct, 15);
  assert.equal(ladder.atRisk, true);
  assert.deepEqual(states({ streak: 3, last_claim_day: day - 1 }), [
    'claimed', 'claimed', 'claimed', 'today', 'upcoming', 'upcoming', 'upcoming',
  ]);
});

test('a claim already made today has no "today" step left', () => {
  const ladder = streakLadder({ streak: 4, last_claim_day: day }, now);
  assert.equal(ladder.claimedToday, true);
  assert.equal(ladder.claimedDays, 4);
  assert.equal(ladder.nextBonusPct, 20);
  assert.equal(ladder.atRisk, false);
  assert.deepEqual(states({ streak: 4, last_claim_day: day }), [
    'claimed', 'claimed', 'claimed', 'claimed', 'upcoming', 'upcoming', 'upcoming',
  ]);
});

test('a broken streak resets the ladder to day 1 without a risk warning', () => {
  const ladder = streakLadder({ streak: 9, last_claim_day: day - 3 }, now);
  assert.equal(ladder.claimedDays, 0);
  assert.equal(ladder.todayStreak, 1);
  assert.equal(ladder.atRisk, false);
  assert.equal(ladder.days[0].state, 'today');
});

test('streaks past the cap keep every step claimed and stop at the maximum bonus', () => {
  const ladder = streakLadder({ streak: 20, last_claim_day: day - 1 }, now);
  assert.equal(ladder.todayStreak, 21);
  assert.equal(ladder.maxBonusPct, 30);
  assert.equal(ladder.nextBonusPct, 30);
  assert.ok(ladder.days.every((d) => d.state === 'claimed'));
  assert.equal(STREAK_MAX_MULTIPLIER, 1.3);
});

test('the streak deadline counts down to the next UTC midnight', () => {
  const ladder = streakLadder({ streak: 2, last_claim_day: day - 1 }, now);
  assert.equal(ladder.secondsToKeepStreak, Math.floor(((day + 1) * DAY - now) / 1000));
  assert.ok(ladder.secondsToKeepStreak !== null && ladder.secondsToKeepStreak <= 86_400);
  assert.equal(streakLadder(null, now).secondsToKeepStreak, null);
});

test('the ladder template marks state, shows the cap, and never invents activity', () => {
  const template = readFileSync(
    path.resolve(import.meta.dirname, '../src/apps/trx/routes/templates.ts'),
    'utf8',
  );
  assert.match(template, /class="streak-ladder"/);
  assert.match(template, /is-\$\{step\.state\}/);
  assert.match(template, /up to \+\$\{ladder\.maxBonusPct\}%/);
  assert.match(template, /class="streak-countdown trx-countdown"/);
  // The streak deadline must not reload the page and wipe a half-filled form.
  assert.doesNotMatch(template, /streak-countdown trx-countdown" data-seconds="\$\{ladder\.secondsToKeepStreak\}" data-reload/);
  // Activity counts come from the ledger query, not hardcoded copy.
  assert.match(template, /activity\.claims24h/);
  assert.match(template, /activity\.users24h/);
});

test('the cooldown page is a real countdown, not a dead end', () => {
  const template = readFileSync(
    path.resolve(import.meta.dirname, '../src/apps/trx/routes/templates.ts'),
    'utf8',
  );
  assert.match(template, /id="cooldown-clock" data-seconds="\$\{seconds\}" data-reload="true"/);
  assert.match(template, /renderStreakLadder\(data\.ladder\)/);
  assert.match(template, /renderRecentPayouts\(data\.recentPayouts\)/);
});

