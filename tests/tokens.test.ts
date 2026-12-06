import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * Design-token contract.
 *
 * `public/theme.css` is the single source of truth for colour, type, radius,
 * shadow and motion. Apps may add their own layout tokens, but a `var(--x)`
 * with no definition and no fallback silently computes to nothing — that is how
 * the portfolio's ecosystem section lost its background and how Fitness primary
 * buttons lost their label colour. This test makes both impossible.
 */

const root = path.resolve(import.meta.dirname, '..');

function walk(dir: string, out: string[] = [], ext = '.css'): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out, ext);
    else if (entry.endsWith(ext)) out.push(full);
  }
  return out;
}

const CSS_FILES = [
  ...readdirSync(path.join(root, 'public'))
    .filter((f) => f.endsWith('.css'))
    .map((f) => path.join(root, 'public', f)),
  ...readdirSync(path.join(root, 'apps'))
    .filter((app) => app !== 'games')
    .flatMap((app) => {
      const src = path.join(root, 'apps', app, 'src');
      try {
        return walk(src);
      } catch {
        return [];
      }
    }),
];

/**
 * Component code that assigns a custom property through an inline style
 * (`style={{ '--confetti-x': `${dx}px` }}`). Those tokens are real definitions
 * even though they never appear in a stylesheet.
 */
function inlineStyleTokens(): Set<string> {
  const defined = new Set<string>();
  for (const app of readdirSync(path.join(root, 'apps'))) {
    if (app === 'games') continue;
    const src = path.join(root, 'apps', app, 'src');
    let files: string[] = [];
    try {
      files = [...walk(src, [], '.tsx'), ...walk(src, [], '.ts')];
    } catch {
      continue;
    }
    for (const file of files) {
      const code = readFileSync(file, 'utf8');
      for (const match of code.matchAll(/['"](--[a-z0-9-]+)['"]\s*:/g)) defined.add(match[1]);
    }
  }
  return defined;
}

/** Tokens defined anywhere in the stylesheet set or by inline component styles. */
function definedTokens(): Set<string> {
  const defined = inlineStyleTokens();
  for (const file of CSS_FILES) {
    const css = readFileSync(file, 'utf8');
    for (const match of css.matchAll(/(--[a-z0-9-]+)\s*:/g)) defined.add(match[1]);
  }
  return defined;
}

/**
 * `var(--x)` uses with no inline fallback. `var(--x, 12px)` is an explicit
 * decision and is not reported.
 */
function unguardedUses(): Array<{ token: string; file: string; line: number }> {
  const found: Array<{ token: string; file: string; line: number }> = [];
  for (const file of CSS_FILES) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      for (const match of line.matchAll(/var\(\s*(--[a-z0-9-]+)\s*([,)])/g)) {
        if (match[2] === ',') continue; // has a fallback
        found.push({
          token: match[1],
          file: path.relative(root, file).replace(/\\/g, '/'),
          line: index + 1,
        });
      }
    });
  }
  return found;
}

test('every unguarded var(--token) is defined somewhere', () => {
  const defined = definedTokens();
  const missing = unguardedUses().filter((use) => !defined.has(use.token));
  assert.deepEqual(
    missing,
    [],
    `undefined tokens:\n${missing.map((m) => `  ${m.token} at ${m.file}:${m.line}`).join('\n')}`,
  );
});

test('theme.css is the only stylesheet that redefines canonical colour tokens', () => {
  // Quizify's notebook palette used to redeclare --accent, --text-primary and
  // 21 other canonical names with different values, so the app rendered as a
  // different product while sharing a logo. App-specific tokens must be
  // namespaced instead (--note-bg, --notebook-header-height, ...).
  const canonical = new Set([
    '--bg',
    '--surface',
    '--surface-hover',
    '--surface-glass',
    '--nav-bg',
    '--border',
    '--border-strong',
    '--text-primary',
    '--text-secondary',
    '--text-tertiary',
    '--accent',
    '--accent-hover',
    '--accent-pressed',
    '--accent-subtle',
    '--accent-violet',
    '--success',
    '--warning',
    '--danger',
    '--font-ui',
    '--font-mono',
    '--radius',
    '--radius-ui',
    '--radius-badge',
  ]);

  const offenders: Array<{ token: string; file: string }> = [];
  for (const file of CSS_FILES) {
    const rel = path.relative(root, file).replace(/\\/g, '/');
    if (rel === 'public/theme.css') continue;
    // `@media print` blocks deliberately re-point the palette at printer-safe
    // ink (Fitness's meal plan prints on white paper). That is a rendering
    // mode, not a competing design system.
    const css = readFileSync(file, 'utf8').replace(/@media\s+print\s*\{[\s\S]*?\n\}/g, '');
    for (const match of css.matchAll(/(--[a-z0-9-]+)\s*:/g)) {
      if (canonical.has(match[1])) offenders.push({ token: match[1], file: rel });
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `canonical tokens must only be defined in public/theme.css:\n${offenders
      .map((o) => `  ${o.token} in ${o.file}`)
      .join('\n')}`,
  );
});

test('theme.css declares every canonical token', () => {
  const theme = readFileSync(path.join(root, 'public', 'theme.css'), 'utf8');
  const required = [
    '--bg',
    '--surface',
    '--surface-hover',
    '--border',
    '--border-strong',
    '--text-primary',
    '--text-secondary',
    '--text-tertiary',
    '--accent',
    '--accent-hover',
    '--accent-pressed',
    '--accent-subtle',
    '--success',
    '--warning',
    '--danger',
    '--font-ui',
    '--font-mono',
    '--radius',
    '--radius-ui',
    '--transition',
    '--transition-fast',
    '--shadow-md',
  ];
  for (const token of required) {
    assert.match(theme, new RegExp(`${token}\\s*:`), `${token} missing from theme.css`);
  }
});
