import { test } from 'node:test';
import assert from 'node:assert/strict';

import { handleProxy } from '../apps/validator/proxy-core.js';

test('validator proxy rejects private targets before making an upstream request', async () => {
  let fetched = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetched = true;
    return new Response('{}');
  }) as typeof fetch;

  try {
    const response = await handleProxy(
      new Request('https://validate-llm.hasit.in/api/chat?target=http%3A%2F%2F127.0.0.1%2Fv1'),
      {},
    );
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'Target host not allowed' });
    assert.equal(fetched, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('validator proxy forwards a validated BYOK request and strips the target query', async () => {
  const originalFetch = globalThis.fetch;
  const observed: { request?: Request } = {};
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    observed.request = input instanceof Request ? input : new Request(input, init);
    return new Response('{"models":[]}', {
      headers: { 'Content-Type': 'application/json', 'X-Test': 'not-forwarded' },
    });
  }) as typeof fetch;

  try {
    const request = new Request(
      'https://validate-llm.hasit.in/api/models?target=https%3A%2F%2Fapi.example.test%2Fv1&limit=4',
      { headers: { 'X-User-Token': 'test-token', Accept: 'application/json' } },
    );
    const response = await handleProxy(request, {});
    assert.equal(response.status, 200);
    assert.equal(observed.request?.url, 'https://api.example.test/v1/models?limit=4');
    assert.equal(observed.request?.headers.get('authorization'), 'Bearer test-token');
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.equal(response.headers.get('x-test'), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('validator proxy refuses unsafe upstream content types', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('<script>alert(1)</script>', {
    headers: { 'Content-Type': 'text/html' },
  })) as typeof fetch;
  try {
    const response = await handleProxy(new Request(
      'https://validate-llm.hasit.in/api/test?target=https%3A%2F%2Fapi.example.test',
    ), {});
    assert.equal(response.headers.get('content-type'), 'application/octet-stream');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('content-security-policy'), "default-src 'none'");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
