import { Hono } from 'hono';

import type { Env } from '../env.ts';
import type { AppKey } from '../lib/host-routing.ts';
import { proxyPages } from '../lib/pages-proxy.ts';
import { fitnessApp } from './fitness';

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

export const pagesProxyApps: Record<PagesAppKey, Hono<AppEnv>> = {
  fitness: fitnessApp,
  quizify: createPagesProxyApp('quizify', 'https://quizify-dsx.pages.dev'),
  validator: createPagesProxyApp('validator', 'https://llm-api-validator.pages.dev'),
  interview: createPagesProxyApp('interview', 'https://interview-hasit-in.pages.dev'),
  devcheap: createPagesProxyApp('devcheap', 'https://devcheap-3uq.pages.dev'),
};
