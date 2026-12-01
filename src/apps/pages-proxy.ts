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
import { interviewApp } from './interview';
import { airgapApp } from './airgap';

type PagesAppKey = Exclude<AppKey, '' | 'trx' | 'freellm' | 'blog' | 'auth' | 'aiapi'>;
type AppEnv = { Bindings: Env };
export const pagesProxyApps: Record<Exclude<PagesAppKey, 'devcheap' | 'validator'>, Hono<AppEnv>> = {
  fitness: fitnessApp,
  quizify: quizifyApp,
  finance: financeApp,
  interview: interviewApp,
  airgap: airgapApp,
  games: gamesApp,
};

/** DevCheap's pages are bundled locally; retain its existing Pages Functions
 * until newsletter KV/secrets are migrated into this Worker. */
export const devcheapFunctionsApp = devcheapApp;
