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

test('provider search includes capability tags and provider cards do not show external model chips', () => {
  assert.match(providers, /p\.features\.some\(/, 'search can find capabilities such as vision and tools')
  assert.doesNotMatch(providers, /freeTier\.models\.slice\(0,\s*4\)/, 'external model badges are omitted from provider cards')
})

test('provider cards render a monogram instead of requesting missing logo files', () => {
  assert.doesNotMatch(providers, /provider\.logo/, 'the /logos/*.svg files are not shipped, so do not request them')
  assert.match(providers, /provider\.name\[0\]/, 'cards show the provider initial as a stable fallback')
  assert.doesNotMatch(providers, /20\+ providers|20\+ free LLM/, 'the page count follows the actual provider list')
})

test('manifest and provider social image referenced by the app exist in public', () => {
  const fs = require('fs')
  assert.ok(fs.existsSync('./public/og-providers.png'), 'providers og:image asset is shipped')
  assert.ok(fs.existsSync('./public/favicon.svg'), 'manifest icon is shipped')
  const manifest = JSON.parse(fs.readFileSync('./public/manifest.webmanifest', 'utf8'))
  assert.equal(manifest.short_name, 'Hasit AI')
  assert.equal(manifest.start_url, '/')
})

test('the shared .input utility fills and can shrink inside mobile forms', () => {
  assert.match(css, /\.input\s*\{[^}]*@apply[^}]*w-full[^}]*min-w-0/s)
})
