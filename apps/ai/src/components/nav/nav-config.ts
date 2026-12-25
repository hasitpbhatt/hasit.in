// One source of truth for where things live. Desktop primary shows the two
// journeys a new person actually has (talk to a model, pick one); everything
// else is secondary so the economy never competes with the product.
// The mobile bar is limited to four thumb-reachable targets.

export type NavItem = { to: string; label: string; hint?: string }

export const DASHBOARD_NAV: NavItem = { to: '/dashboard', label: 'Home', hint: 'Your account and balance' }

export const PRIMARY_NAV: readonly NavItem[] = [
  { to: '/chat', label: 'Chat', hint: 'Start using models' },
  { to: '/models', label: 'Models', hint: 'Discover and compare models' },
]

export const SECONDARY_NAV: readonly NavItem[] = [
  { to: '/developers', label: 'API', hint: 'Build and integrate' },
  { to: '/providers', label: 'Providers', hint: 'Compare external providers' },
  { to: '/validate', label: 'Validate', hint: 'Check a model answer' },
  { to: '/usage', label: 'Usage', hint: 'What you have spent' },
  { to: '/earn', label: 'Credits', hint: 'Earn more credits' },
  { to: '/trust', label: 'Trust', hint: 'How your data is handled' },
]

export const MOBILE_TABS: readonly NavItem[] = [
  { to: '/dashboard', label: 'Home' },
  { to: '/chat', label: 'Chat' },
  { to: '/models', label: 'Models' },
  { to: '/earn', label: 'Credits' },
]

/** Every desktop header destination, including the Home anchor. */
export const DESKTOP_NAV: readonly NavItem[] = [DASHBOARD_NAV, ...PRIMARY_NAV, ...SECONDARY_NAV]

/** Signed-out drawer destinations: everything public, nothing behind auth. */
export const PUBLIC_NAV: readonly NavItem[] = [
  { to: '/models', label: 'Models', hint: 'Browse the pool and capabilities' },
  { to: '/providers', label: 'Providers', hint: 'Upstream models and gateways' },
  { to: '/validate', label: 'Validate', hint: 'Test an endpoint without signing in' },
  { to: '/developers', label: 'API', hint: 'OpenAI-compatible endpoint docs' },
  { to: '/trust', label: 'Trust', hint: 'How your data is handled' },
]

export const ALL_DESTINATIONS: readonly NavItem[] = DESKTOP_NAV
