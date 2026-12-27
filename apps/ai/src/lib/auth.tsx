import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AuthContext } from './authContext'
import { clearFailedDraft, clearLegacyFailedDraft } from './chat-history'
import {
  isSessionExpired,
  persistAccessToken,
  readAccessToken,
  refreshAccessToken,
  SESSION_EXPIRED_EVENT,
} from './session-refresh'
import type { User } from './types'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null)
  const [loading, setLoadingState] = useState(true)
  const [sessionExpired, setSessionExpired] = useState(false)
  const [accessToken, setAccessTokenState] = useState<string | null>(() => readAccessToken())

  const makeAuthenticatedFetch = useCallback(
    (accessToken: string) => async (path: string, init?: RequestInit): Promise<unknown> => {
      if (!accessToken) {
        throw new Error('No access token')
      }
      const res = await fetch(`/api${path}`, {
        credentials: 'same-origin',
        ...init,
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
          ...init?.headers,
        },
      })
      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
      if (!res.ok) {
        const err = new Error((body?.message as string) ?? res.statusText)
        ;(err as any).status = res.status
        ;(err as any).code = (body?.error as string) ?? 'unknown'
        throw err
      }
      return body
    },
    []
  )

  const loadUser = useCallback(async (token: string): Promise<'ok' | 'unauthorized' | 'error'> => {
    try {
      const data = await makeAuthenticatedFetch(token)('/me') as { user: User | null }
      setUserState(data.user)
      return 'ok'
    } catch (err) {
      setUserState(null)
      return (err as { status?: number }).status === 401 ? 'unauthorized' : 'error'
    } finally {
      setLoadingState(false)
    }
  }, [makeAuthenticatedFetch])

  const refresh = useCallback(async () => {
    if (!accessToken) {
      setUserState(null)
      setLoadingState(false)
      return
    }
    const first = await loadUser(accessToken)
    if (first !== 'unauthorized') return

    // Access tokens last 15 minutes; try the central refresh cookie before
    // treating the user as signed out.
    const refreshed = await refreshAccessToken()
    if (isSessionExpired(first, refreshed)) {
      setSessionExpired(true)
      setUserState(null)
      persistAccessToken(null)
      setAccessTokenState(null)
      return
    }
    if (!refreshed) return
    setSessionExpired(false)
    persistAccessToken(refreshed)
    setAccessTokenState(refreshed)
    await loadUser(refreshed)
  }, [accessToken, loadUser])

  useEffect(() => {
    const onTokenRefreshed = (event: Event) => {
      const detail = (event as CustomEvent<{ accessToken?: string | null }>).detail
      setAccessTokenState(detail?.accessToken ?? null)
    }
    const onSessionExpired = () => {
      setSessionExpired(true)
      setUserState(null)
      setLoadingState(false)
      persistAccessToken(null)
      setAccessTokenState(null)
    }
    window.addEventListener('hasit:token-refreshed', onTokenRefreshed)
    window.addEventListener(SESSION_EXPIRED_EVENT, onSessionExpired)
    return () => {
      window.removeEventListener('hasit:token-refreshed', onTokenRefreshed)
      window.removeEventListener(SESSION_EXPIRED_EVENT, onSessionExpired)
    }
  }, [])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- session hydration on mount, synchronizing with an external system
    void refresh()
  }, [refresh])

  const logout = useCallback(async () => {
    if (accessToken) {
      try {
        await makeAuthenticatedFetch(accessToken)('/auth/logout', { method: 'POST' })
      } catch {
        // Ignore logout errors
      }
    }
    if (user?.id) clearFailedDraft(localStorage, user.id)
    else clearLegacyFailedDraft(localStorage)
    setSessionExpired(false)
    setAccessTokenState(null)
    setUserState(null)
    persistAccessToken(null)
  }, [accessToken, makeAuthenticatedFetch, user?.id])

  const setToken = useCallback(async (token: string) => {
    setSessionExpired(false)
    persistAccessToken(token)
    setAccessTokenState(token)
    await loadUser(token)
  }, [loadUser])

  return (
    <AuthContext.Provider value={{ user, accessToken, loading, sessionExpired, logout, refresh, setToken }}>
      {children}
    </AuthContext.Provider>
  )
}
