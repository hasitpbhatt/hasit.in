import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Rate limits are for LLM API calls only.
 *
 * Regression this pins: the Worker ran every request through
 * `claimRoutes.use('*', rateLimitMiddleware('trx'))` at 10 requests per minute,
 * and wrangler.toml used to route every path through the Worker first, so
 * static assets passed through it too. One page load fetches theme.css,
 * brand.css, styles-trx.css, theme.js, interactions.js, memory-game.js,
 * payout-explorer.js and a couple of images, so the tenth same-origin request
 * in a minute got a 429 JSON body instead of the asset. Browsers then render
 * an unstyled, script-less page and AdSense gets no usable inventory — while
 * analytics and ad calls were being blocked by the CSP on top of that.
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
  ['src/apps/quizify/index.ts', 'Quizify chat spends AI credits'],
  ['src/apps/interview/index.ts', 'Interview /api/llm spends AI credits'],
  ['apps/ai/functions/routes/openai.ts', 'the AI gateway'],
  ['apps/ai/functions/routes/validate.ts', 'AI endpoint validation'],
  ['apps/ai/functions/lib/ratelimit.ts', 'gateway state-store limiter'],
  // Security, not cost: caps password guesses on the admin login (10 per 15 min per IP).
  ['src/apps/trx/routes/admin.ts', 'TRX admin login brute-force cap'],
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
  // Existing root assets are served directly by Cloudflare, but misses, page
  // routes and the private prefixes still pass through src/index.ts. A limiter
  // here would throttle bots and humans alike.
  const code = read('src/index.ts');
  assert.ok(
    !/limitRequest|rateLimitMiddleware/.test(code),
    'src/index.ts must not throttle the asset path',
  );
});

test('run_worker_first keeps the private and SPA-bundle paths behind the Worker', () => {
  // Array form, not `false`: /_spa/** and /assets/** must still invoke the
  // Worker or the isPrivatePath 404 guard and Vite bundle rewrite are bypassed.
  const toml = read('wrangler.toml');
  const line = toml.split(/\r?\n/).find((row) => /^\s*run_worker_first\s*=/.test(row)) ?? '';
  assert.match(line, /^\s*run_worker_first\s*=\s*\[.*"\/_spa\/\*".*\]/, 'run_worker_first must be an array including /_spa/*');
  assert.match(line, /"\/assets\/\*"/, 'Vite bundles under /assets/* need the Worker rewrite');
  assert.match(line, /"\/apps"/, 'the /apps private prefix needs the Worker 404 guard');
  assert.match(line, /"\/robots\.txt"/, 'ai.hasit.in robots.txt lives in public/_spa/ai/ and must beat the root copy');
  assert.match(line, /"\/sitemap\.xml"/, 'ai.hasit.in sitemap.xml lives in public/_spa/ai/ and must beat the root copy');
  assert.doesNotMatch(toml, /^\s*run_worker_first\s*=\s*true\b/m, 'every path must not run the Worker first anymore');
});
