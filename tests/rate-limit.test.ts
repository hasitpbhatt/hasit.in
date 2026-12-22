import { test } from 'node:test';
import assert from 'node:assert/strict';

import { limitRequest } from '../src/lib/rate-limit.ts';
import { FixedWindowLimiter, RateLimiter } from '../src/lib/rate-limiter.ts';
import type { Env } from '../src/env.ts';

/**
 * Rate limiting is reserved for LLM API calls: the shared AI gateway, the
 * validator, Quizify chat and Interview /api/llm. Page and asset traffic is
 * never throttled — when `run_worker_first` sent every static file through the
 * claim limiter, one page load exhausted the 10/min budget and later assets
 * came back 429. This test pins the limiter itself; the per-route limits live
 * in their app tests.
 */

/** Minimal fake of the RATE_LIMITER namespace, delegating to a real RateLimiter DO. */
class FakeRateLimiterNamespace {
  private readonly instance = new RateLimiter();

  idFromName(_name: string): string {
    return 'stub-id';
  }

  get(_id: string) {
    const instance = this.instance;
    return {
      fetch(url: string, init?: RequestInit): Promise<Response> {
        return instance.fetch(new Request(url, init));
      },
    };
  }
}

// --- Pure limiter (deterministic clock) ---

test('a fixed window closes after its absolute expiry even under continuous traffic', () => {
  let now = Math.floor(Date.now() / 1000);
  const limiter = new FixedWindowLimiter(() => now);

  for (let i = 0; i < 10; i += 1) {
    assert.equal(limiter.consume('client', 10, 60).allowed, true);
  }
  const blocked = limiter.consume('client', 10, 60);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfter, 60);
  assert.equal(blocked.remaining, 0);

  // Regression: refreshing the window on each hit would never let it close.
  now += 61;
  assert.equal(limiter.consume('client', 10, 60).allowed, true);
});

test('retryAfter is the seconds remaining until the absolute reset', () => {
  let now = 1000;
  const limiter = new FixedWindowLimiter(() => now);
  for (let i = 0; i < 5; i += 1) limiter.consume('client', 5, 60);

  now += 20;
  const result = limiter.consume('client', 5, 60);
  assert.equal(result.allowed, false);
  assert.equal(result.retryAfter, 40);
  assert.equal(result.reset, 1060);
});

test('the limiter keeps separate windows per key', () => {
  const limiter = new FixedWindowLimiter(() => 1000);
  assert.equal(limiter.consume('a', 1, 60).allowed, true);
  assert.equal(limiter.consume('a', 1, 60).allowed, false);
  assert.equal(limiter.consume('b', 1, 60).allowed, true);
});

// --- limitRequest -> DO path ---

test('limitRequest consumes through the DO and reports the remaining budget', async () => {
  const env = { RATE_LIMITER: new FakeRateLimiterNamespace() } as unknown as Env;

  const first = await limitRequest(env, 'rl:test:llm:198.51.100.7', 2, 60_000);
  assert.equal(first.allowed, true);
  assert.equal(first.remaining, 1);

  const second = await limitRequest(env, 'rl:test:llm:198.51.100.7', 2, 60_000);
  assert.equal(second.allowed, true);

  const third = await limitRequest(env, 'rl:test:llm:198.51.100.7', 2, 60_000);
  assert.equal(third.allowed, false);
  assert.ok(third.retryAfter >= 1 && third.retryAfter <= 60);
});

test('the DO rejects invalid input and unsupported methods', async () => {
  const instance = new RateLimiter();
  assert.equal((await instance.fetch(new Request('https://x/', { method: 'GET' }))).status, 405);
  assert.equal(
    (
      await instance.fetch(
        new Request('https://x/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: '', maxRequests: 5, windowMs: 60_000 }),
        })
      )
    ).status,
    400
  );
});
