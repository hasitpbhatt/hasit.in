const AUTH_ORIGIN = 'https://auth.hasit.in'
const ACCESS_TOKEN_KEY = 'freellm_access_token'

export const SESSION_EXPIRED_EVENT = 'hasit:session-expired'

export type SessionLoadResult = 'ok' | 'unauthorized' | 'error'

/** True only when the token was rejected and the refresh cookie could not restore it. */
export function isSessionExpired(result: SessionLoadResult, refreshed: string | null): boolean {
  return result === 'unauthorized' && !refreshed
}

/** Tells the AuthProvider that a live request could not refresh its session. */
export function notifySessionExpired(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT))
  }
}

let pending: Promise<string | null> | null = null

export function readAccessToken(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(ACCESS_TOKEN_KEY) : null
  } catch {
    return null
  }
}

/** Persists a token and notifies the AuthProvider so all callers stay in sync. */
export function persistAccessToken(token: string | null): void {
  try {
    if (typeof localStorage !== 'undefined') {
      if (token) localStorage.setItem(ACCESS_TOKEN_KEY, token)
      else localStorage.removeItem(ACCESS_TOKEN_KEY)
    }
  } catch {
    // Storage may be disabled; the in-memory caller still receives the token.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hasit:token-refreshed', { detail: { accessToken: token } }))
  }
}

/**
 * Refreshes the 15-minute Hasit AI access token through auth.hasit.in's
 * rotating refresh cookie. Concurrent callers share one request.
 */
export function refreshAccessToken(): Promise<string | null> {
  if (!pending) {
    pending = fetch(`${AUTH_ORIGIN}/refresh/freellm`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    })
      .then(async (response) => {
        if (!response.ok) return null
        const body = await response.json().catch(() => null) as { accessToken?: unknown } | null
        return typeof body?.accessToken === 'string' && body.accessToken.length > 0 ? body.accessToken : null
      })
      .catch(() => null)
      .finally(() => {
        pending = null
      })
  }
  return pending
}
