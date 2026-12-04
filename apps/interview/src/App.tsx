import { useEffect, useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import LoginPage from './pages/Login'
import PrepPage from './pages/Prep'
import SessionPage from './pages/Session'
import CheatsheetPage from './pages/Cheatsheet'
import DebriefPage from './pages/Debrief'
import MemoryPage from './pages/Memory'
import StoriesPage from './pages/Stories'

type AuthState = 'checking' | 'in' | 'out'

/**
 * Every page except the login form needs a session. The Worker is the source
 * of truth; the browser only remembers the httpOnly cookie it cannot read.
 */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>('checking')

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
  if (state === 'out') return <Navigate to="/login" replace />
  return <>{children}</>
}

export default function App() {
  return (
    <>
      <div className="aurora" />
      <div className="relative z-10 min-h-screen">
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
