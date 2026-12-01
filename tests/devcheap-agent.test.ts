import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devcheapApp } from '../src/apps/devcheap/index.ts';
import type { Env } from '../src/env.ts';

function kv() {
  const values = new Map<string, string>();
  return { get: async (key: string) => values.get(key) ?? null, put: async (key: string, value: string) => { values.set(key, value); }, delete: async (key: string) => { values.delete(key); } } as unknown as KVNamespace;
}

test('DevCheap agent registration and bearer validation are local Worker handlers', async () => {
  const env = { SUBSCRIBERS: kv() } as unknown as Env;
  const register = await devcheapApp.request('/agent/register', { method: 'POST', body: JSON.stringify({ scope: 'deals:read' }) }, env);
  assert.equal(register.status, 201);
  const token = (await register.json() as { access_token: string }).access_token;
  const claim = await devcheapApp.request('/agent/claim', { method: 'POST', headers: { authorization: `Bearer ${token}` } }, env);
  assert.equal(claim.status, 200);
  assert.deepEqual(await claim.json(), { ok: true, scope: 'deals:read' });
});

test('DevCheap invalid agent tokens are rejected locally', async () => {
  const response = await devcheapApp.request('/agent/token', { method: 'POST', headers: { authorization: 'Bearer dc_invalid' } }, { SUBSCRIBERS: kv() } as unknown as Env);
  assert.equal(response.status, 401);
});
