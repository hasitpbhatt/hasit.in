import { Hono } from 'hono';

import type { Env } from '../env.ts';
import type { AppKey } from '../lib/host-routing.ts';
import { proxyPages } from '../lib/pages-proxy.ts';

type PagesAppKey = Exclude<AppKey, '' | 'trx' | 'freellm' | 'fitness' | 'blog' | 'auth' | 'aiapi'>;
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
  quizify: createPagesProxyApp('quizify', 'https://quizify-dsx.pages.dev'),
  validator: createPagesProxyApp('validator', 'https://llm-api-validator.pages.dev'),
  interview: createPagesProxyApp('interview', 'https://interview-hasit-in.pages.dev'),
};
