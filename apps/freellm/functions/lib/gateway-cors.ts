const GATEWAY_ORIGINS = new Set([
  'https://ai.hasit.in',
  'https://freellm.hasit.in',
  'https://study.hasit.in',
]);

/** Exact browser origins allowed to call the AI gateway with a bearer token. */
export function gatewayCorsOrigin(origin: string): string | null {
  return GATEWAY_ORIGINS.has(origin) ? origin : null;
}

/** CORS policy shared by gateway routes and preflight regression tests. */
export const GATEWAY_CORS_OPTIONS = {
  origin: gatewayCorsOrigin,
  allowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
  allowMethods: ['GET', 'POST', 'OPTIONS'],
}
