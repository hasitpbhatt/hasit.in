// Sanity checks for the landing page: the pool card, its CTA, the
// authenticated-user redirect, and the support contact. File-content
// assertions — no DB or DOM needed.

import { test } from "node:test"
import assert from "node:assert/strict"

const read = (p: string) => require("fs").readFileSync(p, "utf8")
const supportEmail = ['help', 'hasit.in'].join('@')

test("landing page renders the pool card with the correct destination", () => {
  const landing = read("./src/pages/Landing.tsx")
  assert.ok(landing.includes("The Pool"), "pool card is present")
  assert.ok(landing.includes("to=\"/models\""), "pool card links to /models")
  assert.ok(landing.includes("Browse Models"), "pool card has its CTA")
  assert.ok(!landing.includes("BYOK"), "no BYOK copy")
  assert.ok(!landing.includes("Your Key"), "no Your Key CTA")
  assert.ok(!landing.includes("to=\"/keys\""), "no /keys link")
})

test("landing page: pool copy explains the value proposition", () => {
  const landing = read("./src/pages/Landing.tsx")
  const html = read("./index.html")
  const shell = read("./src/components/AppShell.tsx")
  assert.ok(landing.includes('Hasit AI'), "uses the canonical product brand")
  assert.ok(!landing.includes('freellm'), "does not present the legacy brand")
  assert.ok(html.includes('<title>Hasit AI'), "browser tab uses the canonical brand")
  assert.ok(shell.includes('brand-lockup'), "persistent app header uses the shared brand lockup")
  assert.ok(shell.includes('>AI</span>'), "persistent app header names the app")
  assert.ok(landing.includes("Browse and use AI models"), "pool subtitle")
  assert.ok(landing.includes("Chat directly from browser"), "browser chat")
  assert.ok(landing.includes("Pool billing, failover included"), "pool billing")
  assert.ok(landing.includes("Sign in with Google"), "Google sign-in surfaced")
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
  assert.ok(landing.includes("grid md:grid-cols-3"), "cards adapt at md+, stack on mobile")
  assert.ok(landing.includes("hover:scale-[1.02]"), "cards have hover feedback")
  assert.ok(landing.includes("transition-all"), "hover is animated")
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
