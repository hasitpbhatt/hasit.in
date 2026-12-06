import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Typography and spacing.
 *
 * The font stack was declared four different ways — theme.css, the portfolio
 * stylesheet, two Tailwind configs, and the validator's inline config — and the
 * copies had already diverged (the portfolio's had no "Segoe UI"/Roboto, so
 * Windows fell through to a different face there than everywhere else). This
 * suite keeps the stack in one place and keeps spacing on the 4px grid.
 */

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

const SHARED_CSS = ['public/theme.css', 'public/styles.css', 'public/styles-trx.css', 'public/brand.css'];

test('theme.css declares exactly one UI font stack', () => {
  const css = read('public/theme.css');
  const stacks = [...css.matchAll(/--font-ui:\s*([^;]+);/g)];
  assert.equal(stacks.length, 1, 'expected one --font-ui declaration');

  const stack = stacks[0][1];
  for (const face of ['Inter', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'sans-serif']) {
    assert.ok(stack.includes(face), `--font-ui is missing ${face}`);
  }
  // The mono face must stay available: the faucet and the validator both use it.
  assert.match(css, /--font-mono:\s*'JetBrains Mono'/);
});

test('no stylesheet re-declares the font stack by hand', () => {
  // A literal list of font names is a copy of --font-ui. The one allowed form is
  // `var(--font-ui)`.
  const offenders: string[] = [];
  for (const rel of SHARED_CSS) {
    const css = read(rel);
    for (const [, value] of css.matchAll(/font-family:\s*([^;]+);/g)) {
      if (value.includes('var(--font-')) continue;
      if (value.trim() === 'inherit' || value.trim() === 'monospace') continue;
      offenders.push(`${rel}: font-family: ${value.trim().slice(0, 60)}`);
    }
  }
  assert.deepEqual(offenders, [], 'these re-declare the shared stack');
});

test('the apps consume the tokens instead of their own stacks', () => {
  for (const rel of ['apps/freellm/tailwind.config.js', 'apps/fitness/tailwind.config.js']) {
    const src = read(rel);
    const family = src.slice(src.indexOf('fontFamily:'), src.indexOf('fontSize:') === -1 ? undefined : src.indexOf('fontSize:'));
    assert.match(family, /sans:\s*\['var\(--font-ui\)'\]/, `${rel}: sans is not the token`);
    assert.match(family, /mono:\s*\['var\(--font-mono\)'\]/, `${rel}: mono is not the token`);
  }

  const validator = read('apps/validator/index.html');
  assert.match(validator, /sans:\s*\['var\(--font-ui\)'\]/);
  assert.match(validator, /mono:\s*\['var\(--font-mono\)'\]/);
});

test('the spacing scale is declared and used for off-grid values', () => {
  const css = read('public/theme.css');
  for (const step of ['--space-1', '--space-2', '--space-3', '--space-4']) {
    assert.match(css, new RegExp(`${step}:\\s*\\d+px;`), `${step} is not defined`);
  }
});

test('no padding, margin or gap uses an off-grid pixel value', () => {
  // A 4px grid. 1px and 2px are borders and hairlines, not spacing.
  const GRID = new Set([0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80]);

  // Match declarations, not lines: a lot of this CSS is written as
  // `.x { display: flex; gap: 5px; }` on one line, and a line-anchored regex
  // silently skips every one of those.
  const DECL = /(?:^|[;{\s])(padding|margin|gap|row-gap|column-gap|inset|top|left|right|bottom)(?:-[a-z]+)?\s*:\s*([^;{}]+);/g;

  const offenders: string[] = [];
  for (const rel of SHARED_CSS) {
    const css = read(rel).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const match of css.matchAll(DECL)) {
      for (const [, digits] of match[2].matchAll(/(?<![\d.])(\d+)px/g)) {
        const n = Number(digits);
        if (n === 1 || n === 2 || GRID.has(n)) continue;
        offenders.push(`${rel}: ${match[1]} uses ${n}px`);
      }
    }
  }
  assert.deepEqual(offenders, [], 'off-grid spacing');
});


test('the validator document has one h1, and its headings start there', () => {
  const html = read('apps/validator/index.html');
  // Count real opening tags only: the comment above the heading mentions "<h1>"
  // in prose and must not be counted as an element.
  const h1s = html.match(/^\s*<h1[\s>]/gm) ?? [];
  assert.equal(h1s.length, 1, `expected exactly one <h1>, found ${h1s.length}`);

  // The heading must come before any <h2>, or the outline starts mid-page.
  const h1At = html.search(/^\s*<h1[\s>]/m);
  const h2At = html.search(/^\s*<h2[\s>]/m);
  assert.ok(h1At !== -1 && h2At !== -1 && h1At < h2At, '<h2> precedes the <h1>');
  assert.match(html, /<h1[^>]*>[\s\S]{0,400}brand-app">Validator/);
});

test('a heading wrapper does not inherit the browser heading defaults', () => {
  // Without these, the brand renders at 2em/bold because it is inside an <h1>.
  const css = read('public/brand.css');
  const block = css.slice(css.indexOf('.brand-heading'), css.indexOf('.brand-lockup {'));
  assert.match(block, /font-size:\s*inherit/);
  assert.match(block, /font-weight:\s*inherit/);
  assert.match(block, /margin:\s*0/);
});

test('the validator has no flattened punctuation left in its copy', () => {
  const html = read('apps/validator/index.html');
  const lines = html.split('\n');

  // `?` where an em dash belongs, in user-visible text. Real ternaries keep
  // their `?`, so only flag the pattern inside a quoted string.
  const offenders = lines
    .map((line, i) => [i + 1, line] as const)
    .filter(([, line]) => /['"][^'"]* \? [^'"]*['"]/.test(line) && !/:\s/.test(line));

  assert.deepEqual(
    offenders.map(([n, l]) => `${n}: ${l.trim().slice(0, 80)}`),
    [],
    'flattened em dashes in copy',
  );
  // The section comments were box-drawing characters that got mangled.
  assert.ok(!html.includes('??'), 'section comments still contain "??"');
});

test('the validator document is valid UTF-8 with no replacement characters', () => {
  const bytes = readFileSync(path.join(root, 'apps/validator/index.html'));
  const text = bytes.toString('utf8');
  assert.ok(!text.includes('\uFFFD'), 'file contains U+FFFD replacement characters');
  assert.ok(bytes.equals(Buffer.from(text, 'utf8')), 'file is not round-trippable UTF-8');
});
test('the h1 is named by its text, not by an aria-label on the link', () => {
  // The brand link used to carry aria-label="Hasit home". Inside an <h1> that
  // label becomes the heading's accessible name, so a screen reader announced
  // "Hasit home" and dropped the word that says which app this is.
  const html = read('apps/validator/index.html');
  const heading = html.slice(html.search(/^\s*<h1[\s>]/m), html.indexOf('</h1>'));
  assert.ok(!/aria-label=/.test(heading), 'an aria-label overrides the heading text');
  assert.match(heading, /brand-name">Hasit/);
  assert.match(heading, /brand-app">Validator/);
});
