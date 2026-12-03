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

/** A caller is blocked while either their IP or address cooldown is active. */
export function maximumCooldownMinutes(ipMinutes: number, addressMinutes: number): number {
  return Math.max(0, ipMinutes, addressMinutes);
}
