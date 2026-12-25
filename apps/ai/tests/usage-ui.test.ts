import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const usage = read('./src/pages/Usage.tsx')

test('Usage export fetches with the bearer token and downloads a Blob', () => {
  assert.ok(!usage.includes('a.href = `/api/usage/export'), 'export is not a bare unauthenticated anchor')
  assert.match(usage, /fetch\(`\/api\/usage\/export\?format=\$\{format\}&days=\$\{days\}`/, 'export calls the endpoint from JS')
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
