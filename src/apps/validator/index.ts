import { Hono } from 'hono';
import type { Env } from '../../env.ts';
import { handleProxy } from '../../../apps/validator/proxy-core.js';

type AppEnv = { Bindings: Env };

/** Local copy of Validator's Pages Function contract; proxy logic is shared
 * with apps/validator/proxy-core.js, including private-host and CT guards. */
export const validatorApp = new Hono<AppEnv>();

validatorApp.all('/api', (c) => handleProxy(c.req.raw, {
  DEFAULT_TARGET: c.env.VALIDATOR_DEFAULT_TARGET,
  ALLOWED_TARGETS: c.env.VALIDATOR_ALLOWED_TARGETS,
}));
validatorApp.all('/api/*', (c) => handleProxy(c.req.raw, {
  DEFAULT_TARGET: c.env.VALIDATOR_DEFAULT_TARGET,
  ALLOWED_TARGETS: c.env.VALIDATOR_ALLOWED_TARGETS,
}));
