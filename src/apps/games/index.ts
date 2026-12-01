import { Hono } from 'hono';
import type { Env } from '../../env.ts';
import type { Env as GamesEnv } from '../../../apps/games/functions/_shared/types.ts';

type AppEnv = { Bindings: Env };
type Handler = (context: { request: Request; env: GamesEnv; params: Record<string, string> }) => Promise<Response>;

const modules: Record<string, () => Promise<Record<string, unknown>>> = {
  guest: () => import('../../../apps/games/functions/api/guest.ts'), login: () => import('../../../apps/games/functions/api/login.ts'),
  logout: () => import('../../../apps/games/functions/api/logout.ts'), me: () => import('../../../apps/games/functions/api/me.ts'),
  register: () => import('../../../apps/games/functions/api/register.ts'), payouts: () => import('../../../apps/games/functions/api/payouts.ts'),
  redeem: () => import('../../../apps/games/functions/api/redeem.ts'), 'redeem-code': () => import('../../../apps/games/functions/api/redeem-code.ts'),
  score: () => import('../../../apps/games/functions/api/score.ts'), 'score/undo': () => import('../../../apps/games/functions/api/score/undo.ts'),
  'session/start': () => import('../../../apps/games/functions/api/session/start.ts'), 'soul/complete': () => import('../../../apps/games/functions/api/soul/complete.ts'),
  'admin/codes': () => import('../../../apps/games/functions/api/admin/codes.ts'),
};

function route(app: Hono<AppEnv>, path: string, key: string, method: 'GET' | 'POST') {
  app.on(method, path, async (c) => {
    const db = (c.env as Env & { games?: D1Database }).games;
    if (!db) return c.json({ error: 'Games database binding is not configured' }, 503);
    const module = await modules[key]();
    const handler = module[method === 'GET' ? 'onRequestGet' : 'onRequestPost'] as Handler | undefined;
    if (!handler) return c.text('Method not allowed', 405);
    return handler({ request: c.req.raw, env: { DB: db, FAUCETPAY_API_KEY: c.env.GAMES_FAUCETPAY_API_KEY, ADMIN_SECRET: c.env.GAMES_ADMIN_SECRET }, params: c.req.param() });
  });
}

export const gamesApp = new Hono<AppEnv>();
route(gamesApp, '/api/guest', 'guest', 'POST'); route(gamesApp, '/api/login', 'login', 'POST'); route(gamesApp, '/api/logout', 'logout', 'POST');
route(gamesApp, '/api/me', 'me', 'GET'); route(gamesApp, '/api/register', 'register', 'POST'); route(gamesApp, '/api/payouts', 'payouts', 'GET');
route(gamesApp, '/api/redeem', 'redeem', 'POST'); route(gamesApp, '/api/redeem-code', 'redeem-code', 'POST'); route(gamesApp, '/api/score', 'score', 'POST');
route(gamesApp, '/api/score/undo', 'score/undo', 'POST'); route(gamesApp, '/api/session/start', 'session/start', 'POST'); route(gamesApp, '/api/soul/complete', 'soul/complete', 'POST');
route(gamesApp, '/api/admin/codes', 'admin/codes', 'GET'); route(gamesApp, '/api/admin/codes', 'admin/codes', 'POST');
gamesApp.all('*', async (c) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return c.text('Method not allowed', 405);
  const path = new URL(c.req.url).pathname.replace(/\/+$/, '') || '/';
  const assetPath = path.startsWith('/assets/') || /\.[a-z0-9]+$/i.test(path)
    ? `/_spa/games/${path.slice(1)}`
    : '/_spa/games/index.html';
  const url = new URL(c.req.url);
  url.pathname = assetPath;
  const asset = await c.env.ASSETS.fetch(new Request(url, c.req.raw));
  if (asset.status === 404) return c.notFound();
  const headers = new Headers(asset.headers);
  headers.set('X-Hasit-App', 'games');
  return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
});
