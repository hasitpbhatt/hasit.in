import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  TRX_ADMIN_ROBOTS_TAG,
  trxClaimRobotsTag,
  trxPageCanonical,
} from '../src/lib/trx-seo.ts';
import { getLegacyPageRedirect } from '../src/lib/trx-author-pages.ts';
import { renderUserPage } from '../src/lib/trx-page-template.ts';

const read = (rel: string) => readFileSync(path.resolve(import.meta.dirname, rel), 'utf8');

test('the bare claim page is indexable', () => {
  assert.equal(trxClaimRobotsTag(''), null);
});

test('every query-string variant of the claim page is noindex but still followed', () => {
  for (const search of ['?r=TWPnFsyZ1v4AAxoZvtWyhdeGaZPbs8Rn7J', '?address=TT7Z', '?utm_source=x']) {
    assert.equal(trxClaimRobotsTag(search), 'noindex, follow', search);
  }
});

test('the claim route emits the header only for variants and keeps the canonical root', () => {
  const source = read('../src/apps/trx/routes/claim.ts');
  assert.match(source, /const robots = trxClaimRobotsTag\(url\.search\);/);
  assert.match(source, /if \(robots\) headers\.set\('X-Robots-Tag', robots\);/);
});

test('the claim template still declares the root canonical', () => {
  const template = read('../src/apps/trx/routes/templates.ts');
  assert.match(template, /<link rel="canonical" href="https:\/\/\$\{escapeHtml\(data\.trxHost\)\}\/">/);
});

test('legacy ?p= author URLs still redirect to the clean path', () => {
  assert.equal(
    getLegacyPageRedirect(new URL('https://trx.hasit.in/?p=navalravikant')),
    'https://trx.hasit.in/p/navalravikant',
  );
});

test('author page canonical is the clean path regardless of query parameters', () => {
  assert.equal(
    trxPageCanonical('https://trx.hasit.in', 'navalravikant'),
    'https://trx.hasit.in/p/navalravikant',
  );
  assert.equal(
    trxPageCanonical('https://trx.hasit.in/', 'navalravikant'),
    'https://trx.hasit.in/p/navalravikant',
  );
});

test('author pages render a self-referencing canonical and a description', () => {
  const html = renderUserPage({
    title: 'Naval Ravikant',
    content: '<p>body</p>',
    canonical: trxPageCanonical('https://trx.hasit.in', 'navalravikant'),
    description: 'Build useful skills.',
  });

  assert.match(html, /<link rel="canonical" href="https:\/\/trx\.hasit\.in\/p\/navalravikant">/);
  assert.match(html, /<meta name="description" content="Build useful skills\.">/);
});

test('a page without a canonical omits the tag rather than emitting an empty one', () => {
  const html = renderUserPage({ title: 'Admin page', content: 'x' });
  assert.doesNotMatch(html, /rel="canonical"/);
  assert.doesNotMatch(html, /name="description"/);
});

test('admin pages are noindex and nofollow', () => {
  assert.equal(TRX_ADMIN_ROBOTS_TAG, 'noindex, nofollow');
  assert.match(read('../src/apps/trx/routes/admin.ts'), /X-Robots-Tag', TRX_ADMIN_ROBOTS_TAG/);
});

test('robots.txt does not block the variants a noindex tag has to be crawled to see', () => {
  const robots = read('../public/robots.txt');
  assert.doesNotMatch(robots, /^Disallow: \/\?/m);
  assert.doesNotMatch(robots, /^Disallow: \/\*/m);
});
