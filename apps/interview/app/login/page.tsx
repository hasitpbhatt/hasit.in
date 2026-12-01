'use client'

export const dynamic = 'force-dynamic'

import { useState } from 'react'
import { IconLock } from '../../components/Icons'

export default function LoginPage() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showPw, setShowPw] = useState(false)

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
        <p className="caption text-center mb-8" style={{ color: 'var(--secondary)' }}>Private workspace — two usernames only</p>
        <form onSubmit={onSubmit} className="glass-card p-8 space-y-4" noValidate>
          <div>
            <label className="field-label" htmlFor="username">Username</label>
            <input id="username" name="username" className="glass-input w-full" autoComplete="username" placeholder="hasit or monika" aria-describedby="login-hint" autoFocus required />
            <p id="login-hint" className="caption mt-2" style={{ color: 'var(--muted)' }}>Enter <span style={{ color: 'var(--ink)', fontWeight: 500 }}>hasit</span> or <span style={{ color: 'var(--ink)', fontWeight: 500 }}>monika</span> — lowercase</p>
          </div>
          <div>
            <label className="field-label" htmlFor="password">Password</label>
            <div className="relative">
              <input id="password" name="password" type={showPw ? 'text' : 'password'} className="glass-input w-full pr-16" autoComplete="current-password" placeholder="12-char password" required />
              <button type="button" onClick={() => setShowPw(v => !v)} className="absolute right-1.5 top-1/2 -translate-y-1/2 btn-glass px-3 py-1.5 text-[12px]" aria-label={showPw ? 'Hide password' : 'Show password'}>{showPw ? 'Hide' : 'Show'}</button>
            </div>
            <p className="caption mt-2" style={{ color: 'var(--muted)' }}>Protects your MISTRAL_API_KEY — wrong password can’t burn LLM credits · <span style={{ color: 'var(--amber)' }}>Forgot? Ask Hasit for the current 12-char password</span></p>
          </div>
          {error && <p className="text-sm flex items-center gap-2 px-3 py-2 rounded-lg" style={{ color: 'var(--red)', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)' }} role="alert">⚠ {error}</p>}
          <button type="submit" disabled={busy} className="btn-glow w-full py-3 text-[17px] font-medium disabled:opacity-40" aria-label="Sign in">{busy ? 'Signing in…' : 'Sign in'}</button>
          <p className="flex items-center justify-center gap-1.5 caption text-center">
            <IconLock /> D1-backed auth · httpOnly session · LLM routes gated server-side
          </p>
        </form>
      </div>
    </main>
  )
}
