import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The portfolio's mobile menu.
 *
 * On a phone the open menu rendered as a few links floating over the hero:
 * "Products" and "Contact" at the top, "Built by Hasit" printed across the
 * hero tagline, and the first links nowhere to be seen. Two rules combined
 * to do that:
 *
 *   1. `.nav { transform: translateY(0) }` — a transform other than none
 *      makes .nav the containing block for fixed descendants.
 *   2. The mobile panel sized itself with `bottom: 0` against that
 *      containing block, i.e. against the ~61px nav bar rather than the
 *      viewport, so its centred flex column (several hundred px tall) was
 *      centred on a 61px box: the top links went off-screen, the rest
 *      spilled over the hero, and the panel background only painted the bar.
 *
 * These assertions pin both halves of the fix: no resting transform on .nav,
 * and a panel height that does not depend on the containing block.
 */

const root = path.resolve(import.meta.dirname, '..');
const css = readFileSync(path.join(root, 'public/styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function blockAfter(selector: string, from = 0): string {
  const start = css.indexOf(selector, from);
  assert.notEqual(start, -1, `${selector} not found`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

test('the nav bar carries no resting transform', () => {
  const nav = blockAfter('.nav {');
  assert.doesNotMatch(nav, /transform\s*:/, '.nav must not get a transform other than via .nav-hidden');
  assert.match(blockAfter('.nav-hidden'), /transform:\s*translateY\(-100%\)/);
});

test('the mobile menu panel is sized to the viewport, not its containing block', () => {
  const media = css.indexOf('@media (max-width: 768px)');
  assert.notEqual(media, -1, 'mobile media query not found');
  const panel = blockAfter('.nav-links {', media);
  assert.match(panel, /position:\s*fixed/);
  assert.match(panel, /height:\s*100dvh/);
  assert.doesNotMatch(panel, /bottom\s*:/, 'bottom: 0 would shrink the panel to the nav bar height');
});

test('narrow desktop widths tighten the nav gap instead of crushing the logo against the links', () => {
  const media = css.indexOf('@media (max-width: 1024px)');
  assert.notEqual(media, -1, 'narrow-desktop media query not found');
  assert.match(blockAfter('.nav-links {', media), /gap:\s*1\.25rem/);
});

test('an overflowing mobile menu scrolls instead of clipping its first links', () => {
  const media = css.indexOf('@media (max-width: 768px)');
  const panel = blockAfter('.nav-links {', media);
  assert.match(panel, /overflow-y:\s*auto/);
  // Centred flex overflow cannot be scrolled to; the panel top-aligns and
  // the auto margins centre the column only while it fits.
  assert.match(panel, /justify-content:\s*flex-start/);
  assert.match(css, /\.nav-links > :first-child \{\s*margin-top:\s*auto/);
  assert.match(css, /\.nav-links > :last-child \{\s*margin-bottom:\s*auto/);
});
