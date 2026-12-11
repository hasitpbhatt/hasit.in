/** Browser-side entry points for the central Google broker. */
export const AUTH_ORIGIN = 'https://auth.hasit.in';

export function googleLoginUrl(app: 'freellm' | 'quizify', returnUrl?: string) {
  const url = new URL(`/login/${app}`, AUTH_ORIGIN);
  if (returnUrl) url.searchParams.set('return', returnUrl);
  return url.href;
}

export async function exchangeCode(code: string): Promise<{ accessToken: string; sessionId: string }> {
  const response = await fetch(`${AUTH_ORIGIN}/exchange`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
    cache: 'no-store', signal: AbortSignal.timeout(15_000), body: JSON.stringify({ code }),
  });
  if (!response.ok) throw new Error('Google sign-in could not be completed.');
  return response.json();
}
