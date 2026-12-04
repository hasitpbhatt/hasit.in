/**
 * One call shape for the RateLimiter Durable Object.
 *
 * The DO is the only counter in the system (KV writes were removed for cost
 * reasons — see src/lib/rate-limiter.ts). Every app that limits anything goes
 * through here, so the fail-open policy is decided once instead of per route.
 */

import type { Env } from '../env.ts';
import type { LimitResult } from './rate-limiter.ts';

type LimitEnv = Pick<Env, 'RATE_LIMITER'>;

/**
 * Ask the RateLimiter Durable Object to consume one request.
 *
 * Fails open: a transient DO error must not take the site down, and a window
 * that resets early only lets a handful of extra requests through.
 */
export async function limitRequest(
  env: LimitEnv,
  key: string,
  maxRequests: number,
  windowMs: number,
): Promise<LimitResult> {
  try {
    const stub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName('global'));
    const response = await stub.fetch('https://rate-limiter/consume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, maxRequests, windowMs }),
    });
    if (response.ok) {
      return (await response.json()) as LimitResult;
    }
  } catch {
    // fall through to fail-open
  }
  const reset = Math.floor(Date.now() / 1000) + Math.ceil(windowMs / 1000);
  return { allowed: true, retryAfter: 0, remaining: maxRequests - 1, reset };
}
