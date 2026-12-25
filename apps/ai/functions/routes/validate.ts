import { Hono } from 'hono'
import { getClientIP } from '../../../../src/lib/validator.ts'
import { limitRequest } from '../../../../src/lib/rate-limit.ts'
import { fetchOpenAiModels, parseValidationSurface, validateOpenAiEndpoint } from '../../../../src/lib/validator-proxy.ts'
import { readJsonBody } from '../lib/request-body'
import type { Bindings, Variables } from '../lib/types'

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()
const MAX_BODY_BYTES = 8_192
const REQUESTS_PER_MINUTE = 10
const RATE_WINDOW_MS = 60_000

app.post('/api/validate', async (c) => {
  const limited = await limitRequest(
    c.env,
    `rl:ai-validator:${getClientIP(c.req.raw)}`,
    REQUESTS_PER_MINUTE,
    RATE_WINDOW_MS,
  )
  if (!limited.allowed) {
    return c.json(
      { error: 'rate_limited', message: 'Validation limit reached. Try again shortly.' },
      429,
      { 'Retry-After': String(limited.retryAfter), 'Cache-Control': 'no-store' },
    )
  }

  const parsed = await readJsonBody<{
    endpoint?: unknown
    apiKey?: unknown
    model?: unknown
    prompt?: unknown
    surface?: unknown
  }>(c.req.raw, MAX_BODY_BYTES)
  if (!parsed.ok) return c.json({ error: 'payload_too_large', message: 'Validation request is too large.' }, 413, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  const input = parsed.value
  const surface = parseValidationSurface(input?.surface)
  if (
    !input ||
    surface === null ||
    typeof input.endpoint !== 'string' ||
    typeof input.apiKey !== 'string' ||
    typeof input.model !== 'string' ||
    typeof input.prompt !== 'string'
  ) {
    return c.json({ error: 'invalid_input', message: 'Endpoint, API key, model, test prompt, and a known surface are required.' }, 400, {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
  }
  if (
    input.endpoint.length > 2_048 || input.apiKey.length > 4_096 ||
    input.model.length > 128 || input.prompt.length > 1_000 ||
    !input.endpoint.trim() || !input.apiKey || !input.model.trim() || !input.prompt.trim()
  ) {
    return c.json({ error: 'invalid_input', message: 'Check required fields and maximum lengths.' }, 400, {
      'Cache-Control': 'no-store',
    })
  }

  try {
    // This route is intentionally anonymous, unmetered, and isolated from the
    // Hasit pool. The credential exists only in this request's memory.
    const result = await validateOpenAiEndpoint({
      endpoint: input.endpoint.trim(),
      apiKey: input.apiKey,
      model: input.model.trim(),
      prompt: input.prompt.trim(),
      surface,
    })
    // The check itself completed even when the upstream rejected the request;
    // keep diagnostics in the response body rather than treating them as a
    // transport-level failure.
    return c.json(result, 200, {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
  } catch {
    // Never log request input or upstream details: input contains a secret.
    return c.json({
      ok: false,
      latencyMs: 0,
      status: null,
      category: 'internal_error',
      message: 'Validation could not be completed. Please try again.',
    }, 200, { 'Cache-Control': 'no-store' })
  }
})

app.post('/api/validate/models', async (c) => {
  const limited = await limitRequest(
    c.env,
    `rl:ai-validator-models:${getClientIP(c.req.raw)}`,
    REQUESTS_PER_MINUTE,
    RATE_WINDOW_MS,
  )
  if (!limited.allowed) {
    return c.json(
      { error: 'rate_limited', message: 'Model-list limit reached. Try again shortly.' },
      429,
      { 'Retry-After': String(limited.retryAfter), 'Cache-Control': 'no-store' },
    )
  }

  const parsed = await readJsonBody<{ endpoint?: unknown; apiKey?: unknown }>(c.req.raw, MAX_BODY_BYTES)
  if (!parsed.ok) return c.json({ error: 'payload_too_large', message: 'Request is too large.' }, 413, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  const input = parsed.value
  if (!input || typeof input.endpoint !== 'string' || typeof input.apiKey !== 'string' || !input.endpoint.trim() || !input.apiKey) {
    return c.json({ error: 'invalid_input', message: 'Endpoint and API key are required.' }, 400, {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
  }
  if (input.endpoint.length > 2_048 || input.apiKey.length > 4_096) {
    return c.json({ error: 'invalid_input', message: 'Check the endpoint and API key lengths.' }, 400, {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
  }

  try {
    const result = await fetchOpenAiModels({ endpoint: input.endpoint.trim(), apiKey: input.apiKey })
    return c.json(result, 200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  } catch {
    return c.json({ models: [], status: null, category: 'internal_error', message: 'Could not fetch models. You can enter a model name manually.' }, 200, {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
  }
})

export default app
