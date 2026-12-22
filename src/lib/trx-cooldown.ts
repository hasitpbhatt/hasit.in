/** Remaining minutes until the configured cooldown has elapsed. */
export function remainingCooldownMinutes(
  lastUsedSeconds: number | null | undefined,
  timerMinutes: number,
  nowMs = Date.now(),
): number {
  if (!Number.isFinite(lastUsedSeconds) || !lastUsedSeconds || !Number.isFinite(timerMinutes) || timerMinutes <= 0) {
    return 0;
  }
  const elapsedMs = nowMs - lastUsedSeconds * 1000;
  return Math.max(0, Math.ceil((timerMinutes * 60_000 - elapsedMs) / 60_000));
}

/**
 * Whole seconds until the cooldown has elapsed — what the page countdown needs.
 * Rounding to minutes made a 20-second wait display as 00:01:00 and reload into
 * another wait; ceil keeps the page blocked exactly until the gate opens.
 */
export function remainingCooldownSeconds(
  lastUsedSeconds: number | null | undefined,
  timerMinutes: number,
  nowMs = Date.now(),
): number {
  if (!Number.isFinite(lastUsedSeconds) || !lastUsedSeconds || !Number.isFinite(timerMinutes) || timerMinutes <= 0) {
    return 0;
  }
  const elapsedMs = nowMs - lastUsedSeconds * 1000;
  return Math.max(0, Math.ceil((timerMinutes * 60_000 - elapsedMs) / 1000));
}

/** A caller is blocked while either their IP or address cooldown is active. */
export function maximumCooldownMinutes(ipMinutes: number, addressMinutes: number): number {
  return Math.max(0, ipMinutes, addressMinutes);
}

/** A caller is blocked while whichever cooldown still has seconds left. */
export function maximumCooldownSeconds(ipSeconds: number, addressSeconds: number): number {
  return Math.max(0, ipSeconds, addressSeconds);
}
