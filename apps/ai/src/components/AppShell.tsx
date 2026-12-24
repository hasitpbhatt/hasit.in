import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { Credits } from '../components/ui'
import { useAuth } from '../lib/useAuth'
import { MobileBottomNav } from './nav/MobileBottomNav'
import { MobileMenu } from './nav/MobileMenu'
import ThemeToggle from './ThemeToggle'

const navItems = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/chat', label: 'Chat' },
  { to: '/earn', label: 'Earn' },
  { to: '/models', label: 'Models' },
  { to: '/providers', label: 'Providers' },
  { to: '/validate', label: 'Validate' },
  { to: '/developers', label: 'API' },
]

export default function AppShell() {
  const { user, loading, logout } = useAuth()
  const location = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const isChat = location.pathname === '/chat' || location.pathname.startsWith('/chat/')
  const closeMenu = useCallback(() => setMenuOpen(false), [])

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
      <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex min-h-[48px] max-w-6xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-1">
          <div className="flex min-h-[44px] items-center">
            <a href="https://hasit.in" className="brand-lockup min-h-[44px]" aria-label="Hasit home">
              <img src="/brand/mark.svg" alt="" width={22} height={22} />
              <span className="brand-name">Hasit</span>
              <span className="brand-sep" aria-hidden="true">/</span>
              <span className="brand-app">AI</span>
            </a>
          </div>
          <nav aria-label="Primary" className="-mx-1 hidden max-w-full flex-1 items-center gap-1 overflow-x-auto whitespace-nowrap px-1 text-sm [scrollbar-width:thin] md:flex">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `rounded-md px-2.5 py-2.5 transition-colors ${isActive ? "bg-surface-2 text-content" : "text-muted hover:text-content"}`
                }
              >
                {({ isActive }) => (
                  <span aria-current={isActive ? "page" : undefined}>{item.label}</span>
                )}
              </NavLink>
            ))}
            {user?.role === "admin" && (
              <NavLink
                to="/admin"
                className={({ isActive }) =>
                  `rounded-md px-2.5 py-2.5 transition-colors ${isActive ? "bg-surface-2 text-content" : "text-muted hover:text-content"}`
                }
              >
                {({ isActive }) => (
                  <span aria-current={isActive ? "page" : undefined}>Admin</span>
                )}
              </NavLink>
            )}
          </nav>
          <div className="ml-auto flex min-h-[44px] items-center gap-3">
            <a href="https://hasit.in#progress" className="hidden min-h-[44px] items-center text-sm text-muted hover:text-content lg:flex">Explore Hasit</a>
            <ThemeToggle />
            {loading ? (
              <span className="text-sm text-muted" role="status">Checking sign-in…</span>
            ) : user ? (
              <>
                <Link to="/validate" className="hidden min-h-[44px] items-center text-sm text-muted hover:text-content sm:flex">Validate</Link>
                <Link
                  to="/earn"
                  title="Credit balance — earn more on the Earn page"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 text-sm hover:text-content"
                >
                  <span className="text-accent" aria-hidden="true">◇</span>
                  <Credits value={user.balance_credits} /> <span className="hidden text-muted sm:inline">credits</span>
                </Link>
                <span className="hidden text-sm text-muted lg:inline">{user.username}</span>
                <button
                  onClick={() => void logout()}
                  className="hidden min-h-[44px] px-1 text-sm text-muted hover:text-content md:block"
                >
                  Sign out
                </button>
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
              </>
            ) : (
              <>
                <Link to="/validate" className="min-h-[44px] flex items-center text-sm text-muted hover:text-content">Validate</Link>
                <Link to="/login" className="btn-primary">Sign in</Link>
              </>
            )}
          </div>
        </div>
      </header>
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
