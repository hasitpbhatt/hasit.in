import type { MiddlewareHandler } from 'hono';

import { getClientIP } from '../lib/validator.ts';
import { limitRequest } from '../lib/rate-limit.ts';
import type { Env } from '../env';

interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}

const RATE_LIMITS: Record<string, RateLimitConfig> = {
  trx: { windowMs: 60_000, maxRequests: 10, keyPrefix: 'rl:trx' },        // 10/min for faucet claims
  freellm: { windowMs: 60_000, maxRequests: 30, keyPrefix: 'rl:freellm' }, // 30/min for validations
  blog: { windowMs: 60_000, maxRequests: 60, keyPrefix: 'rl:blog' },
  default: { windowMs: 60_000, maxRequests: 60, keyPrefix: 'rl:default' },
};

type RateLimitedEnv = { Bindings: Env };

export function rateLimitMiddleware(appName: string): MiddlewareHandler<RateLimitedEnv> {
  const config = RATE_LIMITS[appName] ?? RATE_LIMITS.default;

  return async (c, next) => {
    const ip = getClientIP(c.req.raw);
    const key = `${config.keyPrefix}:${ip}`;
    const result = await limitRequest(c.env, key, config.maxRequests, config.windowMs);

    if (!result.allowed) {
      return c.json(
        { error: 'Rate limit exceeded', retryAfter: result.retryAfter },
        429,
        { 'Retry-After': String(result.retryAfter) }
      );
    }

    c.header('X-RateLimit-Limit', String(config.maxRequests));
    c.header('X-RateLimit-Remaining', String(result.remaining));
    c.header('X-RateLimit-Reset', String(result.reset));

    await next();
  };
}

/** Stricter limit for sensitive endpoints (claims, validations). */
export function strictRateLimitMiddleware(
  appName: string,
  maxRequests = 5,
  windowMs = 60_000
): MiddlewareHandler<RateLimitedEnv> {
  return async (c, next) => {
    const ip = getClientIP(c.req.raw);
    const key = `rl:strict:${appName}:${ip}`;
    const result = await limitRequest(c.env, key, maxRequests, windowMs);

    if (!result.allowed) {
      return c.json(
        { error: 'Too many requests', retryAfter: result.retryAfter },
        429,
        { 'Retry-After': String(result.retryAfter) }
      );
    }

    c.header('X-RateLimit-Limit', String(maxRequests));
    c.header('X-RateLimit-Remaining', String(result.remaining));

    await next();
  };
}
