export async function allowRequest(
  db: D1Database,
  secret: string,
  key: string,
  maxRequests: number,
  windowSeconds: number,
): Promise<boolean> {
  if (!Number.isInteger(maxRequests) || maxRequests < 1 || !Number.isInteger(windowSeconds) || windowSeconds < 1) {
    throw new Error('Invalid rate limit configuration')
  }

  const windowMs = windowSeconds * 1000
  const windowStart = Math.floor(Date.now() / windowMs) * windowMs
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', keyMaterial, new TextEncoder().encode(key)))
  const keyHash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')

  await db.prepare('DELETE FROM fitness_rate_limits WHERE window_start < ?').bind(windowStart - windowMs * 2).run()
  const hit = await db
    .prepare(
      `INSERT INTO fitness_rate_limits (key_hash, window_start, hits)
       VALUES (?, ?, 1)
       ON CONFLICT (key_hash, window_start) DO UPDATE SET hits = hits + 1
       WHERE hits < ?
       RETURNING hits`,
    )
    .bind(keyHash, windowStart, maxRequests)
    .first<{ hits: number }>()

  return hit !== null
}
