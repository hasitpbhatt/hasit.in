import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AUTHORS, renderAuthorNav } from '../src/lib/quotes.ts';
import {
  getLegacyPageRedirect,
  getTrxAuthorPage,
  renderTrxAuthorPageContent,
} from '../src/lib/trx-author-pages.ts';

test('legacy author query redirects to its canonical page and preserves other query parameters', () => {
  const destination = getLegacyPageRedirect(
    new URL('https://trx.hasit.in/?p=navalravikant&r=address'),
  );
  assert.equal(
    destination,
    'https://trx.hasit.in/p/navalravikant?r=address',
  );
});

test('Naval Ravikant author page renders at the canonical path', () => {
  const page = getTrxAuthorPage('navalravikant');

  assert.ok(page);
  assert.equal(page.title, "Naval Ravikant's Rules for Life");
  const html = renderTrxAuthorPageContent(page);
  assert.match(html, /Wealth Creation/);
  assert.match(html, /Happiness and Mindfulness/);
});

test('every author navigation link has a page', () => {
  for (const { slug } of AUTHORS) {
    assert.ok(getTrxAuthorPage(slug), `missing author page for ${slug}`);
  }
});

test('unknown legacy page slugs are not redirected', () => {
  assert.equal(getLegacyPageRedirect(new URL('https://trx.hasit.in/?p=')), null);
});

test('author navigation links use canonical page paths', () => {
  const html = renderAuthorNav('https://trx.hasit.in/');

  assert.match(html, /https:\/\/trx\.hasit\.in\/p\/navalravikant/);
  assert.doesNotMatch(html, /\?p=/);
});
