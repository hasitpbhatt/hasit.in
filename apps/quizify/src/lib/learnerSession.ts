import { create } from 'zustand';
import { AuthError } from './llm/errors';
import { AUTH_ORIGIN, exchangeCode } from '../../../../src/lib/auth/browser';

import type { SignInDraft } from './signInDraft';

export const useSignInPrompt = create<{ open: boolean; draft: SignInDraft | null }>(() => ({ open: false, draft: null }));

let token = '';
let expiresAt = 0;
let pending: Promise<string> | undefined;

export function forgetToken(rejected: string) {
  if (token === rejected) token = '';
}

export function signInRequired(): AuthError {
  useSignInPrompt.setState({ open: true, draft: null });
  return new AuthError('Sign in with Google to use your Hasit AI credits.');
}

async function refreshToken(): Promise<string> {
  const response = await fetch(`${AUTH_ORIGIN}/refresh/quizify`, {
    method: 'POST', credentials: 'include', cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 401) throw signInRequired();
  if (!response.ok) throw new AuthError('Could not verify your Google session. Please try again.');
  const { accessToken } = await response.json();
  return cacheToken(accessToken);
}

function cacheToken(accessToken: string) {
  // Read expiry only for caching. The Worker and gateway verify the signature.
  const payload = JSON.parse(atob(accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  expiresAt = payload.exp * 1000;
  token = accessToken;
  return token;
}

export function learnerToken(): Promise<string> {
  if (token && expiresAt > Date.now() + 30_000) return Promise.resolve(token);
  // Parallel concept jobs must share one refresh: the broker rotates its cookie.
  pending ??= refreshToken()
    .catch((error: unknown) => {
      if (error instanceof AuthError) throw error;
      throw new AuthError('Could not verify your Google session. Check your connection and try again.');
    })
    .finally(() => { pending = undefined; });
  return pending;
}

export async function exchangeLogin(code: string) {
  return cacheToken((await exchangeCode(code)).accessToken);
}
