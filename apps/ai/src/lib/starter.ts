/** Mirrors STARTER_CREDITS in apps/ai/functions/lib/central-identity.ts. */
export const STARTER_CREDITS = 100_000
export const STARTER_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * A starter account still holds roughly a starter-sized balance. Spending a few
 * messages must not disqualify them, so this is a floor well below the grant —
 * not an exact match, which used to flip the moment the first credit was spent.
 */
const STARTER_FLOOR_RATIO = 0.1

/**
 * Below this, a chat footer warning is fair. Starter accounts are excluded by
 * `hasStarterCredits` regardless of grant size, so a brand-new account never
 * trips it; existing accounts keep the same 100k headroom they had before.
 */
export const BALANCE_WARNING_THRESHOLD = 100_000

/** True for a fresh account that is still inside its one-time starter window. */
export function hasStarterCredits(
  user: { balance_credits: number; created_at: number },
  now: number = Date.now(),
): boolean {
  return (
    user.balance_credits >= STARTER_CREDITS * STARTER_FLOOR_RATIO &&
    user.created_at <= now &&
    now - user.created_at < STARTER_WINDOW_MS
  )
}

/** Whether the chat footer should nudge toward earning more credits. */
export function requiresBalanceWarning(balance: number, isStarterAccount: boolean): boolean {
  return !isStarterAccount && balance < BALANCE_WARNING_THRESHOLD
}
