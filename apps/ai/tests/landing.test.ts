// Sanity checks for the landing page: the pool card, its CTA, the
// authenticated-user redirect, and the support contact. File-content
// assertions — no DB or DOM needed.

import { test } from "node:test"
import assert from "node:assert/strict"

const read = (p: string) => require("fs").readFileSync(p, "utf8")
const supportEmail = ['help', 'hasit.in'].join('@')

test("landing page renders the pool card with the correct destination", () => {
  const landing = read("./src/pages/Landing.tsx")
  const copy = read("./src/lib/landing.ts")
  assert.ok(copy.includes("Chat across models"), "pool entry point is present as a product pillar")
  assert.ok(landing.includes("PRODUCT_PILLARS"), "pillars render from the tested config")
  assert.ok(copy.includes("to: '/models'"), "a pillar links to /models")
  assert.ok(copy.includes("Browse models"), "models pillar has its CTA")
  assert.ok(!landing.includes("BYOK"), "no BYOK copy")
  assert.ok(!landing.includes("Your Key"), "no Your Key CTA")
  assert.ok(!landing.includes("to=\"/keys\""), "no /keys link")
})

test("landing page: pool copy explains the value proposition", () => {
  const landing = read("./src/pages/Landing.tsx")
  const copy = read("./src/lib/landing.ts")
  const html = read("./index.html")
  const shell = read("./src/components/AppShell.tsx")
  assert.ok(copy.includes('Hasit AI'), "uses the canonical product brand")
  assert.ok(!landing.includes('freellm'), "does not present the legacy brand")
  assert.ok(html.includes('<title>Hasit AI'), "browser tab uses the canonical brand")
  assert.ok(shell.includes('brand-lockup'), "persistent app header uses the shared brand lockup")
  assert.ok(shell.includes('>AI</span>'), "persistent app header names the app")
  assert.ok(copy.includes("Compare and choose"), "model discovery is explained as a pillar")
  assert.ok(copy.includes("Chat across models"), "browser chat is explained")
  assert.ok(copy.includes("OpenAI-compatible"), "pool billing/API value is explained")
  assert.ok(shell.includes('Sign in'), "sign-in is surfaced via the shared shell")
  assert.ok(!landing.includes("OAuth connect"), "no OAuth connect copy")
})

test("landing page redirects signed-in users to /dashboard", () => {
  const landing = read("./src/pages/Landing.tsx")
  assert.ok(landing.includes("const { user, loading } = useAuth()"), "reads the session")
  assert.ok(landing.includes("if (user && !loading)"), "checks for an authenticated user")
  assert.ok(landing.includes("<Navigate to=\"/dashboard\" replace />"), "redirects to /dashboard via router (no location.href)")
})

test("landing page is responsive and interactive", () => {
  const landing = read("./src/pages/Landing.tsx")
  assert.ok(landing.includes("sm:grid-cols-2"), "pillars adapt at sm+, stack on mobile")
  assert.ok(landing.includes("group-hover:"), "cards have hover feedback")
  assert.ok(landing.includes("focus-visible:ring"), "keyboard focus is visible, not hover-only")
})

test("landing page carries the support contact", () => {
  const landing = read("./src/pages/Landing.tsx")
  assert.ok(landing.includes(supportEmail), "support email is present")
  assert.ok(landing.includes(`mailto:${supportEmail}`), "support email is a mailto link")
  assert.ok(!landing.includes('freellm'), "uses the canonical support host")
  assert.ok(landing.includes("Need help?"), "support line is labelled")
})

test("landing page is routed as the app root", () => {
  const app = read("./src/App.tsx")
  assert.ok(app.includes("path='/' element={<Landing />}"), "/ renders Landing")
  assert.match(app, /\bconst Landing = lazy\(\(\) => import\('\.\/pages\/Landing'\)\)/, "Landing loads through a lazy import")
  assert.ok(!app.includes("path='/keys' element={<Keys"), "no Keys page route")
  assert.ok(!app.includes("from './pages/Keys'"), "Keys page is not imported")
})
