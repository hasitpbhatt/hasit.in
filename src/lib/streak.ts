/**
 * Daily claim streak rules — pure, no DB.
 *
 * A "day" is a UTC day number. Consecutive claims on successive UTC days grow
 * the streak; a gap resets it to 1. Each streak day adds 5% to the reward,
 * capped at 30% (day 7). This keeps the average payout predictable while giving
 * users a reason to return daily.
 */
const DAY_MS = 86_400_000;
export const STREAK_BONUS_PER_DAY = 0.05;
export const STREAK_MAX_BONUS_DAYS = 6; // day 7 => +30%
export const STREAK_MAX_MULTIPLIER = 1 + STREAK_BONUS_PER_DAY * STREAK_MAX_BONUS_DAYS;

export interface StreakRow {
  streak: number;
  last_claim_day: number;
}

/** UTC day number for a given timestamp. */
export function utcDay(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / DAY_MS);
}

/**
 * Compute the streak that applies to a claim happening now, without mutating.
 * `lastDay === today` means an earlier claim today (daily-limit rule normally
 * prevents this, but stay safe): keep the streak unchanged.
 */
export function computeStreak(
  row: StreakRow | null | undefined,
  nowMs: number = Date.now()
): { streak: number; multiplier: number; day: number } {
  const day = utcDay(nowMs);
  let streak = 1;

  if (row && Number.isFinite(row.last_claim_day) && Number.isFinite(row.streak)) {
    if (row.last_claim_day === day) {
      streak = Math.max(1, row.streak);
    } else if (row.last_claim_day === day - 1) {
      streak = Math.max(1, row.streak) + 1;
    }
    // gap (or future day) => reset to 1
  }

  const bonusDays = Math.min(Math.max(streak - 1, 0), STREAK_MAX_BONUS_DAYS);
  const multiplier = 1 + bonusDays * STREAK_BONUS_PER_DAY;
  return { streak, multiplier, day };
}

export interface StreakDay {
  day: number;
  bonusPct: number;
  state: 'claimed' | 'today' | 'upcoming';
}

export interface StreakLadder {
  days: StreakDay[];
  /** Days already banked (claimed through). */
  claimedDays: number;
  /** Streak value a claim made right now would earn. */
  todayStreak: number;
  /** True when today's claim is already banked. */
  claimedToday: boolean;
  /** Bonus % on the next claim the visitor can make. */
  nextBonusPct: number;
  /** Day number that next claim reaches (1-7). */
  nextDay: number;
  /** True when an existing streak breaks unless they claim before UTC midnight. */
  atRisk: boolean;
  /** Seconds until the streak resets (only when atRisk). */
  secondsToKeepStreak: number | null;
  maxBonusPct: number;
}

/**
 * Describe the 7-day ladder for display. `computeStreak` says what a claim now
 * would earn; this turns that into claimed / today / upcoming steps so the
 * bonus is visible before the visitor claims rather than only after.
 */
export function streakLadder(
  row: StreakRow | null | undefined,
  nowMs: number = Date.now()
): StreakLadder {
  const day = utcDay(nowMs);
  const effective = computeStreak(row, nowMs);
  const claimedToday = Boolean(row && Number.isFinite(row.last_claim_day) && row.last_claim_day === day);

  // A claim now earns `effective.streak`; if today is already banked, that step
  // is done and the next one starts tomorrow.
  const claimedDays = claimedToday ? effective.streak : Math.max(0, effective.streak - 1);
  const nextDay = Math.min(claimedDays + 1, STREAK_MAX_BONUS_DAYS + 1);
  const nextBonusPct = Math.round(
    (Math.min(Math.max(nextDay - 1, 0), STREAK_MAX_BONUS_DAYS)) * STREAK_BONUS_PER_DAY * 100
  );

  const days: StreakDay[] = [];
  for (let d = 1; d <= STREAK_MAX_BONUS_DAYS + 1; d += 1) {
    const bonusPct = Math.round(Math.min(Math.max(d - 1, 0), STREAK_MAX_BONUS_DAYS) * STREAK_BONUS_PER_DAY * 100);
    let state: StreakDay['state'] = 'upcoming';
    if (d <= claimedDays) state = 'claimed';
    else if (!claimedToday && d === effective.streak) state = 'today';
    days.push({ day: d, bonusPct, state });
  }

  // The streak only exists to protect if they claimed on a previous day.
  const atRisk = !claimedToday
    && Boolean(row)
    && Number.isFinite(row!.last_claim_day)
    && row!.last_claim_day === day - 1
    && Number(row!.streak) > 0;
  const secondsToKeepStreak = atRisk ? Math.max(0, Math.floor(((day + 1) * DAY_MS - nowMs) / 1000)) : null;

  return {
    days,
    claimedDays,
    todayStreak: effective.streak,
    claimedToday,
    nextBonusPct,
    nextDay,
    atRisk,
    secondsToKeepStreak,
    maxBonusPct: Math.round(STREAK_MAX_BONUS_DAYS * STREAK_BONUS_PER_DAY * 100),
  };
}

