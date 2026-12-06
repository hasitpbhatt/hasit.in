import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { THEME_COLORS, THEME_HEAD } from '../src/lib/theme.ts';
import { APP_SHELLS, applyThemeHead, readShell } from '../scripts/gen-theme-head.js';

/**
 * One theme bootstrap for the whole suite.
 *
 * Every app used to inline its own copy of the anti-flicker script, with
 * different side effects (some set `data-theme`, some did not), so the "single
 * visual language" claim rested on five scripts staying in step by hand.
 * `scripts/gen-theme-head.js` writes the canonical block into each static
 * shell; this test is what keeps them from drifting.
 */

const root = path.resolve(import.meta.dirname, '..');

test('every app shell carries the canonical theme block', () => {
  for (const rel of APP_SHELLS) {
    const html = readShell(rel);
    assert.match(html, /<!-- theme-head:start -->/, `${rel}: missing start marker`);
    assert.match(html, /<!-- theme-head:end -->/, `${rel}: missing end marker`);
    // Normalise line endings before comparing. A Windows checkout has CRLF but
    // the generator emits LF, so a raw comparison reports every shell as stale
    // on Windows while passing on Linux CI.
    const normalize = (text: string) => text.replace(/\r\n/g, '\n');
    assert.equal(
      normalize(applyThemeHead(html)),
      normalize(html),
      `${rel}: theme block is stale - run \`npm run gen:theme\``,
    );
  }
});

test('no app shell keeps a hand-rolled theme bootstrap', () => {
  for (const rel of APP_SHELLS) {
    const html = readShell(rel);
    const inlineBootstrap = html.match(/localStorage\.getItem\('theme'\)/g) ?? [];
    assert.equal(
      inlineBootstrap.length,
      1,
      `${rel}: expected exactly one theme bootstrap (the generated one), found ${inlineBootstrap.length}`,
    );
  }
});

test('the generated block sets class, attribute and colorScheme', () => {
  // `data-theme` keeps Quizify's notebook stylesheets working, and colorScheme
  // stops the browser painting light form controls into a dark page.
  assert.match(THEME_HEAD, /dark-theme/);
  assert.match(THEME_HEAD, /setAttribute\('data-theme'/);
  assert.match(THEME_HEAD, /colorScheme/);
  assert.match(THEME_HEAD, new RegExp(THEME_COLORS.light));
  assert.match(THEME_HEAD, new RegExp(THEME_COLORS.dark));
});

test('theme colours match the canonical --bg values in theme.css', () => {
  const theme = readFileSync(path.join(root, 'public', 'theme.css'), 'utf8');
  const light = theme.match(/--bg:\s*(#[0-9A-Fa-f]{6})/)?.[1]?.toUpperCase();
  const darkBlock = theme.match(/html\.dark-theme\s*\{[\s\S]*?--bg:\s*(#[0-9A-Fa-f]{6})/);
  const dark = darkBlock?.[1]?.toUpperCase();
  assert.equal(light, THEME_COLORS.light.toUpperCase(), 'light --bg drifted');
  assert.equal(dark, THEME_COLORS.dark.toUpperCase(), 'dark --bg drifted');
});

test('every app shell declares both theme-color variants', () => {
  for (const rel of APP_SHELLS) {
    const html = readShell(rel);
    assert.match(html, /name="theme-color"[^>]*prefers-color-scheme: light/, `${rel}: no light`);
    assert.match(html, /name="theme-color"[^>]*prefers-color-scheme: dark/, `${rel}: no dark`);
  }
});
