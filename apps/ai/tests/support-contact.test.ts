// Sanity checks for support-contact integration: the support email must be
// reachable from the landing page. File-content assertions — no DB needed.

import { test } from "node:test"
import assert from "node:assert/strict"

const read = (p: string) => require("fs").readFileSync(p, "utf8")
const supportEmail = ['help', 'hasit.in'].join('@')

test("landing page shows the support email as a working mailto link", () => {
  const landing = read("./src/pages/Landing.tsx")
  assert.ok(landing.includes(supportEmail), "landing page shows the email")
  assert.ok(landing.includes(`mailto:${supportEmail}`), "email is a mailto link")
  assert.ok(landing.includes("Need help?"), "landing page labels the help line")
  assert.ok(!landing.includes('freellm'), "landing page uses the canonical brand and host")
  assert.ok(landing.includes("We usually respond within 2 hours"), "landing page sets a response expectation")
})

test("BYOK route and components are gone", () => {
  const app = read('./src/App.tsx')
  assert.ok(!app.includes("path='/keys' element={<Keys />}"), "Keys page is not routed")
  assert.ok(app.includes("path='/keys' element={<Navigate to='/chat' replace />}"), "legacy /keys redirects to /chat")
  for (const p of [
    './src/pages/Keys.tsx',
    './src/components/keys/KeyCard.tsx',
    './src/components/keys/OAuthProviders.tsx',
  ]) {
    assert.throws(() => read(p), `${p} is deleted`)
  }
})
