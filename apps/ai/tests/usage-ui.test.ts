import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const usage = read('./src/pages/Usage.tsx')

test('Usage export fetches with the bearer token and downloads a Blob', () => {
  assert.ok(!usage.includes('a.href = `/api/usage/export'), 'export is not a bare unauthenticated anchor')
  assert.match(usage, /fetch\(`\/api\/usage\/export\?format=\$\{format\}&days=\$\{days\}/, 'export calls the endpoint from JS')
  assert.ok(usage.includes('Authorization: `Bearer ${accessToken}`'), 'export sends the access token')
  assert.ok(usage.includes('URL.createObjectURL'), 'export creates a Blob URL')
  assert.ok(usage.includes('URL.revokeObjectURL'), 'export cleans up the Blob URL')
})

test('Usage export surfaces loading and errors instead of silently downloading a 401 body', () => {
  assert.ok(usage.includes('exportError'), 'export error state exists')
  assert.ok(usage.includes('role="alert"'), 'export errors are announced')
  assert.ok(usage.includes('disabled={exporting !== null}'), 'export buttons are disabled while exporting')
  assert.ok(usage.includes("exporting === 'csv'") && usage.includes("exporting === 'json'"), 'export buttons show progress state')
})

test('Usage recent requests show timestamps and disclose the 25-row limit', () => {
  assert.ok(usage.includes('event.created_at'), 'recent rows render the API timestamp')
  assert.ok(usage.includes('Latest 25 requests'), 'recent list explains its cap')
})

test('Usage shows per-key and per-surface attribution with URL-driven filters', () => {
  assert.ok(usage.includes('per_key'), 'Usage renders per-key totals')
  assert.ok(usage.includes('per_surface'), 'Usage renders per-surface totals')
  assert.ok(usage.includes('useSearchParams'), 'usage filters live in the URL')
  assert.ok(usage.includes('searchParams.get("key")'), 'supports /usage?key=<id> deep links')
  assert.ok(usage.includes('searchParams.get("surface")'), 'supports surface deep links')
  assert.ok(usage.includes('By key'), 'has a per-key section')
  assert.ok(usage.includes('By surface'), 'has a per-surface section')
  assert.ok(usage.includes('event.key_label'), 'recent rows show the key label')
  assert.ok(usage.includes('event.request_id'), 'recent rows expose the request id')
  assert.ok(usage.includes('event.surface'), 'recent rows show the surface')
})

test('API key rows link to filtered usage and desktop nav exposes Usage', () => {
  const docs = read('./src/pages/ApiDocs.tsx')
  const shell = read('./src/components/AppShell.tsx')
  assert.ok(docs.includes('/usage?key='), 'each API key links to its usage')
  const navConfig = read('./src/components/nav/nav-config.ts')
  assert.ok(navConfig.includes("{ to: '/usage', label: 'Usage'"), 'desktop nav includes Usage')
  assert.ok(shell.includes('SECONDARY_NAV'), 'shell renders the Usage-bearing group')
})
