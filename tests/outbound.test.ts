import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  checkTarget,
  isPrivateHost,
  openPublicUrl,
  parseAllowedHosts,
  readCapped,
} from '../src/lib/outbound.ts';

test('isPrivateHost blocks loopback, private, link-local, and metadata space', () => {
  for (const host of [
    'localhost',
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12::1',
    '::ffff:127.0.0.1',
    'metadata.google.internal',
    'db.internal',
    'printer.local',
    'box.lan',
  ]) {
    assert.equal(isPrivateHost(host), true, `${host} should be blocked`);
  }
});

test('isPrivateHost leaves public addresses alone', () => {
  for (const host of ['example.com', '8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) {
    assert.equal(isPrivateHost(host), false, `${host} should be allowed`);
  }
});

test('isPrivateHost blocks trailing-dot FQDN variants', () => {
  for (const host of [
    'localhost.',
    'localhost....',
    'metadata.google.internal.',
    '127.0.0.1.',
    'db.internal.',
    '::1.',
  ]) {
    assert.equal(isPrivateHost(host), true, `${host} should be blocked`);
  }
});

test('isPrivateHost still allows public trailing-dot hosts', () => {
  for (const host of ['example.com.', '8.8.8.8.']) {
    assert.equal(isPrivateHost(host), false, `${host} should be allowed`);
  }
});

test('checkTarget blocks trailing-dot loopback and metadata hosts', () => {
  assert.match(checkTarget(new URL('http://localhost./x')) ?? '', /private or internal/);
  assert.match(checkTarget(new URL('http://metadata.google.internal./x')) ?? '', /private or internal/);
  assert.equal(checkTarget(new URL('https://example.com./x')), null, 'public trailing-dot host is allowed');
  // A trailing dot must not let a lookalike slip past an allow-list either.
  assert.notEqual(
    checkTarget(new URL('https://api.example.com.evil.com./v1'), ['api.example.com']),
    null,
  );
});

test('parseAllowedHosts accepts bare hosts and full URLs', () => {
  assert.deepEqual(
    parseAllowedHosts('api.openai.com, https://api.anthropic.com/v1, ,not a url'),
    ['api.openai.com', 'api.anthropic.com'],
  );
  assert.deepEqual(parseAllowedHosts(undefined), []);
});

test('checkTarget enforces scheme, private space, and the allowlist', () => {
  assert.equal(checkTarget(new URL('https://api.example.com/v1')), null);
  assert.match(checkTarget(new URL('ftp://example.com')) ?? '', /http\(s\)/);
  assert.match(checkTarget(new URL('http://127.0.0.1:8787')) ?? '', /private or internal/);
  assert.equal(
    checkTarget(new URL('https://api.example.com/v1'), ['api.example.com']),
    null,
  );
  assert.equal(
    checkTarget(new URL('https://api.example.com.evil.com/v1'), ['api.example.com']) !== null,
    true,
    'suffix comparison must not accept a lookalike host',
  );
});

test('openPublicUrl refuses a blocked host without calling fetch', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response('nope');
  }) as typeof fetch;
  try {
    const result = await openPublicUrl('http://169.254.169.254/latest/meta-data');
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, 'blocked_target');
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test('openPublicUrl re-validates every redirect hop', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(null, {
      status: 302,
      headers: { Location: 'http://169.254.169.254/latest/meta-data' },
    });
  }) as typeof fetch;
  try {
    const result = await openPublicUrl('https://example.com/start');
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, 'blocked_target');
    assert.equal(calls, 1, 'the redirect target must never be fetched');
  } finally {
    globalThis.fetch = original;
  }
});

test('openPublicUrl drops credentials when a redirect changes host', async () => {
  const original = globalThis.fetch;
  const seen: Array<{ url: string; authorization: string | null }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seen.push({ url: String(input), authorization: headers.get('authorization') });
    if (seen.length === 1) {
      return new Response(null, { status: 302, headers: { Location: 'https://other.example/final' } });
    }
    return new Response('ok', { status: 200 });
  }) as typeof fetch;
  try {
    const result = await openPublicUrl('https://example.com/start', {
      headers: { Authorization: 'Bearer secret-token' },
    });
    assert.equal(result.ok, true);
    assert.equal(seen.length, 2);
    assert.equal(seen[0].authorization, 'Bearer secret-token');
    assert.equal(seen[1].authorization, null, 'token must not cross hosts');
  } finally {
    globalThis.fetch = original;
  }
});

test('readCapped truncates instead of buffering an unbounded body', async () => {
  const response = new Response('x'.repeat(100));
  const result = await readCapped(response, 10);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.text.length, 10);
  assert.equal(result.truncated, true);
});
