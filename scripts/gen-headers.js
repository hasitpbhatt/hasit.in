/**
 * Generate `public/_headers` from `src/lib/csp.ts`.
 *
 * The Worker middleware is the live policy (`run_worker_first = true`), but
 * Cloudflare's `_headers` file is the safety net for assets served without the
 * Worker. Both must say the same thing, so this module is the only writer of
 * that file, and `tests/csp-parity.test.ts` imports `headersFile` to assert the
 * committed copy matches without touching the working tree.
 *
 * Run with: npm run gen:headers
 */

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const root = path.resolve(import.meta.dirname, '..');
const { CSP_DIRECTIVES, STATIC_SECURITY_HEADERS } = await import(
  pathToFileURL(path.join(root, 'src', 'lib', 'csp.ts')).href
);

// Header names that are safe to send as static headers. CORP/COOP are omitted
// here because they are per-response decisions best left to the Worker; the
// rest are literal values.
const STATIC_NAMES = new Set([
  'Strict-Transport-Security',
  'X-Frame-Options',
  'X-Content-Type-Options',
  'Referrer-Policy',
  'Permissions-Policy',
]);

const csp = CSP_DIRECTIVES.map(([name, values]) =>
  values.length ? `${name} ${values.join(' ')}` : name,
).join('; ');

export const headersFile = [
  '/*',
  `  Content-Security-Policy: ${csp}`,
  ...STATIC_SECURITY_HEADERS.filter(([name]) => STATIC_NAMES.has(name)).map(
    ([name, value]) => `  ${name}: ${value}`,
  ),
  '',
  '/styles.css',
  '  Cache-Control: public, max-age=3600',
  '',
  '/styles-trx.css',
  '  Cache-Control: public, max-age=3600',
  '',
  '/theme.css',
  '  Cache-Control: public, max-age=3600',
  '',
  '/theme.js',
  '  Cache-Control: public, max-age=3600',
  '',
  '/brand.css',
  '  Cache-Control: public, max-age=3600',
  '',
  '/memory-game.js',
  '  Cache-Control: public, max-age=3600',
  '',
  '/interactions.js',
  '  Cache-Control: public, max-age=3600',
  '',
  '/books/*',
  '  Cache-Control: public, max-age=3600',
  '',
].join('\n');

const target = path.join(root, 'public', '_headers');
fs.writeFileSync(target, headersFile);
console.log('public/_headers regenerated from src/lib/csp.ts');
