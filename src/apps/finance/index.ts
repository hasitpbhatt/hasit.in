import { Hono } from 'hono';
import type { Env } from '../../env.ts';
// @ts-expect-error Finance is intentionally imported from its JavaScript API modules.
import * as overview from '../../../apps/finance/api/overview.js';
// @ts-expect-error Finance is intentionally imported from its JavaScript API modules.
import * as crypto from '../../../apps/finance/api/crypto.js';
// @ts-expect-error Finance is intentionally imported from its JavaScript API modules.
import * as search from '../../../apps/finance/api/search.js';
// @ts-expect-error Finance is intentionally imported from its JavaScript API modules.
import * as screener from '../../../apps/finance/api/screener.js';
// @ts-expect-error Finance is intentionally imported from its JavaScript API modules.
import * as detail from '../../../apps/finance/api/detail/[symbol].js';
// @ts-expect-error Finance is intentionally imported from its JavaScript API modules.
import * as options from '../../../apps/finance/api/options/[symbol].js';
// @ts-expect-error Finance is intentionally imported from its JavaScript API modules.
import * as signals from '../../../apps/finance/api/signals/[symbol].js';
// @ts-expect-error Finance is intentionally imported from its JavaScript API modules.
import * as sentiment from '../../../apps/finance/api/market/sentiment.js';
// @ts-expect-error Finance is intentionally imported from its JavaScript API modules.
import * as share from '../../../apps/finance/api/s/[symbol].js';
// @ts-expect-error Finance is intentionally imported from its JavaScript API modules.
import * as sitemap from '../../../apps/finance/api/sitemap.xml.js';

type AppEnv = { Bindings: Env };
type Handler = (request: Request, env?: Record<string, unknown>) => Promise<Response>;

function envForFinance(env: Env): Record<string, unknown> {
  return {
    FINNHUB_API_KEY: env.FINANCE_FINNHUB_API_KEY,
    MISTRAL_API_KEY: env.FINANCE_MISTRAL_API_KEY,
  };
}

function route(app: Hono<AppEnv>, path: string, module: Record<string, unknown>, method = 'GET') {
  app.on(method, path, async (c) => {
    const fn = module[method] as Handler | undefined;
    if (!fn) return c.text('Method not allowed', 405);
    return fn(c.req.raw, envForFinance(c.env));
  });
  app.options(path, (c) => {
    const fn = module.OPTIONS as (() => Response) | undefined;
    return fn ? fn() : c.body(null, 204);
  });
}

export const financeApp = new Hono<AppEnv>();
route(financeApp, '/api/overview', overview);
route(financeApp, '/api/crypto', crypto);
route(financeApp, '/api/search', search);
route(financeApp, '/api/screener', screener);
route(financeApp, '/api/detail/:symbol', detail);
route(financeApp, '/api/options/:symbol', options);
route(financeApp, '/api/signals/:symbol', signals);
route(financeApp, '/api/market/sentiment', sentiment);
route(financeApp, '/api/s/:symbol', share);
route(financeApp, '/api/sitemap.xml', sitemap);
