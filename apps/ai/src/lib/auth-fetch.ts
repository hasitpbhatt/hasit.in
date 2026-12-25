import { notifySessionExpired, refreshAccessToken } from './session-refresh.ts'

export type AuthRetryOptions = {
  currentToken: string | null
  refresh?: () => Promise<string | null>
  onToken?: (token: string) => void
}

/**
 * Sends an authenticated request and retries exactly once if the access token
 * expired. The central refresh cookie is rotated by auth.hasit.in; callers do
 * not need to handle a transient 401 themselves.
 */
export async function fetchWithAuthRetry(
  input: string,
  init: RequestInit,
  options: AuthRetryOptions,
): Promise<Response> {
  const doFetch = (token: string | null) => {
    const headers = new Headers(init.headers)
    if (token) headers.set('Authorization', `Bearer ${token}`)
    return fetch(input, { ...init, headers })
  }

  const first = await doFetch(options.currentToken)
  if (first.status !== 401) return first

  const refreshed = await (options.refresh ?? refreshAccessToken)()
  if (!refreshed) {
    notifySessionExpired()
    return first
  }

  void first.body?.cancel().catch(() => {})
  options.onToken?.(refreshed)
  return doFetch(refreshed)
}
