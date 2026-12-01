import { Hono } from 'hono';
import type { Env } from '../../env.ts';
import { createFitnessApp } from '../../../apps/fitness/functions/app.ts';
import type { Bindings as FitnessBindings } from '../../../apps/fitness/functions/lib/types.ts';

type AppEnv = { Bindings: Env };

/**
 * Fitness static routes are served from the monorepo asset bundle. API routes
 * use the copied Hono API with the shared D1 and Fitness session KV binding.
 */
export const fitnessApp = new Hono<AppEnv>();

const fitnessFunctions = createFitnessApp();
fitnessApp.all('/api/*', (c) => {
  const bindings: FitnessBindings = {
    DB: c.env.DB,
    fitness_sessions: c.env.FITNESS_SESSIONS,
    ENVIRONMENT: c.env.ENVIRONMENT,
    PUBLIC_ORIGIN: c.env.PUBLIC_ORIGIN || 'https://fitness.hasit.in',
    GOOGLE_CLIENT_ID: c.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: c.env.GOOGLE_CLIENT_SECRET,
    ADMIN_EMAIL: c.env.ADMIN_EMAIL,
    FREELLM_BASE_URL: c.env.FREELLM_BASE_URL,
    FREELLM_VL_MODEL: c.env.FREELLM_VL_MODEL,
    FREELLM_TEXT_MODEL: c.env.FREELLM_TEXT_MODEL,
    FREELLM_FOOD_TEXT_MODEL: c.env.FREELLM_FOOD_TEXT_MODEL,
    FITNESS_DATA_KEY: c.env.FITNESS_DATA_KEY,
  };
  return fitnessFunctions.fetch(c.req.raw, bindings);
});
fitnessApp.all('*', async (c) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    return c.text('Method not allowed', 405);
  }
  const pathname = new URL(c.req.url).pathname;
  const path = pathname.replace(/\/+$/, '') || '/';
  const assetPath = path === '/sw.js'
    ? '/_spa/fitness/sw.js'
    : path.startsWith('/_next/') || path.startsWith('/assets/') || /\.[a-z0-9]+$/i.test(path)
      ? `/_spa/fitness/${path.slice(1)}`
      : '/_spa/fitness/index.html';
  const assetUrl = new URL(c.req.url);
  assetUrl.pathname = assetPath;
  const asset = await c.env.ASSETS.fetch(new Request(assetUrl, c.req.raw));
  if (asset.status !== 404) {
    const headers = new Headers(asset.headers);
    headers.set('X-Hasit-App', 'fitness');
    return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
  }
  return c.notFound();
});
