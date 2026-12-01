import { test } from 'node:test';
import assert from 'node:assert/strict';

import { financeApp } from '../src/apps/finance/index.ts';
import type { Env } from '../src/env.ts';

const env = {} as Env;

test('Finance search API is handled by the monorepo route without Pages fallback', async () => {
  const response = await financeApp.request('/api/search', {}, env);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /application\/json/);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(await response.json(), { count: 0, results: [], degraded: false });
});

test('Finance API preflight is answered locally', async () => {
  const response = await financeApp.request('/api/signals/AAPL', {
    method: 'OPTIONS',
  }, env);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  assert.equal(response.headers.get('access-control-allow-methods'), 'GET, OPTIONS');
});

test('Finance share routes reject invalid symbols in the Worker', async () => {
  const response = await financeApp.request('/api/s/TOO-LONG', {}, env);
  assert.equal(response.status, 404);
  assert.equal(await response.text(), 'Not found');
});
