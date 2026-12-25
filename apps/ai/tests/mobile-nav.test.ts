// Sanity checks for the mobile navigation: the bottom tab bar and the
// hamburger drawer. Verifies the destinations, touch-target sizes, ARIA
// wiring, and responsive visibility classes that make the nav usable on a
// phone without regressing the desktop top nav.

import { test } from "node:test"
import assert from "node:assert/strict"
import { DESKTOP_NAV, SECONDARY_NAV, PUBLIC_NAV } from "../src/components/nav/nav-config"

const read = (p: string) => require("fs").readFileSync(p, "utf8")

const bottomNav = read("./src/components/nav/MobileBottomNav.tsx")
const mobileMenu = read("./src/components/nav/MobileMenu.tsx")
const appShell = read("./src/components/AppShell.tsx")
const navConfig = read("./src/components/nav/nav-config.ts")

test("mobile bottom nav: four core tabs, all thumb-reachable", () => {
  for (const to of ["/dashboard", "/chat", "/earn", "/models"]) {
    assert.ok(bottomNav.includes(to), "bottom nav links to " + to)
  }
  assert.ok(!bottomNav.includes("/keys"), "BYOK keys tab is gone")
  assert.ok(!bottomNav.includes("KeyIcon"), "unused KeyIcon is gone")
  assert.ok(bottomNav.includes("fixed inset-x-0 bottom-0"), "bar is pinned to the bottom")
  assert.ok(bottomNav.includes("min-h-[56px]"), "each tab is >=56px tall")
  assert.ok(bottomNav.includes("md:hidden"), "bottom nav is mobile-only")
  assert.ok(!bottomNav.includes("/battle"), "Battle stays in the drawer, not a tab")
  assert.ok(!bottomNav.includes("/developers"), "API docs stays in the drawer, not a tab")
})

test("mobile bottom nav: active state and accessibility", () => {
  assert.ok(bottomNav.includes("aria-label=\"Primary mobile\""), "nav is labelled")
  assert.ok(bottomNav.includes("<NavLink"), "active state comes from NavLink (aria-current on the anchor)")
  assert.ok(!bottomNav.includes("<span aria-current"), "aria-current is not placed on an inner span")
  assert.ok(bottomNav.includes("aria-hidden=\"true\""), "decorative icons are hidden from AT")
  assert.ok(bottomNav.includes("isActive ? \'text-accent\'"), "active tab is accent-coloured")
})

test("mobile bottom nav: hidden for signed-out visitors", () => {
  assert.ok(bottomNav.includes("if (!user) return null"), "no tab bar without a session")
})

test("mobile drawer: secondary destinations and account controls", () => {
  assert.ok(mobileMenu.includes("SECONDARY_NAV"), "drawer renders secondary destinations from shared config")
  assert.ok(mobileMenu.includes("MOBILE_TABS"), "drawer primary grid reuses the mobile tabs")
  assert.ok(!/to: '\/[a-z]/.test(mobileMenu), "no hard-coded destination literals in the drawer")
  for (const to of ["/validate", "/developers"]) {
    assert.ok(SECONDARY_NAV.some((item) => item.to === to), "signed-in drawer keeps " + to)
  }
  assert.ok(mobileMenu.includes('to="/admin"'), "drawer keeps the admin entry")
  assert.ok(mobileMenu.includes("help@hasit.in"), "drawer surfaces support email")
  assert.ok(mobileMenu.includes("logout"), "drawer can sign out")
  assert.ok(mobileMenu.includes("user.balance_credits"), "drawer shows the credit balance")
  assert.ok(!mobileMenu.includes("vault"), "vault wording is gone")
})

test("mobile drawer: is a proper modal dialog with keyboard escape", () => {
  assert.ok(mobileMenu.includes("aria-modal=\"true\""), "drawer is a modal")
  assert.ok(mobileMenu.includes("role=\"dialog\""), "drawer has dialog role")
  assert.ok(mobileMenu.includes("e.key === \'Escape\'"), "Escape closes the drawer")
  assert.ok(mobileMenu.includes("aria-label=\"Close menu\""), "close button is labelled")
})

test("mobile drawer: touch targets meet the 44px minimum", () => {
  assert.ok(mobileMenu.includes("min-h-[56px]"), "drawer rows are >=56px")
  assert.ok(mobileMenu.includes("min-h-[44px]"), "drawer buttons are >=44px")
  assert.ok(mobileMenu.includes("min-w-[44px]"), "close button is >=44px wide")
})

test("signed-out mobile drawer exposes public destinations and sign-in", () => {
  assert.ok(mobileMenu.includes("if (!mounted) return null"))
  for (const to of ["/models", "/providers", "/validate", "/developers", "/trust"]) {
    assert.ok(navConfig.includes(`to: '${to}'`), "public drawer includes " + to)
  }
  assert.ok(mobileMenu.includes("PUBLIC_NAV"), "public drawer renders from shared config")
  assert.ok(mobileMenu.includes("Sign in with Google"), "public drawer offers sign-in")
})

test("app shell: desktop nav and mobile controls are mutually exclusive", () => {
  assert.ok(appShell.includes("hidden max-w-full flex-1 items-center gap-1"), "desktop nav container exists")
  assert.ok(/\bmd:flex\b/.test(appShell), "desktop nav shows at md+")
  assert.ok(appShell.includes("md:hidden"), "hamburger is mobile-only")
  assert.ok(appShell.includes("aria-label=\"Open menu\""), "hamburger is labelled")
  assert.ok(appShell.includes("aria-controls=\"mobile-menu\""), "hamburger controls the drawer")
  assert.ok(appShell.includes("aria-expanded={menuOpen}"), "hamburger reports expanded state")
  assert.ok(appShell.includes("pb-[calc(5rem_+_env(safe-area-inset-bottom))] md:pb-6"), "main leaves room for the bottom bar (plus safe-area inset)")
})

test("app shell: still renders every primary destination on desktop", () => {
  // Destinations now live in the shared config; the shell renders from it.
  for (const label of ["Chat", "Models", "API", "Providers", "Credits", "Usage", "Trust", "Validate"]) {
    assert.ok(navConfig.includes("label: '" + label + "'"), "nav keeps " + label)
  }
  assert.ok(appShell.includes("PRIMARY_NAV.map"), "shell renders the primary group")
  assert.ok(appShell.includes("SECONDARY_NAV.map"), "shell renders the secondary group")
  assert.ok(!appShell.includes("Your Keys"), "Your Keys nav item is gone")
  assert.ok(appShell.includes("user?.role === \"admin\""), "admin link stays gated by role")
})

test("app shell: header exposes Validate only once (primary nav on desktop, drawer on mobile)", () => {
  const utilityRow = appShell.slice(appShell.indexOf('<div className="ml-auto flex min-h-[44px]'))
  assert.equal((utilityRow.match(/to="\/validate"/g) ?? []).length, 0, "no duplicate utility Validate link")
  assert.equal(DESKTOP_NAV.filter((item) => item.to === '/validate').length, 1, "desktop renders Validate once")
  assert.equal(SECONDARY_NAV.filter((item) => item.to === '/validate').length, 1, "signed-in drawer lists Validate once")
  assert.equal(PUBLIC_NAV.filter((item) => item.to === '/validate').length, 1, "signed-out drawer lists Validate once")
  assert.ok(appShell.includes("aria-label=\"Open menu\""), "mobile drawer remains available in every auth state")
})
