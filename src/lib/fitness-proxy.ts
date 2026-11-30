import type { Env } from '../env.ts';
import { proxyPages } from './pages-proxy.ts';

const DEFAULT_ORIGIN = 'https://fitness-8lk.pages.dev';

/**
 * fitness.hasit.in is served by the standalone hasitpbhatt/fitness Pages
 * project, not by this Worker. Its `functions/` layer already owns the API
 * surface, the SPA deep-link fallback and the asset routes, so this is a thin
 * pass-through: same method, same path, same body, same status.
 *
 * No header rewriting is needed for correctness. Every redirect upstream is
 * built from `env.PUBLIC_ORIGIN`, which already equals https://fitness.hasit.in,
 * and every cookie it issues is host-only (`Path=/`, no `Domain=`), so OAuth
 * round-trips and sessions survive the extra hop unchanged.
 */
export async function proxyFitness(request: Request, env: Env): Promise<Response> {
  const origin = env.FITNESS_ORIGIN || DEFAULT_ORIGIN;
  return proxyPages(request, origin, 'fitness');
}
