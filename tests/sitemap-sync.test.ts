import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

/** Parse the SUBDOMAINS arrays out of both generators without executing them. */
function subdomainMap(rel: string): [string, string[]][] {
  const source = readFileSync(path.join(root, rel), 'utf8');
  const map = new Map<string, string[]>();
  for (const m of source.matchAll(/subdomain:\s*'([^']*)'[^}]*?paths:\s*\[([^\]]*)\]/g)) {
    const paths = m[2]
      .split(',')
      .map((p) => p.trim().replace(/^'|'$/g, ''))
      .filter(Boolean)
      .sort();
    map.set(m[1], paths);
  }
  return [...map.entries()];
}

test('the standalone sitemap generator stays in sync with build-apps.js', () => {
  // build-apps.js runs on every build and is authoritative; generate-sitemap.js
  // is the standalone fallback. They already drifted once (the /validate and
  // /trust AI routes existed only in build-apps.js), so pin the sets together.
  assert.deepEqual(
    subdomainMap('scripts/generate-sitemap.js'),
    subdomainMap('scripts/build-apps.js'),
    'generate-sitemap.js SUBDOMAINS drifted from scripts/build-apps.js',
  );
});
