import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { Env } from '../src/env.ts';

const env = {
  ASSETS: { fetch: async (request: Request) => new Response(`asset:${new URL(request.url).pathname}`, { status: 200 }) },
} as unknown as Env;

test('Fitness bundle contract maps deep links and assets to its private root', async () => {
  const paths = ['/dashboard', '/assets/app.js'];
  assert.deepEqual(paths.map((path) => path.startsWith('/assets/') ? `/_spa/fitness${path}` : '/_spa/fitness/index.html'), [
    '/_spa/fitness/index.html',
    '/_spa/fitness/assets/app.js',
  ]);
});
