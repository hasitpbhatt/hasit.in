import { useEffect, useState } from 'react'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import LoginPage from './pages/Login'
import PrepPage from './pages/Prep'
import SessionPage from './pages/Session'
import CheatsheetPage from './pages/Cheatsheet'
import DebriefPage from './pages/Debrief'
import MemoryPage from './pages/Memory'
import StoriesPage from './pages/Stories'
import { signOut } from './auth'
import { loginHref } from '../lib/login-redirect'

type AuthState = 'checking' | 'in' | 'out'

function ThemeToggle() {
  return (
    <button
      type="button"
      className="theme-toggle"
      data-theme-toggle
      aria-label="Toggle colour theme"
      title="Toggle colour theme"
    >
      <svg className="icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </svg>
      <svg className="icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
      </svg>
    </button>
  )
}

function AppTopBar() {
  const { pathname } = useLocation()
  return (
    <header className="app-topbar">
      <Link to="/prep" className="brand-lockup" aria-label="Hasit Interview home">
        <img src="/brand/mark.svg" alt="" width={22} height={22} />
        <span className="brand-name">Hasit</span>
        <span className="brand-sep" aria-hidden="true">/</span>
        <span className="brand-app">Interview</span>
      </Link>
      <div className="app-topbar-actions">
        <ThemeToggle />
        {pathname !== '/login' && (
          <button type="button" onClick={signOut} className="btn-plain text-[15px]">
            Sign out
          </button>
        )}
      </div>
    </header>
  )
}

/**
 * Every page except the login form needs a session. The Worker is the source
 * of truth; the browser only remembers the httpOnly cookie it cannot read.
 */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>('checking')
  const location = useLocation()

  useEffect(() => {
    let live = true
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then((response) => {
        if (live) setState(response.ok ? 'in' : 'out')
      })
      .catch(() => {
        if (live) setState('out')
      })
    return () => {
      live = false
    }
  }, [])

  if (state === 'checking') {
    return (
      <main className="max-w-2xl mx-auto px-5 py-16">
        <p className="caption">Checking your session…</p>
      </main>
    )
  }
  if (state === 'out') {
    return <Navigate to={loginHref(location.pathname, location.search, location.hash)} replace />
  }
  return <>{children}</>
}

export default function App() {
  return (
    <>
      <div className="aurora" />
      <div className="relative z-10 min-h-screen">
        <AppTopBar />
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<Navigate to="/prep" replace />} />
          <Route
            path="/prep"
            element={
              <RequireAuth>
                <PrepPage />
              </RequireAuth>
            }
          />
          <Route
            path="/prep/:id"
            element={
              <RequireAuth>
                <SessionPage />
              </RequireAuth>
            }
          />
          <Route
            path="/cheatsheet/:id"
            element={
              <RequireAuth>
                <CheatsheetPage />
              </RequireAuth>
            }
          />
          <Route
            path="/debrief/:id"
            element={
              <RequireAuth>
                <DebriefPage />
              </RequireAuth>
            }
          />
          <Route
            path="/memory"
            element={
              <RequireAuth>
                <MemoryPage />
              </RequireAuth>
            }
          />
          <Route
            path="/stories"
            element={
              <RequireAuth>
                <StoriesPage />
              </RequireAuth>
            }
          />
          <Route path="*" element={<Navigate to="/prep" replace />} />
        </Routes>
      </div>
    </>
  )
}
