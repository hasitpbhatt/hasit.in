import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')

const css = read('./src/index.css')
const tailwind = read('./tailwind.config.js')
const ui = read('./src/components/ui.tsx')

test('AI app defines the shared card primitive', () => {
  assert.match(css, /\.card\s*\{[^}]*@apply rounded-xl border border-line bg-surface/)
})

test('AI app defines the status and accent tokens used by components', () => {
  assert.match(css, /--surface-3:/)
  assert.match(css, /--accent-fg:/)
  assert.match(tailwind, /'surface-3':\s*token\('--surface-3'\)/)
  assert.match(tailwind, /fg:\s*token\('--accent-fg'\)/)
  assert.match(tailwind, /cyan:\s*token\('--accent'\)/)
  assert.match(tailwind, /success:\s*token\('--success'\)/)
})

test('locked status does not use the border colour for text', () => {
  assert.ok(ui.includes("locked: 'text-muted'"), 'locked badge uses a readable text token')
  assert.ok(!ui.includes("locked: 'text-line'"), 'locked badge no longer uses --border as text colour')
})
