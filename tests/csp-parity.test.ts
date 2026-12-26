import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { STATIC_SECURITY_HEADERS, buildCsp, cspMap } from '../src/lib/csp.ts';

/**
 * CSP has two delivery paths: the Worker middleware (for Worker-answered
 * responses) and Cloudflare's `public/_headers` (for static assets served
 * directly, outside the `run_worker_first` array). They had drifted. This test
 * is the gate: `_headers` must be the exact output of `scripts/gen-headers.js`.
 */

const root = path.resolve(import.meta.dirname, '..');
const headers = readFileSync(path.join(root, 'public', '_headers'), 'utf8');

function parseHeadersFile(text: string): Map<string, Map<string, string>> {
  const blocks = new Map<string, Map<string, string>>();
  let current: Map<string, string> | null = null;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    if (!/^\s/.test(raw)) {
      current = new Map();
      blocks.set(raw.trim(), current);
      continue;
    }
    const idx = raw.indexOf(':');
    assert.ok(idx > 0, `malformed header line: ${raw}`);
    current?.set(raw.slice(0, idx).trim(), raw.slice(idx + 1).trim());
  }
  return blocks;
}

test('_headers carries the canonical CSP', () => {
  const blocks = parseHeadersFile(headers);
  const rootBlock = blocks.get('/*');
  assert.ok(rootBlock, 'missing /* block');
  const headerCsp = rootBlock.get('Content-Security-Policy');
  assert.ok(headerCsp, 'missing Content-Security-Policy');
  assert.deepEqual(cspMap(headerCsp), cspMap(buildCsp()));
});

test('_headers carries every static security header, not just the CSP', () => {
  // Direct-served assets skip securityHeadersMiddleware, so a header dropped
  // from the generated file silently disappears from those responses.
  const rootBlock = parseHeadersFile(headers).get('/*');
  assert.ok(rootBlock, 'missing /* block');
  for (const [name, value] of STATIC_SECURITY_HEADERS) {
    assert.equal(rootBlock.get(name), value, `_headers /* is missing ${name}`);
  }
});

test('_headers is byte-identical to the generator output', async () => {
  // A stale file means someone edited the policy by hand instead of running
  // `npm run gen:headers`, which is exactly how the two copies drifted before.
  // Compare against the generator's output without writing to disk: a test
  // that mutates the working tree races with concurrent runs and leaves a
  // dirty checkout when it fails. Line endings are normalised because a Windows
  // checkout materialises CRLF while the generator always writes LF.
  const { headersFile } = (await import('../scripts/gen-headers.js')) as {
    headersFile: string;
  };
  const normalize = (text: string) => text.replace(/\r\n/g, '\n');
  assert.equal(
    normalize(headersFile),
    normalize(headers),
    'run `npm run gen:headers` and commit the result',
  );
});

test('_headers lines stay under Cloudflare\'s 2000-character limit', () => {
  // Cloudflare rejects an `_headers` line longer than 2000 characters with
  // `Invalid _headers configuration: Line exceeds limit of 2000 characters`
  // at deploy time — not at build time, so `wrangler deploy --dry-run` passes
  // and the failure only surfaces on push. This guard caught a 2345-character
  // CSP line that had already failed a production deploy.
  for (const [index, line] of headers.split(/\r?\n/).entries()) {
    if (!/^\s/.test(line) || !line.trim()) continue;
    assert.ok(
      line.length <= 2000,
      `_headers line ${index + 1} is ${line.length} characters; trim CSP hosts`,
    );
  }
});

test('CSP never widens a directive to a bare wildcard', () => {
  const map = cspMap(buildCsp());
  for (const directive of ['img-src', 'connect-src', 'script-src', 'frame-src', 'style-src']) {
    const sources = (map[directive] ?? '').split(' ').filter(Boolean);
    assert.ok(!sources.includes('*'), `${directive} must not allow *`);
    // `https:` in img-src is an explicit, reviewed decision (avatars, CMS
    // thumbnails). Every other directive must name its hosts.
    if (directive !== 'img-src') {
      assert.ok(!sources.includes('https:'), `${directive} must not allow bare https:`);
    }
  }
});

test('default-src is first and frame-ancestors denies framing', () => {
  const policy = buildCsp();
  assert.ok(policy.startsWith("default-src 'self'"));
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /object-src 'none'/);
  assert.match(policy, /base-uri 'self'/);
});

test('AI policy drops unused third-party hosts but keeps the ad and sign-in hosts', async () => {
  const { buildCsp, cspMap } = await import('../src/lib/csp.ts');
  const ai = cspMap(buildCsp('ai'));
  const shared = cspMap(buildCsp());
  for (const dropped of ['https://files.coinmarketcap.com', 'https://cdn.tailwindcss.com', 'https://cdn.jsdelivr.net', 'https://raw.githubusercontent.com']) {
    assert.ok(!ai['script-src'].includes(dropped) && !ai['connect-src'].includes(dropped) && !ai['style-src']?.includes(dropped), dropped);
  }
  assert.ok(ai['script-src'].includes('https://*.googlesyndication.com'), 'AdSense loader kept');
  assert.ok(ai['script-src'].includes('https://accounts.google.com'), 'Google sign-in kept');
  assert.ok(shared['script-src'].includes('https://cdn.jsdelivr.net'), 'shared default unchanged');
  assert.ok(!ai['script-src'].includes("'unsafe-eval'"), 'AI bundle needs no eval');
  assert.ok(shared['script-src'].includes("'unsafe-eval'"), 'shared default keeps eval for the faucet');
});
