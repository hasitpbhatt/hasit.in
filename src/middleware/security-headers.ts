import type { MiddlewareHandler } from 'hono';
import type { Env } from '../env';
import { STATIC_SECURITY_HEADERS, buildCsp } from '../lib/csp.ts';

type AppEnv = { Bindings: Env };

/**
 * Security headers middleware.
 *
 * The policy itself lives in `src/lib/csp.ts` so `public/_headers` can be
 * generated from the same data. Do not inline header values here.
 */
export function securityHeadersMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();

    const headers = c.res.headers;

    // X-Hasit-App is set by src/index.ts on every app response; apps with a
    // narrowed policy (see APP_UNUSED_SOURCES in csp.ts) get it here.
    headers.set('Content-Security-Policy', buildCsp(headers.get('X-Hasit-App') ?? undefined));

    for (const [name, value] of STATIC_SECURITY_HEADERS) {
      headers.set(name, value);
    }

    // Remove server header
    headers.delete('Server');
  };
}
