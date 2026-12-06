import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The page shell: what every server-rendered document owes a visitor.
 *
 * These are the things nobody notices until they need them — a skip link, a
 * `main` landmark — so nothing catches their absence except a test. The
 * portfolio had a skip link pointing at `#main` while the faucet had neither a
 * link nor a landmark, and both were one edit away from a link outliving its
 * target.
 *
 * The faucet page is asserted through its template source rather than by
 * rendering it: the route modules import extensionless relative paths that
 * `node --test` cannot resolve. Within one template literal the order of the
 * interpolations is the order of the output, so ordering assertions on that
 * literal are meaningful.
 */

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

const SERVER_PAGES = [
  ['portfolio', 'src/apps/portfolio/index.ts'],
  ['trx', 'src/apps/trx/routes/templates.ts'],
] as const;

/** The claim page's `<body>` template literal. */
function claimBody(): string {
  const src = read('src/apps/trx/routes/templates.ts');
  const fn = src.indexOf('export function renderClaimPage');
  assert.ok(fn !== -1, 'renderClaimPage not found');
  const start = src.indexOf('<body>', fn);
  const end = src.indexOf('</html>', start);
  assert.ok(start !== -1 && end !== -1, 'claim page body not found');
  return src.slice(start, end);
}

test('every server-rendered document offers a skip link', () => {
  for (const [name, rel] of SERVER_PAGES) {
    const src = read(rel);
    assert.match(src, /class="skip-link"/, `${name}: no skip link`);
    assert.match(src, /href="#main"/, `${name}: skip link does not target #main`);
  }
});

test('every skip link lands on a landmark that exists', () => {
  for (const [name, rel] of SERVER_PAGES) {
    const src = read(rel);
    assert.match(src, /<main\b[^>]*id="main"/, `${name}: no <main id="main"> landmark`);
  }
});

test('the skip link is styled by a stylesheet both documents load', () => {
  // `.skip-link` lives in theme.css. A document that emits the class without
  // loading that file renders a permanently visible link at the top of the page
  // instead of one that appears on focus.
  const themeCss = read('public/theme.css');
  assert.match(themeCss, /\.skip-link\s*\{/);
  assert.match(themeCss, /\.skip-link:focus\s*\{[^}]*top:\s*0/);

  for (const [name, rel] of SERVER_PAGES) {
    assert.match(read(rel), /href="\/theme\.css"/, `${name}: does not load /theme.css`);
  }
});

test('the skip link is the first focusable element on the faucet page', () => {
  const body = claimBody();
  const skipAt = body.indexOf('class="skip-link"');
  assert.ok(skipAt !== -1, 'no skip link in the claim page body');

  for (const later of ['renderNav(', 'renderHeader(', '<main']) {
    const at = body.indexOf(later);
    assert.ok(at !== -1, `expected ${later} in the claim page`);
    assert.ok(skipAt < at, `${later} renders before the skip link`);
  }
  assert.ok(body.indexOf('id="main"') > skipAt, '#main is above the skip link');
});

test('the faucet content is a landmark, not a div', () => {
  const body = claimBody();
  assert.ok(
    !/<div class="container">/.test(body),
    'claim page still wraps its content in a bare div instead of <main>',
  );
  assert.match(body, /<main id="main" class="container">/);
});

test('the portfolio skip link precedes its nav', () => {
  const src = read('src/apps/portfolio/index.ts');
  const skipAt = src.indexOf('class="skip-link"');
  assert.ok(skipAt !== -1);
  assert.ok(skipAt < src.indexOf('class="nav-logo"'), 'nav renders before the skip link');
});
