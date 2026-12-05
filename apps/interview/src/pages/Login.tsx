import { useEffect, useState } from 'react'
import { IconLock } from '../../components/Icons'

const AUTH_ORIGIN = 'https://auth.hasit.in'
const LOGIN_RETURN = 'https://interview.hasit.in/login'
const GOOGLE_HREF = `${AUTH_ORIGIN}/login/interview?return=${encodeURIComponent(LOGIN_RETURN)}`

// The shared callback code is single-use. React StrictMode mounts effects
// twice in development, so guard the exchange at module scope as well.
let exchangeStarted = false

export default function LoginPage() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showPw, setShowPw] = useState(false)

  /**
   * Google returns to /login?code=…; exchange that one-time code with
   * auth.hasit.in, then hand the access token to the Worker, which maps the
   * Google identity onto hasit/monika and issues the normal session cookie.
   */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    const denied = params.get('error')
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
        window.location.replace('/prep')
      } catch (err) {
        exchangeStarted = false
        setError(err instanceof Error ? err.message : 'Could not sign in — try again.')
        setBusy(false)
      }
    })()
  }, [])

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    setBusy(true)
    const fd = new FormData(e.currentTarget)
    const u = (fd.get('username') || '').toString().trim().toLowerCase()
    const p = (fd.get('password') || '').toString()
    if (!u || !p) { setError('Enter username and password.'); setBusy(false); return }
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: u, password: p }),
      })
      const data = await res.json()
      if (res.ok && data?.ok) {
        localStorage.setItem('user', u)
        window.location.href = '/prep'
      } else {
        setError(data?.error || 'Invalid username or password.')
      }
    } catch {
      setError('Could not sign in — try again.')
    } finally { setBusy(false) }
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-5">
      <div className="w-full max-w-[380px] rise">
        <h1 className="display-md text-center mb-1">Sign in</h1>
        <p className="caption text-center mb-8" style={{ color: 'var(--secondary)' }}>Private workspace — Hasit &amp; Monika</p>
        <div className="glass-card p-8 space-y-4">
          <a
            href={GOOGLE_HREF}
            className="btn-glass w-full flex items-center justify-center gap-2.5 py-3 disabled:opacity-40"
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

          <div className="flex items-center gap-3">
            <span className="h-px flex-1" style={{ background: 'var(--border)' }} />
            <span className="text-xs uppercase tracking-wide" style={{ color: 'var(--muted)' }}>or use a password</span>
            <span className="h-px flex-1" style={{ background: 'var(--border)' }} />
          </div>

          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <div>
              <label className="field-label" htmlFor="username">Username</label>
              <input id="username" name="username" className="glass-input w-full" autoComplete="username" placeholder="hasit or monika" aria-describedby="login-hint" required />
              <p id="login-hint" className="caption mt-2" style={{ color: 'var(--muted)' }}>Enter <span style={{ color: 'var(--ink)', fontWeight: 500 }}>hasit</span> or <span style={{ color: 'var(--ink)', fontWeight: 500 }}>monika</span> — lowercase</p>
            </div>
            <div>
              <label className="field-label" htmlFor="password">Password</label>
              <div className="relative">
                <input id="password" name="password" type={showPw ? 'text' : 'password'} className="glass-input w-full pr-16" autoComplete="current-password" placeholder="12-char password" required />
                <button type="button" onClick={() => setShowPw(v => !v)} className="absolute right-1.5 top-1/2 -translate-y-1/2 btn-glass px-3 py-1.5 text-[12px]" aria-label={showPw ? 'Hide password' : 'Show password'}>{showPw ? 'Hide' : 'Show'}</button>
              </div>
              <p className="caption mt-2" style={{ color: 'var(--muted)' }}>Google is the primary sign-in; the password form stays as a backup. Model calls run through ai.hasit.in with your session.</p>
            </div>
            {error && <p className="text-sm flex items-center gap-2 px-3 py-2 rounded-lg" style={{ color: 'var(--red)', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)' }} role="alert">⚠ {error}</p>}
            <button type="submit" disabled={busy} className="btn-glow w-full py-3 text-[17px] font-medium disabled:opacity-40" aria-label="Sign in">{busy ? 'Signing in…' : 'Sign in'}</button>
            <p className="flex items-center justify-center gap-1.5 caption text-center">
              <IconLock /> D1-backed auth · httpOnly session · LLM routes gated server-side
            </p>
          </form>
        </div>
      </div>
    </main>
  )
}
