import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AuthContext } from './authContext'
import { refreshAccessToken } from './session-refresh'
import type { User } from './types'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null)
  const [loading, setLoadingState] = useState(true)
  const [accessToken, setAccessTokenState] = useState<string | null>(() => {
    // Load token from localStorage on initial render
    if (typeof window !== 'undefined') {
      return localStorage.getItem('freellm_access_token')
    }
    return null
  })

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
    if (!refreshed) return
    setAccessTokenState(refreshed)
    if (typeof window !== 'undefined') localStorage.setItem('freellm_access_token', refreshed)
    await loadUser(refreshed)
  }, [accessToken, loadUser])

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
    setAccessTokenState(null)
    setUserState(null)
    if (typeof window !== 'undefined') {
      localStorage.removeItem('freellm_access_token')
    }
  }, [accessToken, makeAuthenticatedFetch])

  const setToken = useCallback(async (token: string) => {
    setAccessTokenState(token)
    if (typeof window !== 'undefined') {
      localStorage.setItem('freellm_access_token', token)
    }
    await loadUser(token)
  }, [loadUser])

  return (
    <AuthContext.Provider value={{ user, accessToken, loading, logout, refresh, setToken }}>
      {children}
    </AuthContext.Provider>
  )
}
