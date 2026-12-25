import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const validate = read('./src/pages/Validate.tsx')

test('Validate offers a Hasit AI preset and links back into the docs/catalog', () => {
  assert.ok(validate.includes('Use Hasit AI'), 'has a Hasit AI preset control')
  assert.ok(validate.includes("window.location.origin"), 'preset uses the current deployment origin')
  assert.ok(validate.includes("to=\"/developers\"") || validate.includes("to='/developers'"), 'links to API docs')
  assert.ok(validate.includes("to=\"/models\"") || validate.includes("to='/models'"), 'links to models')
})

test('Validate masks credentials in the debug exchange until explicitly revealed', () => {
  assert.ok(validate.includes('revealSecrets'), 'debug panel has a reveal toggle')
  assert.ok(validate.includes('HeaderList'), 'headers render through the shared header list')
  assert.match(validate, /authorization|x-api-key/i, 'sensitive headers are recognized')
  assert.ok(validate.includes('••••'), 'sensitive values are masked by default')
  assert.ok(validate.includes('Reveal credentials'), 'there is an explicit reveal action')
})

test('Validate keeps the key for retry and clears all result state on Clear result', () => {
  const finallyBlock = validate.slice(validate.lastIndexOf('finally {'), validate.lastIndexOf('finally {') + 100)
  assert.ok(!finallyBlock.includes("setApiKey('')"), 'a test attempt does not wipe the key field')
  assert.ok(validate.includes('setModelResult(null)'), 'Clear result clears model discovery result')
  assert.ok(validate.includes('setModelExchange(null)'), 'Clear result clears model debug exchange')
  assert.ok(validate.includes('setModels([])'), 'Clear result clears discovered models')
})
