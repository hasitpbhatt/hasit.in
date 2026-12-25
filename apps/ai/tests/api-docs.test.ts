import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const docs = read('./src/pages/ApiDocs.tsx')

test('API docs describe the actual authentication mechanisms', () => {
  assert.ok(!/session cookie/i.test(docs), 'no stale session-cookie claim')
  assert.ok(docs.includes('x-api-key'), 'documents Anthropic-style x-api-key')
  assert.ok(docs.includes('Authorization: Bearer'), 'documents bearer tokens')
  assert.ok(docs.includes('Bearer <Hasit access token>'), 'describes /api/chat bearer auth accurately')
})

test('API docs include the common error and rate-limit reference', () => {
  for (const phrase of [
    '401 unauthorized',
    '400 invalid_messages',
    '409 request_already_settled',
    '413 payload_too_large',
    '429 rate_limited',
    'Retry-After',
    '60 requests/minute per user',
    '600 requests/minute global',
    'flat rate',
  ]) {
    assert.ok(docs.includes(phrase), `docs include: ${phrase}`)
  }
})
