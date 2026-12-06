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
 *    `apps/freellm/`, and a Next.js build directory. None were referenced by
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

test('no scratch test scripts remain in freellm', () => {
  const dir = path.join(root, 'apps/freellm');
  const strays = readdirSync(dir).filter((f) => /^test_.*\.cjs$/.test(f));
  assert.deepEqual(strays, [], 'one-off debug scripts committed as if they were tests');
});

test('every app directory is mounted by the router', () => {
  // A directory under apps/ that no route imports is dead weight that still
  // gets typechecked and linted.
  const mounted = new Set(
    [...read('src/index.ts').matchAll(/from '\.\/apps\/([a-z]+)'/g)].map((m) => m[1]),
  );
  const dirs = readdirSync(path.join(root, 'apps'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  const orphans = dirs.filter((d) => !mounted.has(d));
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
  assert.equal(gates.length, 7, `expected 7 rejected-claim paths, found ${gates.length}`);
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
