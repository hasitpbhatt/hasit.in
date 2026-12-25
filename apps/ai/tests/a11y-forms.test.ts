import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const models = read('./src/pages/Models.tsx')
const providers = read('./src/pages/Providers.tsx')
const css = read('./src/index.css')

test('Models has labelled search/sort controls and a no-results state', () => {
  assert.ok(models.includes('aria-label="Search models"'), 'search input has an accessible name')
  assert.ok(models.includes('id="model-sort"') && models.includes('htmlFor="model-sort"'), 'sort select has a label')
  assert.ok(models.includes('No models match'), 'searching with zero matches explains the empty grid')
})

test('Models shows the flat-rate fallback promised by the API docs', () => {
  assert.ok(models.includes('flat_rate_credits'), 'Models renders the catalog flat-rate field')
  assert.ok(models.includes('flat'), 'Models labels the fallback rate')
})

test('Clear-search controls meet the 44px mobile target size', () => {
  assert.match(models, /aria-label="Clear search"[\s\S]{0,220}(min-h-\[44px\]|h-11)|(min-h-\[44px\]|h-11)[\s\S]{0,220}aria-label="Clear search"/)
  assert.match(providers, /aria-label="Clear search"[\s\S]{0,220}(min-h-\[44px\]|h-11)|(min-h-\[44px\]|h-11)[\s\S]{0,220}aria-label="Clear search"/)
})

test('the shared .input utility fills and can shrink inside mobile forms', () => {
  assert.match(css, /\.input\s*\{[^}]*@apply[^}]*w-full[^}]*min-w-0/s)
})
