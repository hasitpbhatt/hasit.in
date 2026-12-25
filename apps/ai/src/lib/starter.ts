/** Mirrors STARTER_CREDITS in apps/ai/functions/lib/central-identity.ts. */
export const STARTER_CREDITS = 10_000
export const STARTER_WINDOW_MS = 24 * 60 * 60 * 1000

/** True for a fresh account that still has its untouched one-time starter grant. */
export function hasStarterCredits(
  user: { balance_credits: number; created_at: number },
  now: number = Date.now(),
): boolean {
  return (
    user.balance_credits === STARTER_CREDITS &&
    user.created_at <= now &&
    now - user.created_at < STARTER_WINDOW_MS
  )
}
