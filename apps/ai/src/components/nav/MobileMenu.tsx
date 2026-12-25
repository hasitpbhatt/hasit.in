import { useEffect, useRef, useState, type RefObject } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../lib/useAuth'
import { SIGNED_OUT_ROUTE } from '../../lib/login-redirect'
import { Credits } from '../ui'

// Core destinations stay reachable from Chat even while the bottom tab bar is
// hidden there. Secondary destinations live below them on other routes.
const primaryItems = [
  { to: '/dashboard', label: 'Home' },
  { to: '/chat', label: 'Chat' },
  { to: '/earn', label: 'Earn' },
  { to: '/models', label: 'Models' },
]

const secondaryItems = [
  { to: '/validate', label: 'Validate', desc: 'Test an endpoint without signing in' },
  { to: '/developers', label: 'API', desc: 'OpenAI-compatible endpoint docs' },
  { to: '/usage', label: 'Usage', desc: 'Your request history' },
]

const publicItems = [
  { to: '/models', label: 'Models', desc: 'Browse the pool and capabilities' },
  { to: '/providers', label: 'Providers', desc: 'Upstream models and gateways' },
  { to: '/validate', label: 'Validate', desc: 'Test an endpoint without signing in' },
  { to: '/developers', label: 'API', desc: 'OpenAI-compatible endpoint docs' },
]

interface MobileMenuProps {
  open: boolean
  onClose: () => void
  returnFocusRef?: RefObject<HTMLButtonElement | null>
}

const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function MobileMenu({ open, onClose, returnFocusRef }: MobileMenuProps) {
  const { user, logout } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const onChat = location.pathname.startsWith('/chat')
  const handleSignOut = async () => {
    onClose()
    await logout()
    navigate(SIGNED_OUT_ROUTE, { replace: true })
  }
  const panelRef = useRef<HTMLDivElement>(null)
  const wasOpenRef = useRef(false)
  const [mounted, setMounted] = useState(open)

  // Keep the panel mounted through the close transition, then unmount.
  useEffect(() => {
    if (open) {
      // oxlint-disable-next-line react/set-state-in-effect -- keep the panel mounted through the close transition
      setMounted(true)
      return
    }
    const t = setTimeout(() => setMounted(false), 200)
    return () => clearTimeout(t)
  }, [open])

  // Escape closes the drawer, focus moves into it on open and back to the
  // trigger on close, Tab stays inside it, and background scrolling is locked.
  useEffect(() => {
    if (!open) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false
        returnFocusRef?.current?.focus()
      }
      return
    }
    if (!mounted) return

    wasOpenRef.current = true
    const panel = panelRef.current
    panel?.focus()

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
        return
      }
      if (e.key !== 'Tab' || !panelRef.current) return
      const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        .filter((element) => element.offsetParent !== null)
      if (focusable.length === 0) {
        e.preventDefault()
        panelRef.current.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
    }
  }, [open, mounted, onClose, returnFocusRef])

  if (!mounted) return null

  return (
    <div className="md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
      <div
        className={`fixed inset-0 z-40 bg-black/60 transition-opacity duration-200 ${open ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`fixed inset-y-0 right-0 z-50 flex w-72 max-w-[85vw] flex-col border-l border-line bg-surface shadow-xl transition-transform duration-200 ease-out outline-none ${open ? 'translate-x-0' : 'translate-x-full'}`}
      >
        <div className="flex min-h-[56px] items-center justify-between border-b border-line px-4">
          <span className="font-semibold">Menu</span>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-content"
            aria-label="Close menu"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {!user ? (
            <>
              <p className="mb-1 px-1 text-xs font-medium uppercase tracking-wide text-muted">Explore</p>
              <nav aria-label="Public">
                <ul className="flex flex-col">
                  {publicItems.map((item) => (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        onClick={onClose}
                        className={({ isActive }) =>
                          `flex min-h-[56px] flex-col justify-center rounded-lg px-3 py-2 transition-colors ${
                            isActive ? 'bg-surface-2 text-content' : 'text-muted hover:bg-surface-2 hover:text-content'
                          }`
                        }
                      >
                        <span className="text-sm font-medium">{item.label}</span>
                        <span className="text-xs text-muted">{item.desc}</span>
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </nav>
            </>
          ) : (
            <>
              <div className="mb-4 flex items-center gap-3 rounded-lg bg-surface-2 p-3">
                <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-accent/20 font-semibold text-accent">
                  {user.username.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{user.username}</p>
                  <Link to="/earn" onClick={onClose} className="flex min-h-[44px] items-center gap-1 text-xs text-muted hover:text-content">
                    <span className="text-accent" aria-hidden="true">◇</span>
                    <Credits value={user.balance_credits} /> credits
                  </Link>
                </div>
              </div>

              {onChat && (
                <>
                  <p className="mb-1 px-1 text-xs font-medium uppercase tracking-wide text-muted">Primary</p>
                  <nav aria-label="Primary mobile menu" className="mb-4">
                    <ul className="grid grid-cols-2 gap-2">
                      {primaryItems.map((item) => (
                        <li key={item.to}>
                          <NavLink
                            to={item.to}
                            onClick={onClose}
                            className={({ isActive }) =>
                              `flex min-h-[48px] items-center justify-center rounded-lg px-3 text-sm font-medium transition-colors ${
                                isActive ? 'bg-surface-2 text-content' : 'bg-surface text-muted hover:bg-surface-2 hover:text-content'
                              }`
                            }
                          >
                            {item.label}
                          </NavLink>
                        </li>
                      ))}
                    </ul>
                  </nav>
                </>
              )}

              <a
                href="https://hasit.in"
                onClick={onClose}
                className="mb-4 flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted hover:bg-surface-2 hover:text-content"
              >
                <span aria-hidden="true">◈</span>
                More from Hasit
              </a>

              <p className="mb-1 px-1 text-xs font-medium uppercase tracking-wide text-muted">More</p>
              <nav aria-label="Secondary">
                <ul className="flex flex-col">
                  {secondaryItems.map((item) => (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        onClick={onClose}
                        className={({ isActive }) =>
                          `flex min-h-[56px] flex-col justify-center rounded-lg px-3 py-2 transition-colors ${
                            isActive ? 'bg-surface-2 text-content' : 'text-muted hover:bg-surface-2 hover:text-content'
                          }`
                        }
                      >
                        <span className="text-sm font-medium">{item.label}</span>
                        <span className="text-xs text-muted">{item.desc}</span>
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </nav>

              {user.role === 'admin' && (
                <>
                  <p className="mb-1 mt-4 px-1 text-xs font-medium uppercase tracking-wide text-muted">Operator</p>
                  <NavLink
                    to="/admin"
                    onClick={onClose}
                    className={({ isActive }) =>
                      `flex min-h-[56px] flex-col justify-center rounded-lg px-3 py-2 transition-colors ${
                        isActive ? 'bg-surface-2 text-content' : 'text-muted hover:bg-surface-2 hover:text-content'
                      }`
                    }
                  >
                    <span className="text-sm font-medium">Admin</span>
                    <span className="text-xs text-muted">Users, providers, catalog</span>
                  </NavLink>
                </>
              )}
            </>
          )}
        </div>

        {!user ? (
          <div className="border-t border-line p-4">
            <Link to="/login" onClick={onClose} className="btn-primary w-full">Sign in with Google</Link>
          </div>
        ) : (
          <div className="border-t border-line p-4">
            <a
              href="mailto:help@hasit.in"
              className="flex min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted hover:bg-surface-2 hover:text-content"
            >
              <span aria-hidden="true">✉</span> help@hasit.in
            </a>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted hover:bg-surface-2 hover:text-content"
            >
              <span aria-hidden="true">⏻</span> Sign out
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
