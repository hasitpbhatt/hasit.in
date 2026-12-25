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
  allowHeaders: [
    'Authorization',
    'Content-Type',
    'Idempotency-Key',
    // Anthropic-shaped clients send these instead of a bearer token.
    'x-api-key',
    'anthropic-version',
    'anthropic-beta',
    'anthropic-dangerous-direct-browser-access',
    // The official @anthropic-ai/sdk sends these on every request; a browser
    // preflight fails without them even when dangerouslyAllowBrowser is set.
    'x-stainless-lang',
    'x-stainless-package-version',
    'x-stainless-os',
    'x-stainless-arch',
    'x-stainless-runtime',
    'x-stainless-runtime-version',
    'x-stainless-retry-count',
    'x-stainless-timeout',
    // Sent by SDK helper paths and streaming wrappers (e.g. messages.stream(),
    // toolRunner) and therefore present in their browser preflights.
    'x-stainless-helper',
    'x-stainless-helper-method',
  ],
  allowMethods: ['GET', 'POST', 'OPTIONS'],
  exposeHeaders: [
    'X-Hasit-Usage',
    'X-Freellm-Completion-Id',
    'Idempotency-Replayed',
  ],
}
