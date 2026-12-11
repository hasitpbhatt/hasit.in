const GATEWAY_APPS = new Set(['freellm', 'study', 'quizify']);

/** Apps whose short-lived Hasit JWTs may be used on the shared AI gateway. */
export function isGatewayApp(app: string): app is 'freellm' | 'study' | 'quizify' {
  return GATEWAY_APPS.has(app);
}
