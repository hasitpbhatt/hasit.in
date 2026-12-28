import type { TranslationKey } from '../../i18n/en'
import type { IconName } from '../icons'

export type MainNavItem = { to: string; labelKey: TranslationKey; icon: IconName }

/**
 * Single source for the member nav shown in the desktop header (AppShell)
 * and the mobile menu (MobileMenu). The two lists drifted once already —
 * /exercises shipped desktop-only — so they now share this definition.
 * MobileBottomNav deliberately keeps its own five-item subset.
 */
export const MAIN_NAV_ITEMS: MainNavItem[] = [
  { to: '/dashboard', labelKey: 'nav.dashboard', icon: 'home' },
  { to: '/coach', labelKey: 'nav.coach', icon: 'chat' },
  { to: '/log', labelKey: 'nav.log', icon: 'plus-circle' },
  { to: '/exercises', labelKey: 'nav.exercises', icon: 'dumbbell' },
  { to: '/foods', labelKey: 'nav.foods', icon: 'utensils' },
  { to: '/meal-plan', labelKey: 'nav.mealPlan', icon: 'book' },
  { to: '/measurements', labelKey: 'nav.measurements', icon: 'scale' },
  { to: '/achievements', labelKey: 'nav.achievements', icon: 'trophy' },
  { to: '/leaderboard', labelKey: 'nav.leaderboard', icon: 'bar-chart' },
]
