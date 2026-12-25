import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const openai = read('./functions/routes/openai.ts')
const cors = read('./functions/lib/gateway-cors.ts')
const docs = read('./src/pages/ApiDocs.tsx')

test('empty OpenAI streams emit a structured SSE error instead of a normal stop', () => {
  assert.ok(openai.includes("code: 'upstream_empty'"), 'error code is emitted')
  assert.ok(openai.includes("The model returned an empty answer."), 'error message is emitted')
  assert.match(openai, /flushChunks\([\s\S]{0,160}code: 'upstream_empty'/, 'empty stream passes an error to flushChunks')
  assert.ok(!openai.includes("still emit a well-formed completion"), 'empty stream is not described as a well-formed completion')
})

test('CORS exposes gateway receipt headers to allowed browser origins', () => {
  assert.ok(cors.includes('exposeHeaders'), 'exposeHeaders is configured')
  for (const header of ['X-Hasit-Usage', 'X-Freellm-Completion-Id', 'Idempotency-Replayed']) {
    assert.ok(cors.includes(header), `exposes ${header}`)
  }
})

test('ApiDocs distinguishes loading, empty, and failed catalog states with a retry', () => {
  assert.ok(docs.includes('catalogState'), 'tracks catalog state')
  assert.ok(docs.includes('Could not load the pool catalog.'), 'shows a catalog error')
  assert.ok(docs.includes('onClick={() => void loadCatalog()}'), 'retry button re-fetches')
  assert.ok(docs.includes('No models are available right now.'), 'shows a distinct empty state')
})

test('copied JS samples contain only runnable JS, with install commands kept in prose', () => {
  assert.ok(!docs.includes('js: `npm install'), 'no shell command inside copied JS')
  assert.ok(docs.includes('npm install openai'), 'install instruction still exists in prose')
  assert.ok(docs.includes('npm install @anthropic-ai/sdk'), 'Anthropic install instruction exists in prose')
})
