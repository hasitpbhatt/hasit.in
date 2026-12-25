const AUTH_ORIGIN = 'https://auth.hasit.in'

let pending: Promise<string | null> | null = null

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
