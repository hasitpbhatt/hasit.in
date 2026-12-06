/**
 * Write the canonical theme head into every static app shell.
 *
 * The Vite apps ship static `index.html` files, so they cannot import
 * `src/lib/theme.ts` the way the server-rendered pages do. Each shell carries a
 * marker pair and this script replaces what is between them with `THEME_HEAD`:
 *
 *   <!-- theme-head:start --> … <!-- theme-head:end -->
 *
 * Run with: npm run gen:theme
 * `tests/theme-head.test.ts` fails if a shell drifts from the source.
 */

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const root = path.resolve(import.meta.dirname, '..');
const { THEME_HEAD } = await import(
  pathToFileURL(path.join(root, 'src', 'lib', 'theme.ts')).href
);

export const START = '<!-- theme-head:start -->';
export const END = '<!-- theme-head:end -->';

export const APP_SHELLS = [
  'apps/freellm/index.html',
  'apps/fitness/index.html',
  'apps/interview/index.html',
  'apps/quizify/index.html',
  'apps/validator/index.html',
];

/** Replace the marked block in `html`. Throws when the markers are missing. */
export function applyThemeHead(html) {
  const start = html.indexOf(START);
  const end = html.indexOf(END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`missing ${START} … ${END} markers`);
  }
  return `${html.slice(0, start + START.length)}\n${THEME_HEAD}\n${html.slice(end)}`;
}

export function readShell(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const rel of APP_SHELLS) {
    const before = readShell(rel);
    const after = applyThemeHead(before);
    if (after !== before) {
      fs.writeFileSync(path.join(root, rel), after);
      console.log(`updated ${rel}`);
    } else {
      console.log(`unchanged ${rel}`);
    }
  }
}
