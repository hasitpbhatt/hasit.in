const GATEWAY_APPS = new Set(['freellm', 'study', 'quizify']);

/** Apps whose short-lived Hasit JWTs may be used on the shared AI gateway. */
export function isGatewayApp(app: string): app is 'freellm' | 'study' | 'quizify' {
  return GATEWAY_APPS.has(app);
}

/**
 * The credential in the form the gateway's own routes accept: a bearer token.
 * Anthropic-shaped clients send `x-api-key` instead, and an adapter that
 * dispatches internally has to carry the caller's credential forward.
 */
export function gatewayAuthHeader(headers: Headers): Record<string, string> {
  const authorization = headers.get('authorization') ?? '';
  if (authorization.startsWith('Bearer ')) return { Authorization: authorization };
  const apiKey = (headers.get('x-api-key') ?? '').trim();
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}
