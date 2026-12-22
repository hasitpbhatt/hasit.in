import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Rate limits are for LLM API calls only.
 *
 * Regression this pins: the Worker ran every request through
 * `claimRoutes.use('*', rateLimitMiddleware('trx'))` at 10 requests per minute,
 * and `run_worker_first = true` in wrangler.toml sends static assets through
 * the Worker too. One page load fetches theme.css, brand.css, styles-trx.css,
 * theme.js, interactions.js, memory-game.js, payout-explorer.js and a couple of
 * images, so the tenth same-origin request in a minute got a 429 JSON body
 * instead of the asset. Browsers then render an unstyled, script-less page and
 * AdSense gets no usable inventory — while analytics and ad calls were being
 * blocked by the CSP on top of that.
 *
 * The rule now: a limit may only guard a route that spends shared AI credits
 * (the `v1` gateway, the validator proxy, Quizify chat, Interview /api/llm).
 * Anything serving pages, assets, stats or a claim form must not be throttled.
 */

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

/** Files allowed to call the limiter, with the reason each one may. */
const ALLOWED_LIMITERS = new Map<string, string>([
  ['src/lib/rate-limit.ts', 'the shared limiter itself'],
  ['src/lib/rate-limiter.ts', 'the Durable Object'],
  ['src/apps/validator/index.ts', 'LLM API validator proxy'],
  ['src/apps/quizify/index.ts', 'Quizify chat spends AI credits'],
  ['src/apps/interview/index.ts', 'Interview /api/llm spends AI credits'],
  ['apps/ai/functions/routes/openai.ts', 'the AI gateway'],
  ['apps/ai/functions/routes/validate.ts', 'AI endpoint validation'],
  ['apps/ai/functions/lib/ratelimit.ts', 'gateway state-store limiter'],
]);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...sourceFiles(rel));
    else if (/\.tsx?$/.test(entry.name)) out.push(rel);
  }
  return out;
}

test('only LLM-spending routes call the rate limiter', () => {
  const offenders: string[] = [];
  for (const rel of [...sourceFiles('src'), ...sourceFiles('apps/ai/functions')]) {
    if (ALLOWED_LIMITERS.has(rel)) continue;
    const code = read(rel);
    if (/\blimitRequest\(|\ballowRequest\(/.test(code)) offenders.push(rel);
  }
  assert.deepEqual(offenders, [], 'these files throttle something that does not call a model');
});

test('the faucet claim page and its APIs are not rate limited', () => {
  for (const rel of ['src/apps/trx/routes/claim.ts', 'src/apps/trx/routes/api.ts']) {
    const code = read(rel);
    assert.ok(
      !/rateLimitMiddleware|strictRateLimitMiddleware|limitRequest/.test(code),
      `${rel} still throttles page or asset traffic`,
    );
  }
});

test('the per-app page limiter middleware is gone', () => {
  assert.ok(
    !sourceFiles('src/middleware').includes('src/middleware/rate-limit.ts'),
    'the blanket page limiter is back',
  );
});

test('the static-asset fallthrough can never be throttled', () => {
  // `run_worker_first` sends every asset through src/index.ts. If a limiter is
  // ever reintroduced there, one page load exhausts it again.
  const code = read('src/index.ts');
  assert.ok(
    !/limitRequest|rateLimitMiddleware/.test(code),
    'src/index.ts must not throttle the asset path',
  );
  assert.match(
    read('wrangler.toml'),
    /run_worker_first\s*=\s*true/,
    'this test assumes assets flow through the Worker',
  );
});
