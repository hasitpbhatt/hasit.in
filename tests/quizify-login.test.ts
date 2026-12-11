import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { AuthState } from '../src/lib/auth/auth-state.ts';
import { authRoutes } from '../src/lib/auth/routes.ts';
import type { Env } from '../src/env';

test('Quizify can exchange its Google callback and refresh the resulting session', async (t) => {
  const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default {}', d1Databases: ['DB'], compatibilityDate: '2026-05-03' }));
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  const migration = readFileSync(new URL('../migrations/001_core_auth.sql', import.meta.url), 'utf8');
  const statements = migration.replace(/--[^\n]*/g, '').split(';').map(s => s.trim()).filter(Boolean);
  await db.batch(statements.map(sql => db.prepare(sql)));

  const entries = new Map();
  const state = new AuthState({ storage: { get: entries.get.bind(entries), put: entries.set.bind(entries), delete: entries.delete.bind(entries) } } as unknown as DurableObjectState);
  const env = {
    DB: db, JWT_PRIVATE_KEY: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }),
    AUTH_STATE: { idFromName: () => 'test', get: () => ({ fetch: (url: string, init?: RequestInit) => state.fetch(new Request(url, init)) }) },
  } as unknown as Env;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'google-access' });
    assert.equal(url, 'https://openidconnect.googleapis.com/v1/userinfo');
    return Response.json({ sub: 'learner', name: 'Learner', picture: '', email: 'learner@example.test', email_verified: true });
  });

  const login = await authRoutes.request('/login/quizify', {}, env);
  const oauthState = new URL(login.headers.get('location')!).searchParams.get('state');
  const callback = await authRoutes.request(`/callback?state=${oauthState}&code=test-code`, {}, env);
  const notebook = new URL(callback.headers.get('location')!);
  assert.equal(notebook.origin, 'https://quizify.hasit.in');
  const exchange = await authRoutes.request('/exchange', {
    method: 'POST', headers: { Origin: notebook.origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: notebook.searchParams.get('code') }),
  }, env);
  assert.equal(exchange.status, 200);

  const refresh = (cookie: string) => authRoutes.request('/refresh/quizify', {
    method: 'POST', headers: { Origin: notebook.origin, Cookie: cookie },
  }, env);
  let cookie = callback.headers.get('set-cookie')!.split(';')[0];
  for (let i = 0; i < 2; i++) {
    const refreshed = await refresh(cookie);
    assert.equal(refreshed.status, 200, 'the notebook should be able to refresh using the broker-issued cookie');
    const { accessToken } = await refreshed.json() as { accessToken: string };
    const me = await authRoutes.request('/me', { headers: { Origin: notebook.origin, Authorization: `Bearer ${accessToken}` } }, env);
    assert.equal(me.status, 200);
    assert.equal((await refresh(cookie)).status, 401, 'a rotated cookie cannot refresh again');
    cookie = refreshed.headers.get('set-cookie')!.split(';')[0];
  }
  const revoked = await authRoutes.request('/revoke/quizify', {
    method: 'POST', headers: { Origin: notebook.origin, Cookie: cookie },
  }, env);
  assert.equal(revoked.status, 200);
  assert.equal((await refresh(cookie)).status, 401);
});
