import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { renderThemeToggle } from '../src/lib/theme.ts';
import { APP_SHELLS, readShell } from '../scripts/gen-theme-head.js';

/**
 * One theme control for the whole suite.
 *
 * `/theme.css` styles `.theme-toggle` and `/theme.js` handles the click through
 * a delegated `[data-theme-toggle]` listener, so every app only has to emit the
 * markup. Four separate copies of that markup exist (three client components
 * and one static document) because the apps are independent npm projects with
 * no shared UI package. This test is what keeps them the same control.
 */

const root = path.resolve(import.meta.dirname, '..');

/** Client-side toggles: [path, label]. */
const TOGGLE_SOURCES = [
  ['apps/freellm/src/components/ThemeToggle.tsx', 'Hasit AI'],
  ['apps/fitness/src/components/ThemeToggle.tsx', 'Fitness'],
  ['apps/quizify/src/features/toolbar/ThemeToggle.tsx', 'Quizify'],
  ['apps/interview/src/App.tsx', 'Interview'],
];

const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

test('the canonical toggle markup has the shared hooks and both icons', () => {
  const markup = renderThemeToggle();
  assert.match(markup, /class="theme-toggle"/);
  assert.match(markup, /data-theme-toggle/);
  assert.match(markup, /icon-sun/);
  assert.match(markup, /icon-moon/);
  assert.match(markup, /aria-label="Toggle colour theme"/);
});

test('every client toggle uses the shared class and data hook', () => {
  for (const [rel, name] of TOGGLE_SOURCES) {
    const src = read(rel);
    assert.match(src, /className="theme-toggle"/, `${name}: missing .theme-toggle`);
    assert.match(src, /data-theme-toggle/, `${name}: missing data-theme-toggle`);
    // Both icons must be present — theme.css swaps them by class.
    assert.match(src, /icon-sun/, `${name}: missing sun icon`);
    assert.match(src, /icon-moon/, `${name}: missing moon icon`);
  }
});

test('the validator document uses the same control', () => {
  const html = readShell('apps/validator/index.html');
  assert.match(html, /class="theme-toggle"/);
  assert.match(html, /data-theme-toggle/);
  assert.match(html, /icon-sun/);
  assert.match(html, /icon-moon/);
});

test('every static shell loads the shared stylesheet before the app bundle', () => {
  // theme.css defines the tokens the app bundle consumes; loading it second
  // means the app's own stylesheet wins on every conflict.
  for (const rel of APP_SHELLS) {
    const html = readShell(rel);
    const themeAt = html.indexOf('/theme.css');
    assert.ok(themeAt !== -1, `${rel}: never links /theme.css`);
    const appCss = html.match(/<link[^>]+href="\/assets\/[^"]+\.css"[^>]*>/);
    if (appCss) {
      assert.ok(
        themeAt < html.indexOf(appCss[0]),
        `${rel}: /theme.css must load before the app stylesheet`,
      );
    }
  }
});

test('no app shell still ships its own theme toggle script', () => {
  // /theme.js is deferred once per document. A second copy, or an app-local
  // click handler on the same button, would toggle twice and appear to do
  // nothing.
  for (const rel of APP_SHELLS) {
    const html = readShell(rel);
    const loads = html.match(/src="\/theme\.js"/g) ?? [];
    assert.equal(loads.length, 1, `${rel}: expected exactly one /theme.js (found ${loads.length})`);
  }
});

test('server-rendered pages use renderThemeToggle, not hand-written markup', () => {
  const pages = [
    'src/apps/portfolio/index.ts',
    'src/apps/trx/routes/templates.ts',
    'src/apps/trx/routes/admin.ts',
    'src/apps/trx/routes/user-page.ts',
    'apps/blog/build.js',
  ];
  for (const rel of pages) {
    const src = read(rel);
    assert.match(src, /renderThemeToggle/, `${rel}: does not use renderThemeToggle`);
    assert.ok(
      !/class="theme-toggle"/.test(src),
      `${rel}: hand-writes .theme-toggle markup instead of calling renderThemeToggle()`,
    );
  }
});
