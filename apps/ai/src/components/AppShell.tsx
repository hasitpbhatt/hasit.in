import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Credits } from '../components/ui'
import { useAuth } from '../lib/useAuth'
import { loginHref, SIGNED_OUT_ROUTE } from '../lib/login-redirect'
import { MobileBottomNav } from './nav/MobileBottomNav'
import { MobileMenu } from './nav/MobileMenu'
import { DASHBOARD_NAV, PRIMARY_NAV, SECONDARY_NAV } from './nav/nav-config'
import ThemeToggle from './ThemeToggle'

const navClass = (isActive: boolean) =>
  `inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-2.5 transition-colors ${isActive ? "bg-surface-2 text-content" : "text-muted hover:text-content"}`

export default function AppShell() {
  const { user, loading, logout, sessionExpired } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const isChat = location.pathname === '/chat' || location.pathname.startsWith('/chat/')
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  const handleSignOut = useCallback(async () => {
    await logout()
    navigate(SIGNED_OUT_ROUTE, { replace: true })
  }, [logout, navigate])

  // The visual viewport shrinks when mobile keyboards open while 100vh often
  // does not. Tracking it keeps the chat composer above the keyboard.
  useEffect(() => {
    if (!isChat || typeof window === 'undefined' || !window.visualViewport) return
    const viewport = window.visualViewport
    const root = document.documentElement
    const updateHeight = () => root.style.setProperty('--chat-viewport-height', `${viewport.height}px`)
    updateHeight()
    viewport.addEventListener('resize', updateHeight)
    return () => {
      viewport.removeEventListener('resize', updateHeight)
      root.style.removeProperty('--chat-viewport-height')
    }
  }, [isChat])

  return (
    <div
      className={isChat ? 'flex flex-col overflow-hidden bg-bg' : 'min-h-screen bg-bg'}
      style={isChat ? { height: 'var(--chat-viewport-height, 100dvh)' } : undefined}
    >
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-20 focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-md focus:bg-surface-2 focus:px-3 focus:py-1.5 focus:text-sm">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-line bg-bg/90 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex min-h-[48px] max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1 sm:gap-x-4 sm:px-4">
          <div className="flex min-h-[44px] items-center">
            <a href="https://hasit.in" className="brand-lockup min-h-[44px]" aria-label="Hasit home">
              <img src="/brand/mark.svg" alt="" width={22} height={22} />
              <span className="brand-name">Hasit</span>
              <span className="brand-sep" aria-hidden="true">/</span>
              <span className="brand-app">AI</span>
            </a>
          </div>
          <nav aria-label="Primary" className="-mx-1 hidden max-w-full flex-1 items-center gap-1 overflow-x-auto whitespace-nowrap px-1 text-sm [scrollbar-width:thin] md:flex">
            <NavLink to={DASHBOARD_NAV.to} title={DASHBOARD_NAV.hint} className={({ isActive }) => navClass(isActive)}>
              {DASHBOARD_NAV.label}
            </NavLink>
            {PRIMARY_NAV.map((item) => (
              <NavLink key={item.to} to={item.to} title={item.hint} className={({ isActive }) => navClass(isActive)}>
                {item.label}
              </NavLink>
            ))}
            <span className="mx-1 h-4 w-px shrink-0 bg-line" aria-hidden="true" />
            {SECONDARY_NAV.map((item) => (
              <NavLink key={item.to} to={item.to} title={item.hint} className={({ isActive }) => navClass(isActive)}>
                {item.label}
              </NavLink>
            ))}
            {user?.role === "admin" && (
              <NavLink to="/admin" className={({ isActive }) => navClass(isActive)}>
                Admin
              </NavLink>
            )}
          </nav>
          <div className="ml-auto flex min-h-[44px] items-center gap-2 sm:gap-3">
            <a href="https://hasit.in#progress" className="hidden min-h-[44px] items-center text-sm text-muted hover:text-content lg:flex">Explore Hasit</a>
            <ThemeToggle />
            {loading ? (
              <span className="text-xs text-muted sm:text-sm" role="status">Checking…</span>
            ) : user ? (
              <>
                <Link
                  to="/earn"
                  title="Global credit balance — earn more on the Earn page"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 text-sm hover:text-content"
                >
                  <span className="text-accent" aria-hidden="true">◇</span>
                  <Credits value={user.balance_credits} /> <span className="hidden text-muted sm:inline">credits</span>
                </Link>
                <span className="hidden text-sm text-muted lg:inline">{user.username}</span>
                <button
                  onClick={() => void handleSignOut()}
                  className="hidden min-h-[44px] px-1 text-sm text-muted hover:text-content md:block"
                >
                  Sign out
                </button>
              </>
            ) : (
              <Link to="/login" className="btn-primary !px-3 sm:!px-4">Sign in</Link>
            )}
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setMenuOpen(true)}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-content md:hidden"
              aria-label="Open menu"
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
            >
              <svg className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
              </svg>
            </button>
          </div>
        </div>
      </header>
      {sessionExpired && (
        <div
          role="alert"
          className="border-b border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn-text sm:px-4"
        >
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1">Session expired — sign in again to continue.</span>
            <Link
              to={loginHref(location.pathname, location.search, location.hash)}
              className="btn-primary btn-sm"
            >
              Sign in again
            </Link>
          </div>
        </div>
      )}
      <main
        id="main-content"
        className={
          isChat
            ? 'flex min-h-0 flex-1 flex-col overflow-hidden md:mx-auto md:w-full md:max-w-6xl md:px-4 md:py-4'
            : 'mx-auto max-w-6xl px-4 py-6 pb-[calc(5rem_+_env(safe-area-inset-bottom))] md:pb-6'
        }
      >
        <Outlet />
      </main>
      {!isChat && <MobileBottomNav />}
      <div id="mobile-menu">
        <MobileMenu open={menuOpen} onClose={closeMenu} returnFocusRef={menuButtonRef} />
      </div>
    </div>
  )
}
