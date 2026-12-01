import { Hono } from 'hono';

import type { Env } from '../env.ts';
import type { AppKey } from '../lib/host-routing.ts';
import { proxyPages } from '../lib/pages-proxy.ts';
import { fitnessApp } from './fitness';
import { validatorApp } from './validator';
import { financeApp } from './finance';
import { quizifyApp } from './quizify';
import { devcheapApp } from './devcheap';
import { gamesApp } from './games';

type PagesAppKey = Exclude<AppKey, '' | 'trx' | 'freellm' | 'blog' | 'auth' | 'aiapi'>;
type AppEnv = { Bindings: Env };
type OriginResolver = string | ((env: Env) => string);

function createPagesProxyApp(app: PagesAppKey, origin: OriginResolver): Hono<AppEnv> {
  const route = new Hono<AppEnv>();
  route.all('*', (c) => proxyPages(
    c.req.raw,
    typeof origin === 'string' ? origin : origin(c.env),
    app,
  ));
  return route;
}

export const pagesProxyApps: Record<Exclude<PagesAppKey, 'devcheap' | 'validator'>, Hono<AppEnv>> = {
  fitness: fitnessApp,
  quizify: quizifyApp,
  finance: financeApp,
  interview: createPagesProxyApp('interview', 'https://interview-hasit-in.pages.dev'),
  airgap: createPagesProxyApp('airgap', 'https://airgap.pages.dev'),
  games: gamesApp,
};

/** Static frontends have moved to Assets; keep their legacy Pages Functions
 * available until backend bindings and data stores are migrated. */
const legacyApiApps: Partial<Record<PagesAppKey, Hono<AppEnv>>> = {
  quizify: createPagesProxyApp('quizify', 'https://quizify-dsx.pages.dev'),
  games: createPagesProxyApp('games', 'https://hasit-in-games.pages.dev'),
  finance: createPagesProxyApp('finance', 'https://finance-hasit-in.pages.dev'),
};

const PAGES_ORIGINS: Record<PagesAppKey, string> = {
  fitness: 'https://fitness-8lk.pages.dev',
  quizify: 'https://quizify-dsx.pages.dev',
  airgap: 'https://airgap.pages.dev',
  validator: 'https://llm-api-validator.pages.dev',
  interview: 'https://interview-hasit-in.pages.dev',
  finance: 'https://finance-hasit-in.pages.dev',
  games: 'https://hasit-in-games.pages.dev',
  devcheap: 'https://devcheap-3uq.pages.dev',
};

export function createPagesApiFallbackApp(app: PagesAppKey): Hono<AppEnv> {
  return legacyApiApps[app] ?? createPagesProxyApp(app, PAGES_ORIGINS[app]);
}

/** DevCheap's pages are bundled locally; retain its existing Pages Functions
 * until newsletter KV/secrets are migrated into this Worker. */
export const devcheapFunctionsApp = devcheapApp;
