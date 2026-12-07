import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  appNavItems,
  renderAppMenuItems,
  renderAppSwitcher,
} from '../src/lib/app-nav.ts';
import { resolveAppKey } from '../src/lib/host-routing.ts';
import { AI_CANONICAL_HOST, QUIZ_CANONICAL_HOST } from '../src/lib/host-routing.ts';

/**
 * The app switcher and the site's internal links.
 *
 * Two documents render the switcher (portfolio + TRX) and they had already
 * drifted on labels before this list existed. The other half of this file is
 * about links that point at anchors: `https://hasit.in#progress` was in two
 * apps' headers for months and the portfolio never had an element with that id,
 * so the link silently landed at the top of the page.
 */

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');
const portfolio = read('src/apps/portfolio/index.ts');
const trxTemplates = read('src/apps/trx/routes/templates.ts');

/** Every host the switcher may point at. */
function hostsIn(html: string): string[] {
  return [...html.matchAll(/href="(https:\/\/[^"]+)"/g)].map((m) => m[1]);
}

test('every switcher entry points at a host the router actually serves', () => {
  for (const { label, href } of appNavItems()) {
    const hostname = new URL(href).hostname;
    assert.notEqual(
      resolveAppKey(hostname),
      '',
      `${label} points at ${hostname}, which the Worker does not route`,
    );
  }
});

test('the switcher covers every app and Validate destination in order', () => {
  const items = appNavItems();
  const keys = items.map(({ href }) => resolveAppKey(new URL(href).hostname));
  assert.deepEqual(keys, ['freellm', 'fitness', 'quizify', 'freellm', 'interview', 'trx']);
  assert.equal(items[3].href, 'https://ai.hasit.in/validate');
  assert.equal(new Set(items.map(({ href }) => href)).size, items.length, 'a destination is listed twice');
});

test('labels are unique, short and free of the site-name prefix', () => {
  const items = appNavItems();
  const labels = items.map((i) => i.label);
  assert.equal(new Set(labels).size, labels.length, 'duplicate label in the switcher');
  for (const label of labels) {
    assert.ok(label.length > 0 && label.length <= 20, `"${label}" will not fit the menu`);
  }
  // The old portfolio copy said "Hasit Fitness" where the faucet said "Fitness";
  // the trigger already says whose apps these are, so the prefix is noise.
  assert.ok(!labels.includes('Hasit Fitness'));
});

test('the renderer uses the trx origin it is given, escaped', () => {
  const own = renderAppMenuItems('https://trx2.hasit.in');
  assert.match(own, /href="https:\/\/trx2\.hasit\.in"/);

  // The origin comes from a request header, so it is untrusted at this boundary.
  const nasty = renderAppMenuItems('https://trx.hasit.in"/><script>x</script>');
  assert.ok(!nasty.includes('<script>'), 'host header value was not escaped');
  assert.ok(nasty.includes('&quot;'));
});

test('the dropdown items are decorative-icon links, not an ARIA menu', () => {
  const html = renderAppSwitcher('Apps');
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /aria-haspopup="true"/);
  assert.ok(!html.includes('role="menuitem"'), 'a list of links is not role=menu');
  assert.equal((html.match(/aria-hidden="true"/g) ?? []).length, 6, 'each icon should be hidden');
});

test('both documents render the switcher from the shared module', () => {
  for (const [name, src] of [
    ['portfolio', portfolio],
    ['trx', trxTemplates],
  ] as const) {
    assert.match(src, /renderAppSwitcher\(/, `${name} does not call renderAppSwitcher`);
    assert.ok(
      !src.includes('nav-dropdown-item'),
      `${name} still hand-writes switcher items`,
    );
  }
});

test('every in-page anchor on the portfolio has a target', () => {
  const ids = new Set([...portfolio.matchAll(/id="([a-z-]+)"/g)].map((m) => m[1]));
  for (const [, fragment] of portfolio.matchAll(/href="#([a-z-]+)"/g)) {
    assert.ok(ids.has(fragment), `#${fragment} has no matching id="..."`);
  }
});

test('cross-app links into hasit.in resolve to a real portfolio section', () => {
  const ids = new Set([...portfolio.matchAll(/id="([a-z-]+)"/g)].map((m) => m[1]));
  const offenders: string[] = [];
  for (const rel of [
    'apps/freellm/src/components/AppShell.tsx',
    'apps/fitness/src/components/AppShell.tsx',
  ]) {
    for (const [, fragment] of read(rel).matchAll(/href="https:\/\/hasit\.in#([a-z-]+)"/g)) {
      if (!ids.has(fragment)) offenders.push(`${rel} -> #${fragment}`);
    }
  }
  assert.deepEqual(offenders, [], 'links point at sections the portfolio does not have');
});

test('the #progress target exists, because two apps link to it', () => {
  assert.match(portfolio, /id="progress"/);
  assert.match(read('apps/freellm/src/components/AppShell.tsx'), /hasit\.in#progress/);
  assert.match(read('apps/fitness/src/components/AppShell.tsx'), /hasit\.in#progress/);
});

test('clickable cards are links, not divs with an onclick', () => {
  assert.ok(!/onclick=/.test(portfolio), 'portfolio still uses inline onclick');
  assert.ok(!/window\.open\(/.test(portfolio), 'portfolio still uses window.open');

  const cards = portfolio.match(/class="project-card"/g) ?? [];
  const anchors = portfolio.match(/<a\b[^>]*class="project-card"/g) ?? [];
  assert.equal(cards.length, anchors.length, 'some project-card is not an <a>');
  assert.ok(anchors.length >= 7, `expected at least 7 cards, found ${anchors.length}`);
});

test('no external link opens a new tab without rel', () => {
  const files = [
    'src/apps/portfolio/index.ts',
    'src/apps/trx/routes/templates.ts',
    'src/apps/trx/routes/admin.ts',
    'src/apps/trx/routes/user-page.ts',
  ];
  const offenders: string[] = [];
  for (const rel of files) {
    const src = read(rel);
    // Split on tags so a `rel` on a neighbouring attribute counts only if it is
    // part of the same tag.
    for (const tag of src.match(/<a\b[^>]*>/g) ?? []) {
      if (tag.includes('target="_blank"') && !/rel="[^"]*noopener/.test(tag)) {
        offenders.push(`${rel}: ${tag.slice(0, 80)}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('the portfolio logo points somewhere, not "#"', () => {
  assert.ok(!/nav-logo" href="#"/.test(portfolio));
  assert.match(portfolio, /<a href="#top" class="nav-logo"/);
});

test('the switcher agrees with the canonical hosts the router redirects to', () => {
  // `host-routing.ts` already names the canonical host for the apps that have a
  // legacy alias. Linking to a legacy host means every switcher click pays a
  // 308; linking to a host that is not a subdomain of hasit.in is worse.
  const byLabel = new Map(appNavItems().map((i) => [i.label, new URL(i.href).hostname]));
  assert.equal(byLabel.get('Hasit AI'), AI_CANONICAL_HOST);
  assert.equal(byLabel.get('Quizify'), QUIZ_CANONICAL_HOST);

  for (const { label, href } of appNavItems()) {
    assert.match(
      new URL(href).hostname,
      /^[a-z0-9-]+(\.[a-z0-9-]+)*\.hasit\.in$/,
      `${label} leaves the hasit.in domain`,
    );
    assert.ok(!href.endsWith('/'), `${label} has a trailing slash, which the router treats as a different path`);
  }
});
