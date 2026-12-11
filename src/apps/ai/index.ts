import { Hono } from 'hono';
import { app as aiApi } from '../../../apps/ai/functions/api/[[route]].ts';
import { v1App } from '../../../apps/ai/functions/v1/[[route]].ts';
import type { Bindings } from '../../../apps/ai/functions/lib/types';
import type { Env } from '../../env';
import { D1AiStateStore } from './state-store';
import { aiApiCors, aiGatewayCors } from './cors';

export const aiApp = new Hono<{ Bindings: Env }>();

aiApp.use('/api/*', aiApiCors);
aiApp.use('/v1/*', aiGatewayCors);

function aiBindings(env: Env): Bindings {
  return {
    ...env,
    APP_BASE_PATH: '',
    freellm_sessions: new D1AiStateStore(env.DB),
  };
}

aiApp.all('/api/*', (c) =>
  aiApi.fetch(c.req.raw, aiBindings(c.env), c.executionCtx),
);

aiApp.all('/v1/*', (c) =>
  v1App.fetch(c.req.raw, aiBindings(c.env), c.executionCtx),
);

aiApp.get('/health', (c) => c.json({ status: 'ok', app: 'ai' }));
