import { create } from 'zustand';
import { AuthError } from './llm/errors';
import { AUTH_ORIGIN, exchangeCode } from '../../../../src/lib/auth/browser';

import type { SignInDraft } from './signInDraft';

export const useSignInPrompt = create<{ open: boolean; draft: SignInDraft | null }>(() => ({ open: false, draft: null }));

let token = '';
let email = '';
let expiresAt = 0;
let pending: Promise<string> | undefined;

class SignedOutError extends Error {
  constructor() {
    super('Signed out');
    this.name = 'SignedOutError';
  }
}

export function forgetToken(rejected: string) {
  if (token === rejected) {
    token = '';
    email = '';
    expiresAt = 0;
  }
}

export function signInRequired(): AuthError {
  useSignInPrompt.setState({ open: true, draft: null });
  return new AuthError('Sign in with Google to use your Hasit AI credits.');
}

async function refreshToken(promptOnSignedOut: boolean): Promise<string> {
  const response = await fetch(`${AUTH_ORIGIN}/refresh/quizify`, {
    method: 'POST', credentials: 'include', cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 401) {
    // Interactive callers get the sign-in prompt; silent identity checks must not.
    if (promptOnSignedOut) throw signInRequired();
    throw new SignedOutError();
  }
  if (!response.ok) throw new AuthError('Could not verify your Google session. Please try again.');
  const { accessToken } = await response.json();
  return cacheToken(accessToken);
}

function cacheToken(accessToken: string) {
  // Read expiry/email only for caching and display. The Worker and gateway verify the signature.
  const payload = JSON.parse(atob(accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  expiresAt = payload.exp * 1000;
  email = typeof payload.email === 'string' ? payload.email : '';
  token = accessToken;
  return token;
}

function refreshShared(promptOnSignedOut: boolean): Promise<string> {
  if (token && expiresAt > Date.now() + 30_000) return Promise.resolve(token);
  // Parallel concept jobs must share one refresh: the broker rotates its cookie.
  pending ??= refreshToken(promptOnSignedOut).finally(() => { pending = undefined; });
  return pending;
}

export function learnerToken(): Promise<string> {
  return refreshShared(true).catch((error: unknown) => {
    // A silent identity check may have started the shared refresh; a real
    // action that finds no session must still prompt.
    if (error instanceof SignedOutError) throw signInRequired();
    if (error instanceof AuthError) throw error;
    throw new AuthError('Could not verify your Google session. Check your connection and try again.');
  });
}

/**
 * Best-effort identity for display (account chip). Returns the signed-in
 * email, or null when signed out. Never opens the sign-in prompt.
 */
export async function silentLearnerEmail(): Promise<string | null> {
  if (token && expiresAt > Date.now() + 30_000) return email || 'Signed in';
  try {
    await refreshShared(false);
    return email || 'Signed in';
  } catch {
    return null;
  }
}

/** Revoke the broker session for this app and forget the cached token. */
export async function signOutLearner(): Promise<void> {
  try {
    await fetch(`${AUTH_ORIGIN}/revoke/quizify`, {
      method: 'POST', credentials: 'include', cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    // Best effort: clearing local state below still signs the UI out.
  }
  token = '';
  email = '';
  expiresAt = 0;
}

export async function exchangeLogin(code: string) {
  return cacheToken((await exchangeCode(code)).accessToken);
}
