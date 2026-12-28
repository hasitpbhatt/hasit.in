import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Repo hygiene and claim-failure behaviour.
 *
 * Two classes of rot this covers:
 *
 * 1. Dead files. The repo carried a `public/apps/` tree, an `apps/games/` app
 *    that no route mounts, 21 TypeScript-API scratch scripts in
 *    `apps/ai/`, and a Next.js build directory. None were referenced by
 *    any script, route or config, so nothing caught them drifting.
 * 2. A claim failure that replaced the page with JSON. The claim form is a
 *    plain HTML POST, so `c.json({ error })` left the user staring at a JSON
 *    blob with no way back.
 */

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');
const claim = read('src/apps/trx/routes/claim.ts');

test('the stray build and scratch directories are gone', () => {
  for (const rel of ['public/apps', 'apps/games', 'apps/fitness/.next']) {
    assert.ok(!existsSync(path.join(root, rel)), `${rel} is back`);
  }
});

test('no scratch test scripts remain in Hasit AI', () => {
  const dir = path.join(root, 'apps/ai');
  const strays = readdirSync(dir).filter((f) => /^test_.*\.cjs$/.test(f));
  assert.deepEqual(strays, [], 'one-off debug scripts committed as if they were tests');
});

test('every app directory is mounted by the router', () => {
  // Worker app directories must be mounted. The static blog is the intentional
  // exception: it is built and deployed separately as Cloudflare Pages.
  const mounted = new Set(
    [...read('src/index.ts').matchAll(/from '\.\/apps\/([a-z]+)'/g)].map((m) => m[1]),
  );
  const dirs = readdirSync(path.join(root, 'apps'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  const orphans = dirs.filter((d) => d !== 'blog' && !mounted.has(d));
  assert.deepEqual(orphans, [], 'apps/ contains a directory no route mounts');
});

test('a failed claim redirects to the form with a flash instead of returning JSON', () => {
  // Strip comments first: the helper's doc comment explains the old
  // `c.json({ error })` behaviour and must not count as a live call.
  const code = claim.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const jsonErrors = code.match(/c\.json\(\{\s*error/g) ?? [];
  assert.deepEqual(
    jsonErrors.map(() => 'c.json({ error })'),
    [],
    'the claim POST is a plain HTML form; a JSON body replaces the page',
  );

  // Every rejection goes through the one helper, so they cannot drift apart.
  const gates = claim.match(/return flashBack\(c,/g) ?? [];
  // 7 original gates, plus 5 added with the claim lock: two lock-acquisition
  // failures (IP, address), the cooldown and daily-limit re-checks run while
  // the lock is held, and the spent-session check. Update this count when
  // adding a rejection path.
  assert.equal(gates.length, 12, `expected 12 rejected-claim paths, found ${gates.length}`);
});

test('the rejected-claim helper redirects with a flash cookie', () => {
  const helper = claim.slice(claim.indexOf('function flashBack'));
  assert.match(helper, /createFlashCookie\(message, 'error'/);
  assert.match(helper, /Location: '\/'/);

  // 303 See Other, not 400/429: browsers only follow Location on a 3xx, so a 4xx
  // carrying a Location header still renders an empty page — the same dead end
  // as the JSON this replaced. 303 also makes a refresh re-request with GET.
  assert.match(helper, /c\.body\(null, 303,/, 'a browser will not follow a 4xx redirect');
});

test('the faucet page loads the brand stylesheet its header markup depends on', () => {
  const templates = read('src/apps/trx/routes/templates.ts');
  // The lockup uses these classes; without brand.css they match nothing.
  assert.match(templates, /class="brand-lockup"/);
  assert.match(templates, /href="\/brand\.css"/);
  // and it must load before the app stylesheet that may override it
  assert.ok(
    templates.indexOf('/theme.css') < templates.indexOf('/brand.css'),
    'brand.css must follow theme.css',
  );
  assert.ok(
    templates.indexOf('/brand.css') < templates.indexOf('/styles-trx.css'),
    'brand.css must precede the app stylesheet',
  );
});

test('the faucet header does not reference a class no stylesheet defines', () => {
  assert.ok(!read('src/apps/trx/routes/templates.ts').includes('trx-brand-lockup'));
});

test('the portfolio footer year does not depend on JavaScript', () => {
  const src = read('src/apps/portfolio/index.ts');
  assert.ok(!src.includes('id="year"'), 'the year is still an empty span');
  assert.ok(
    !/getElementById\('year'\)/.test(src),
    'dead script still fills a span that no longer exists',
  );
  assert.match(src, /© \$\{new Date\(\)\.getFullYear\(\)\}/);
});

test('a flash message with an em dash is not a 500', async () => {
  // `btoa` only accepts code points below U+0100 and throws otherwise. Four of
  // the seven claim rejection messages contain an em dash, so every expired
  // session and every failed captcha returned 500 instead of the explanation —
  // the failure path crashed while reporting a failure. This is the round-trip
  // the real cookie goes through.
  const { encodeFlash, decodeFlash } = await import('../src/lib/flash-cookie.ts');

  const messages = [
    'Your session expired — reload the page and try again.',
    'Your form expired — reload the page and try again.',
    'Daily claim limit reached — come back tomorrow.',
    'Captcha check failed — please try again.',
    'That is not a valid TRON (TRX) address.',
    'Déjà vu — çà marche ✓',
  ];

  for (const message of messages) {
    const cookie = encodeFlash(JSON.stringify({ message, type: 'error' }));
    const read = JSON.parse(decodeFlash(cookie));
    assert.equal(read.message, message, `flash did not round-trip: ${message}`);
    assert.equal(read.type, 'error');
  }
});

test('a flash message is never base64-ed from a raw string again', () => {
  // Guard the mechanism, not just the current messages: `btoa(JSON.stringify(…))`
  // is the exact shape that throws on an em dash.
  const session = read('src/middleware/session.ts');
  const codec = read('src/lib/flash-cookie.ts');
  assert.ok(
    !/btoa\(JSON\.stringify\(/.test(session),
    'btoa() throws on any character above U+00FF; encode to UTF-8 bytes first',
  );
  assert.match(codec, /new TextEncoder\(\)\.encode\(/, 'flash payload is not UTF-8 encoded');
});

test('migration numeric prefixes are unique', () => {
  // Two files sharing a prefix make scripts/migrate.js ordering ambiguous
  // (it replays the directory lexicographically), and the deploy workflow
  // relies on explicit per-file steps.
  const seen = new Map<string, string>();
  for (const file of readdirSync(path.join(root, 'migrations')).filter((f) => f.endsWith('.sql'))) {
    const prefix = file.match(/^(\d+)/)?.[1];
    assert.ok(prefix, `migration file without a numeric prefix: ${file}`);
    const previous = seen.get(prefix);
    assert.ok(!previous, `duplicate migration prefix ${prefix}: ${previous} and ${file}`);
    seen.set(prefix, file);
  }
});
