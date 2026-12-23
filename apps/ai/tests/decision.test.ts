import assert from 'node:assert/strict'
import test from 'node:test'
import { Hono } from 'hono'
import type { Bindings, Variables } from '../functions/lib/types'
import {
  buildDecisionMessages,
  parseDecisionOutput,
  parseDecisionRequest,
  schemaAllowsObjectRoot,
  validateJsonSchema,
  type DecisionRequest,
} from '../functions/lib/decision'
import { handleDecision } from '../functions/routes/decisions'

function request(value: unknown): DecisionRequest {
  const result = parseDecisionRequest(value)
  if (!result.ok) assert.fail(result.error)
  return result.request
}

function requestError(value: unknown): string {
  const result = parseDecisionRequest(value)
  assert.equal(result.ok, false)
  return result.ok ? '' : result.error
}

const base = { model: 'test-model', input: 'The customer wants a refund.' }

test('parseDecisionRequest: defaults and full option mode', () => {
  const minimal = request(base)
  assert.equal(minimal.max_tokens, 512)
  assert.equal(minimal.temperature, 0)
  assert.equal(minimal.options, undefined)

  const full = request({
    ...base,
    options: ['refund', 'exchange'],
    instructions: 'be strict',
    max_tokens: 128,
    temperature: 0.5,
  })
  assert.deepEqual(full.options, ['refund', 'exchange'])
  assert.equal(full.max_tokens, 128)
  assert.equal(full.temperature, 0.5)
})

test('parseDecisionRequest: rejects malformed contracts', () => {
  assert.match(requestError({}), /model/)
  assert.match(requestError({ model: 'm', input: '   ' }), /input/)
  assert.match(requestError({ ...base, options: [] }), /options/)
  assert.match(requestError({ ...base, options: ['a', 'a'] }), /unique/)
  assert.match(requestError({ ...base, options: ['a'], schema: { type: 'object' } }), /either options or schema/)
  assert.match(requestError({ ...base, schema: {} }), /schema/)
  assert.match(requestError({ ...base, max_tokens: 10_000 }), /max_tokens/)
  assert.match(requestError({ ...base, temperature: 3 }), /temperature/)
})

test('buildDecisionMessages: system rules name the options and schema', () => {
  const withOptions = buildDecisionMessages(request({ ...base, options: ['refund', 'exchange'] }))
  assert.equal(withOptions[0].role, 'system')
  assert.match(String(withOptions[0].content), /"refund", "exchange"/)
  assert.deepEqual(withOptions[1], { role: 'user', content: base.input })

  const withSchema = buildDecisionMessages(request({ ...base, schema: { type: 'object' } }))
  assert.match(String(withSchema[0].content), /JSON Schema/)
  assert.match(String(withSchema[0].content), /"type":"object"/)

  const arraySchema = buildDecisionMessages(request({ ...base, schema: { type: 'array', items: { type: 'string' } } }))
  assert.match(String(arraySchema[0].content), /JSON value/)
  assert.doesNotMatch(String(arraySchema[0].content), /JSON object/)
})

test('parseDecisionOutput: a matching option is canonicalised and metadata kept', () => {
  const req = request({ ...base, options: ['refund', 'exchange'] })
  const outcome = parseDecisionOutput(
    JSON.stringify({ decision: 'REFUND', confidence: 0.9, reasoning: 'customer asked' }),
    req,
  )
  assert.deepEqual(outcome, { ok: true, decision: 'refund', confidence: 0.9, reasoning: 'customer asked' })
})

test('parseDecisionOutput: invalid option, bad JSON and missing decision fail with raw text', () => {
  const req = request({ ...base, options: ['refund', 'exchange'] })
  const wrong = parseDecisionOutput(JSON.stringify({ decision: 'info' }), req)
  assert.equal(wrong.ok, false)
  assert.match(wrong.ok ? '' : wrong.message, /not one of the options/)
  assert.match(wrong.ok ? '' : wrong.raw, /info/)

  const notJson = parseDecisionOutput('I think it is a refund.', req)
  assert.equal(notJson.ok, false)
  assert.match(notJson.ok ? '' : notJson.message, /valid JSON/)

  const missing = parseDecisionOutput(JSON.stringify({ answer: 'refund' }), req)
  assert.equal(missing.ok, false)
  assert.match(missing.ok ? '' : missing.message, /no decision/)
})

test('parseDecisionOutput: markdown fences are unwrapped', () => {
  const req = request(base)
  const outcome = parseDecisionOutput('```json\n{"decision":"yes"}\n```', req)
  assert.deepEqual(outcome, { ok: true, decision: 'yes' })
})

test('parseDecisionOutput: invalid confidence is dropped, not trusted', () => {
  const req = request(base)
  const outcome = parseDecisionOutput(JSON.stringify({ decision: 'yes', confidence: 42 }), req)
  assert.deepEqual(outcome, { ok: true, decision: 'yes' })
})

test('parseDecisionRequest: schemas with unenforceable forms are rejected', () => {
  assert.match(requestError({ ...base, schema: { type: 'array', items: [{ type: 'string' }] } }), /items \(non-object schema\)/)
  assert.match(requestError({ ...base, schema: { type: 'array', items: false } }), /items \(non-object schema\)/)
  assert.match(requestError({ ...base, schema: { type: 'object', properties: { a: false } } }), /properties\.a \(non-object schema\)/)
  assert.match(requestError({ ...base, schema: { type: 'object', properties: 'x' } }), /properties \(not an object\)/)
  assert.match(requestError({ ...base, schema: { type: 'object', required: 'label' } }), /required \(not an array of strings\)/)
  assert.match(requestError({ ...base, schema: { enum: 'x' } }), /enum \(not an array\)/)
  assert.match(requestError({ ...base, schema: { type: 'string', minLength: -1 } }), /minLength \(not a non-negative integer\)/)
  assert.match(requestError({ ...base, schema: { type: 'number', minimum: '1' } }), /minimum \(not a number\)/)
})

test('parseDecisionOutput: prototype keys are not decisions or properties', () => {
  const req = request({ ...base, schema: { type: 'object', required: ['toString'] } })
  const outcome = parseDecisionOutput('{}', req)
  assert.equal(outcome.ok, false)
  assert.match(outcome.ok ? '' : outcome.message, /\$\.toString is required/)
  const free = request(base)
  assert.equal(parseDecisionOutput('{}', free).ok, false)
})

test('parseDecisionOutput: enum compares structurally regardless of key order', () => {
  const req = request({ ...base, schema: { enum: [{ a: 1, b: 2 }] } })
  assert.deepEqual(parseDecisionOutput('{"b":2,"a":1}', req), { ok: true, decision: { b: 2, a: 1 } })
})

test('parseDecisionOutput: schema mode validates any JSON root', () => {
  const arrayReq = request({ ...base, schema: { type: 'array', items: { type: 'string' } } })
  assert.deepEqual(parseDecisionOutput('["a","b"]', arrayReq), { ok: true, decision: ['a', 'b'] })
  const bad = parseDecisionOutput('[1]', arrayReq)
  assert.equal(bad.ok, false)
  assert.match(bad.ok ? '' : bad.message, /\$\[0\] must be of type string/)
})

test('parseDecisionOutput: required is enforced without properties', () => {
  const req = request({ ...base, schema: { type: 'object', required: ['label'] } })
  const outcome = parseDecisionOutput('{}', req)
  assert.equal(outcome.ok, false)
  assert.match(outcome.ok ? '' : outcome.message, /\$\.label is required/)
})

test('parseDecisionRequest: schemas using unsupported keywords are rejected', () => {
  assert.match(
    requestError({ ...base, schema: { type: 'object', properties: { name: { type: 'string', pattern: '^a' } } } }),
    /unsupported keywords: pattern/,
  )
  assert.match(requestError({ ...base, schema: { oneOf: [{ type: 'string' }] } }), /oneOf/)
  assert.match(requestError({ ...base, schema: { type: 'wat' } }), /type: wat/)
  assert.match(
    requestError({ ...base, schema: { type: 'object', additionalProperties: { type: 'string' } } }),
    /additionalProperties \(object form\)/,
  )
  // The supported subset still passes.
  assert.doesNotThrow(() => request({ ...base, schema: { type: 'object', properties: { label: { type: 'string', maxLength: 3 } } } }))
})

test('parseDecisionOutput: schema mode returns the validated object', () => {
  const req = request({
    ...base,
    schema: {
      type: 'object',
      required: ['label'],
      additionalProperties: false,
      properties: { label: { type: 'string', enum: ['yes', 'no'] } },
    },
  })
  const good = parseDecisionOutput(JSON.stringify({ label: 'yes' }), req)
  assert.deepEqual(good, { ok: true, decision: { label: 'yes' } })

  const bad = parseDecisionOutput(JSON.stringify({ label: 'maybe' }), req)
  assert.equal(bad.ok, false)
  assert.match(bad.ok ? '' : bad.message, /\$\.label/)
})

test('validateJsonSchema: covers the documented subset and ignores unknown keywords', () => {
  const schema = {
    type: 'object',
    required: ['items'],
    properties: {
      items: { type: 'array', minItems: 1, items: { type: 'integer', minimum: 1 } },
      note: { type: 'string', maxLength: 3 },
    },
    additionalProperties: false,
    $comment: 'ignored',
  }
  assert.equal(validateJsonSchema({ items: [1, 2], note: 'ok' }, schema), null)
  assert.match(validateJsonSchema({}, schema) ?? '', /\$\.items is required/)
  assert.match(validateJsonSchema({ items: [] }, schema) ?? '', /at least 1 items/)
  assert.match(validateJsonSchema({ items: [0] }, schema) ?? '', /\$\.items\[0\] must be >= 1/)
  assert.match(validateJsonSchema({ items: [1], note: 'toolong' }, schema) ?? '', /longer than 3/)
  assert.match(validateJsonSchema({ items: [1], extra: true }, schema) ?? '', /\$\.extra is not allowed/)
  assert.equal(validateJsonSchema('anything', { type: ['string', 'null'] }), null)
  assert.match(validateJsonSchema(42, { type: ['string', 'null'] }) ?? '', /must be of type/)
})

test('validateJsonSchema: bounds recursion depth', () => {
  let schema: unknown = { type: 'object' }
  let value: unknown = {}
  for (let depth = 0; depth < 100; depth += 1) {
    schema = { type: 'object', properties: { child: schema } }
    value = { child: value }
  }
  assert.match(validateJsonSchema(value, schema) ?? '', /nested too deeply/)
})

function appWith(dispatch: (init: RequestInit) => Promise<Response>) {
  const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()
  app.post('/v1/decisions', (c) => handleDecision(c, dispatch))
  return app
}

function completion(content: string, extra: Record<string, unknown> = {}) {
  return Response.json({
    choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    freellm: { request_id: 'req_1', credits_charged: 15 },
    ...extra,
  })
}

test('POST /v1/decisions with an array schema omits json_object and returns the array', async () => {
  let sent: Record<string, unknown> | null = null
  const app = appWith(async (init) => {
    sent = JSON.parse(String(init.body)) as Record<string, unknown>
    return completion('["refund","escalate"]')
  })
  const response = await app.request('/v1/decisions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...base, schema: { type: 'array', items: { type: 'string' } } }),
  })
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json() as { decision: unknown }).decision, ['refund', 'escalate'])
  const dispatched = sent as Record<string, unknown> | null
  assert.ok(dispatched, 'the model call was not dispatched')
  assert.equal((dispatched as Record<string, unknown>).response_format, undefined)
  assert.doesNotMatch(String((dispatched as { messages: Array<{ content: unknown }> }).messages[0].content), /JSON object/)
})

test('POST /v1/decisions returns the validated decision with usage and receipt', async () => {
  let sent: Record<string, unknown> | null = null
  const app = appWith(async (init) => {
    sent = JSON.parse(String(init.body)) as Record<string, unknown>
    return completion(JSON.stringify({ decision: 'refund', confidence: 0.8 }))
  })
  const response = await app.request('/v1/decisions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': 'fl_test' },
    body: JSON.stringify({ ...base, options: ['refund', 'exchange'] }),
  })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    decision: 'refund',
    confidence: 0.8,
    model: 'test-model',
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    hasit: { request_id: 'req_1', credits_charged: 15 },
  })
  assert.ok(sent, 'the model call was not dispatched')
  const dispatched = sent as Record<string, unknown>
  assert.deepEqual(dispatched.response_format, { type: 'json_object' })
  assert.equal(dispatched.stream, false)
  assert.equal((dispatched.messages as unknown[]).length, 2)
})

test('POST /v1/decisions surfaces invalid model output as 422 with bounded raw text', async () => {
  const app = appWith(async () => completion(JSON.stringify({ decision: 'nope' })))
  const response = await app.request('/v1/decisions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...base, options: ['refund', 'exchange'] }),
  })
  assert.equal(response.status, 422)
  const body = await response.json() as {
    error: { code: string; message: string }
    raw: string
    usage?: { total_tokens: number }
    hasit?: { request_id: string }
  }
  assert.equal(body.error.code, 'invalid_decision')
  assert.match(body.raw, /nope/)
  // The call was already settled, so the failure carries the receipt.
  assert.equal(body.usage?.total_tokens, 15)
  assert.equal(body.hasit?.request_id, 'req_1')
})

test('POST /v1/decisions validates its own request and passes gateway errors through', async () => {
  const app = appWith(async () => new Response(
    JSON.stringify({ error: { message: 'Rate limit exceeded.', type: 'rate_limit_error' } }),
    { status: 429, headers: { 'Content-Type': 'application/json' } },
  ))
  const bad = await app.request('/v1/decisions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'm' }),
  })
  assert.equal(bad.status, 400)
  const badBody = await bad.json() as { error: { code: string; message: string } }
  assert.equal(badBody.error.code, 'invalid_request')
  assert.match(badBody.error.message, /input/)

  const limited = await app.request('/v1/decisions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(base),
  })
  assert.equal(limited.status, 429)
  assert.equal((await limited.json() as { error: { message: string } }).error.message, 'Rate limit exceeded.')
})

test('POST /v1/decisions enum-only non-object schema omits json_object', async () => {
  let sent: Record<string, unknown> | null = null
  const app = appWith(async (init) => {
    sent = JSON.parse(String(init.body)) as Record<string, unknown>
    return completion('"refund"')
  })
  const response = await app.request('/v1/decisions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...base, schema: { enum: ['refund', 'escalate'] } }),
  })
  assert.equal(response.status, 200)
  assert.equal((await response.json() as { decision: unknown }).decision, 'refund')
  const dispatched = sent as Record<string, unknown> | null
  assert.ok(dispatched, 'the model call was not dispatched')
  assert.equal((dispatched as Record<string, unknown>).response_format, undefined)
})

test('schemaAllowsObjectRoot: enum entries decide without a type', () => {
  assert.equal(schemaAllowsObjectRoot({ enum: ['a', 'b'] }), false)
  assert.equal(schemaAllowsObjectRoot({ enum: [{ a: 1 }] }), true)
  assert.equal(schemaAllowsObjectRoot({ enum: ['a', { b: 2 }] }), true)
  assert.equal(schemaAllowsObjectRoot({ type: ['object', 'null'] }), true)
  assert.equal(schemaAllowsObjectRoot({ type: 'array' }), false)
  assert.equal(schemaAllowsObjectRoot(undefined), true)
})
