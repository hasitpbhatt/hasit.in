import { useEffect, useState } from 'react'
import { IconLock } from '../../components/Icons'
import { consumePendingNextPath, savePendingNextPath } from '../../lib/login-redirect'

const AUTH_ORIGIN = 'https://auth.hasit.in'
const LOGIN_RETURN = 'https://interview.hasit.in/login'
const GOOGLE_HREF = `${AUTH_ORIGIN}/login/interview?return=${encodeURIComponent(LOGIN_RETURN)}`

// The shared callback code is single-use. React StrictMode mounts effects
// twice in development, so guard the exchange at module scope as well.
let exchangeStarted = false

export default function LoginPage() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  /**
   * Google returns to /login?code=…; exchange that one-time code with
   * auth.hasit.in, then hand the access token to the Worker, which derives a
   * username and issues the normal session cookie.
   */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    const denied = params.get('error')
    const nextParam = params.get('next')
    if (nextParam) {
      savePendingNextPath(sessionStorage, nextParam)
    }
    if (denied) {
      setError('Google sign-in was cancelled.')
      window.history.replaceState({}, '', '/login')
      return
    }
    if (!code || exchangeStarted) return

    exchangeStarted = true
    // Strip the code before the network round trips so a reload cannot replay it.
    window.history.replaceState({}, '', '/login')
    setBusy(true)

    void (async () => {
      try {
        const res = await fetch(`${AUTH_ORIGIN}/exchange`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code }),
        })
        const data = (await res.json().catch(() => null)) as
          | { accessToken?: string; error?: string }
          | null
        if (!res.ok || !data?.accessToken) {
          throw new Error(data?.error || 'Google sign-in failed.')
        }

        const session = await fetch('/api/auth/google', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${data.accessToken}`,
          },
          body: '{}',
        })
        const result = (await session.json().catch(() => null)) as
          | { ok?: boolean; username?: string; error?: string }
          | null
        if (!session.ok || !result?.ok || !result.username) {
          throw new Error(result?.error || 'Google sign-in failed.')
        }

        localStorage.setItem('user', result.username)
        window.location.replace(consumePendingNextPath(sessionStorage, nextParam))
      } catch (err) {
        exchangeStarted = false
        setError(err instanceof Error ? err.message : 'Could not sign in — try again.')
        setBusy(false)
      }
    })()
  }, [])

  return (
    <main className="min-h-[calc(100vh-56px)] flex items-center justify-center px-5">
      <div className="w-full max-w-[380px] rise">
        <h1 className="display-md text-center mb-1">Sign in</h1>
        <p className="caption text-center mb-8">Use your Google account to continue</p>

        <div className="glass-card p-8 space-y-4">
          <a
            href={GOOGLE_HREF}
            onClick={() => {
              const nextParam = new URLSearchParams(window.location.search).get('next')
              if (nextParam) savePendingNextPath(sessionStorage, nextParam)
            }}
            className={`btn-google w-full ${busy ? 'is-busy' : ''}`}
            aria-disabled={busy}
            aria-label="Continue with Google"
            title="Leaves Interview for Google sign-in, then returns here"
          >
            <svg aria-hidden="true" viewBox="0 0 48 48" className="h-4 w-4">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59A14.5 14.5 0 0 1 9.77 24c0-1.6.27-3.14.76-4.59l-7.98-6.19A23.94 23.94 0 0 0 0 24c0 3.88.92 7.53 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.46-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            {busy ? 'Signing in…' : 'Continue with Google'}
          </a>

          {error && (
            <p
              className="text-sm flex items-center gap-2 px-3 py-2 rounded-lg"
              style={{ color: 'var(--danger)', background: 'var(--danger-subtle)', border: '1px solid var(--danger)' }}
              role="alert"
            >
              ⚠ {error}
            </p>
          )}

          <p className="flex items-center justify-center gap-1.5 caption text-center">
            <IconLock /> Google sign-in via auth.hasit.in · httpOnly session
          </p>
        </div>
      </div>
    </main>
  )
}
