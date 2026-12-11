import { create } from 'zustand';
import { AuthError } from './llm/errors';

const AUTH = 'https://auth.hasit.in';
export const googleLoginUrl = `${AUTH}/login/quizify`;
export const useSignInPrompt = create(() => ({ open: false }));

let token = '';
let expiresAt = 0;
let pending: Promise<string> | undefined;

export function forgetToken(rejected: string) {
  if (token === rejected) token = '';
}

export function signInRequired(): AuthError {
  useSignInPrompt.setState({ open: true });
  return new AuthError('Sign in with Google to use your Hasit AI credits.');
}

async function requestToken(path: string, code?: string): Promise<string> {
  const response = await fetch(`${AUTH}/${path}`, {
    method: 'POST', credentials: 'include', cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
    ...(code ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) } : {}),
  });
  if (response.status === 401 && !code) throw signInRequired();
  if (!response.ok) throw new AuthError('Could not verify your Google session. Please try again.');
  const { accessToken } = await response.json();
  // Read expiry only for caching. The Worker and gateway verify the signature.
  const payload = JSON.parse(atob(accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  expiresAt = payload.exp * 1000;
  token = accessToken;
  return token;
}

export function learnerToken(): Promise<string> {
  if (token && expiresAt > Date.now() + 30_000) return Promise.resolve(token);
  // Parallel concept jobs must share one refresh: the broker rotates its cookie.
  pending ??= requestToken('refresh/quizify')
    .catch((error: unknown) => {
      if (error instanceof AuthError) throw error;
      throw new AuthError('Could not verify your Google session. Check your connection and try again.');
    })
    .finally(() => { pending = undefined; });
  return pending;
}

export function exchangeLogin(code: string) {
  return requestToken('exchange', code);
}
