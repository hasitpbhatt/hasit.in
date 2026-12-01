import { test } from 'node:test';
import assert from 'node:assert/strict';

import { devcheapApp } from '../src/apps/devcheap/index.ts';
import type { Env } from '../src/env.ts';

const env = {} as Env;

test('DevCheap click tracking validates payloads locally', async () => {
  const response = await devcheapApp.request('/api/track-click', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
  }, env);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'Missing deal_id' });
});

test('DevCheap subscription refuses missing Turnstile secret locally', async () => {
  const response = await devcheapApp.request('/api/subscribe', {
    method: 'POST', headers: { Origin: 'https://devcheap.click', 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'test@example.com' }),
  }, env);
  assert.equal(response.status, 403);
});

test('DevCheap auth.md is served by the Worker', async () => {
  const response = await devcheapApp.request('/auth.md', {}, env);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Agent Registration/);
});
