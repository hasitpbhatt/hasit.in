import { test } from 'node:test';
import assert from 'node:assert/strict';

import { api } from '../apps/freellm/src/lib/api.ts';

test('FreeLLM app API client sends the signed-in bearer token', async () => {
  const originalFetch = globalThis.fetch;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const headers = new Headers();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => key === 'freellm_access_token' ? 'signed-in-token' : null },
  });
  globalThis.fetch = async (_input, init) => {
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    return Response.json({ entries: [] });
  };

  try {
    await api.get('/ledger');
    assert.equal(headers.get('Authorization'), 'Bearer signed-in-token');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
