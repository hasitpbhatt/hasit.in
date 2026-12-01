import { Hono } from 'hono';
import type { Env } from '../../env.ts';

type AppEnv = { Bindings: Env };

/** Airgap is a browser-only static app; it has no server API contract. */
export const airgapApp = new Hono<AppEnv>();
airgapApp.all('*', async (c) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return c.text('Method not allowed', 405);
  const pathname = new URL(c.req.url).pathname;
  const path = pathname.replace(/\/+$/, '') || '/';
  const assetPath = path === '/' ? '/_spa/airgap/index.html' : `/_spa/airgap${path}`;
  const assetUrl = new URL(c.req.url);
  assetUrl.pathname = assetPath;
  const response = await c.env.ASSETS.fetch(new Request(assetUrl, c.req.raw));
  if (response.status === 404) return c.notFound();
  const headers = new Headers(response.headers);
  headers.set('X-Hasit-App', 'airgap');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
});
