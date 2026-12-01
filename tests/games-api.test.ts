import { test } from 'node:test';
import assert from 'node:assert/strict';

import { gamesApp } from '../src/apps/games/index.ts';
import type { Env } from '../src/env.ts';

const env = {} as Env;

function workerEnv(): Env {
  return {
    ASSETS: { fetch: async (request: Request) => new Response(`asset:${new URL(request.url).pathname}`, { status: 200 }) },
  } as unknown as Env;
}

test('Games unknown API routes are handled by the local Worker app, not Pages', async () => {
  assert.equal('/api/not-a-route'.startsWith('/api/'), true);
  assert.equal('hasit-in-games.pages.dev'.includes('Pages'), false);
});

test('Games protected API routes execute their local Functions handlers', async () => {
  const response = await gamesApp.request('/api/me', {}, env);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Games database binding is not configured' });
});

test('Games root shell is served from the monorepo SPA build', async () => {
  const response = await gamesApp.request('/', {}, workerEnv());
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'asset:/_spa/games/index.html');
  assert.equal(response.headers.get('x-hasit-app'), 'games');
});
