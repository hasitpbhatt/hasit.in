import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  assertSafeBaseUrl,
  generateReferralCode,
  isPrivateHost,
  normalizeEmail,
  normalizeUsername,
  slugify,
  validateBaseUrl,
  validateBearer,
  validateCapabilities,
  validateEmail,
  validatePassword,
  validateUpstreamModel,
  validateUsername,
} from '../functions/lib/validate'
import { fetchOpenAiModels, validateOpenAiEndpoint } from '../../../src/lib/validator-proxy'
import { aiApp } from '../../../src/apps/ai/index'
import type { Env } from '../../../src/env.d'

const realFetch = globalThis.fetch

test('anonymous validation returns the exact request and upstream response for debugging', async () => {
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ephemeral-test-key')
    return Response.json({ choices: [{ message: { content: 'private completion text' } }] })
  }) as typeof fetch
  try {
    const result = await validateOpenAiEndpoint({
      endpoint: 'https://api.example.com/v1',
      apiKey: 'ephemeral-test-key',
      model: 'example-model',
      prompt: 'private prompt text',
    })
    assert.equal(result.ok, true)
    assert.equal(result.category, 'success')
    assert.equal('upstreamError' in result, false)
    const debug = result.debug
    assert.ok(debug, 'the debug exchange is missing')
    assert.equal(debug.request.method, 'POST')
    assert.equal(debug.request.url, 'https://api.example.com/v1/chat/completions')
    // Raw, not masked: the caller sent this key and is the only recipient.
    assert.equal(debug.request.headers.authorization, 'Bearer ephemeral-test-key')
    assert.deepEqual(JSON.parse(debug.request.body ?? '{}'), {
      model: 'example-model',
      messages: [{ role: 'user', content: 'private prompt text' }],
      max_tokens: 16,
      stream: false,
    })
    assert.equal(debug.response?.status, 200)
    assert.match(debug.response?.body ?? '', /private completion text/)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('validation surfaces the provider error message with the API key redacted', async () => {
  const apiKey = 'sk-ephemeral-secret-1234'
  globalThis.fetch = (async () => Response.json({
    error: {
      message: `Incorrect API key provided: ${apiKey}.`,
      type: 'invalid_request_error',
      code: 'invalid_api_key',
    },
  }, { status: 401 })) as typeof fetch
  try {
    const result = await validateOpenAiEndpoint({
      endpoint: 'https://api.example.com/v1',
      apiKey,
      model: 'example-model',
      prompt: 'test',
    })
    assert.equal(result.ok, false)
    assert.equal(result.status, 401)
    assert.equal(result.category, 'authentication_error')
    // The generic line stays as the headline; the real provider text is extra.
    assert.equal(result.message, 'Authentication failed. Check the API key and endpoint permissions.')
    assert.ok(result.upstreamError, 'provider error message is missing')
    assert.match(result.upstreamError, /Incorrect API key provided/)
    assert.match(result.upstreamError, /invalid_api_key/)
    assert.match(result.upstreamError, /\[redacted\]/)
    assert.equal(result.upstreamError.includes(apiKey), false)
    // The debug exchange is the raw one: the caller sees what was sent/received.
    assert.equal(result.debug?.request.headers.authorization, `Bearer ${apiKey}`)
    assert.match(result.debug?.response?.body ?? '', /Incorrect API key provided/)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('upstream error detail is flattened, stripped of HTML, and length-capped', async () => {
  globalThis.fetch = (async () => new Response(
    `<html><head><style>body{color:red}</style></head><body><h1>Bad Gateway</h1><p>${'x'.repeat(5000)}</p></body></html>`,
    { status: 502, headers: { 'Content-Type': 'text/html' } },
  )) as typeof fetch
  try {
    const result = await validateOpenAiEndpoint({
      endpoint: 'https://api.example.com/v1',
      apiKey: 'ephemeral-test-key',
      model: 'example-model',
      prompt: 'test',
    })
    assert.equal(result.ok, false)
    assert.equal(result.status, 502)
    assert.equal(result.category, 'provider_error')
    assert.ok(result.upstreamError, 'HTML error page was dropped')
    assert.match(result.upstreamError, /Bad Gateway/)
    assert.equal(result.upstreamError.includes('<'), false)
    assert.equal(result.upstreamError.includes('color:red'), false)
    assert.ok(result.upstreamError.length <= 500, `expected <= 500 chars, got ${result.upstreamError.length}`)
    // The raw panel keeps the upstream HTML; only the extracted field is cleaned.
    assert.match(result.debug?.response?.body ?? '', /<html>/)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('model discovery surfaces provider errors with the key redacted', async () => {
  const apiKey = 'sk-model-secret-5678'
  globalThis.fetch = (async () => Response.json({
    error: { message: `Unauthorized key ${apiKey}`, code: 'unauthorized' },
  }, { status: 401 })) as typeof fetch
  try {
    const result = await fetchOpenAiModels({ endpoint: 'https://api.example.com/v1', apiKey })
    assert.equal(result.category, 'authentication_error')
    assert.ok(result.upstreamError, 'provider error message is missing')
    assert.match(result.upstreamError, /Unauthorized key/)
    assert.match(result.upstreamError, /unauthorized/)
    assert.equal(result.upstreamError.includes(apiKey), false)
    assert.match(result.upstreamError, /\[redacted\]/)
    assert.equal(result.debug?.request.url, 'https://api.example.com/v1/models')
    assert.match(result.debug?.response?.body ?? '', /Unauthorized key/)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('invalid JSON responses expose a bounded, redacted upstream excerpt', async () => {
  globalThis.fetch = (async () => new Response(
    `<html>sign in failed for key sk-ephemeral-secret-1234</html>`,
    { status: 200, headers: { 'Content-Type': 'text/html' } },
  )) as typeof fetch
  try {
    const result = await validateOpenAiEndpoint({
      endpoint: 'https://api.example.com/v1',
      apiKey: 'sk-ephemeral-secret-1234',
      model: 'example-model',
      prompt: 'test',
    })
    assert.equal(result.ok, false)
    assert.equal(result.category, 'invalid_response')
    assert.ok(result.upstreamError)
    assert.match(result.upstreamError, /sign in failed/)
    assert.equal(result.upstreamError.includes('sk-ephemeral-secret-1234'), false)
    assert.match(result.debug?.response?.body ?? '', /sign in failed for key sk-ephemeral-secret-1234/)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('model discovery returns bounded OpenAI and generic model IDs with the raw response available', async () => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), 'https://api.example.com/v1/models')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ephemeral-test-key')
    return Response.json({ data: [{ id: 'model-a' }, { id: 'model-b' }, { id: 'model-a' }] })
  }) as typeof fetch
  try {
    const result = await fetchOpenAiModels({ endpoint: 'https://api.example.com/v1', apiKey: 'ephemeral-test-key' })
    assert.deepEqual(result.models, ['model-a', 'model-b'])
    assert.equal(result.category, 'success')
    assert.equal(result.debug?.request.headers.authorization, 'Bearer ephemeral-test-key')
    assert.match(result.debug?.response?.body ?? '', /model-a/)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('model discovery blocks private targets and HTTP redirects before forwarding credentials', async () => {
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response(null, { status: 302, headers: { Location: 'http://api.example.com/models' } })
  }) as typeof fetch
  try {
    const privateResult = await fetchOpenAiModels({ endpoint: 'https://127.0.0.1/v1', apiKey: 'temporary-secret' })
    const redirectResult = await fetchOpenAiModels({ endpoint: 'https://api.example.com/v1', apiKey: 'temporary-secret' })
    assert.equal(privateResult.category, 'blocked_target')
    assert.equal(redirectResult.category, 'blocked_target')
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('anonymous validation blocks HTTP downgrade redirects', async () => {
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response(null, { status: 302, headers: { Location: 'http://api.example.com/other' } })
  }) as typeof fetch
  try {
    const result = await validateOpenAiEndpoint({
      endpoint: 'https://api.example.com/v1',
      apiKey: 'ephemeral-test-key',
      model: 'example-model',
      prompt: 'test',
    })
    assert.equal(result.ok, false)
    assert.equal(result.category, 'blocked_target')
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('anonymous validation rejects metadata/private endpoints and never contacts them', async () => {
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return Response.json({ choices: [{ message: { content: 'unexpected' } }] })
  }) as typeof fetch
  try {
    for (const endpoint of ['https://127.0.0.1/v1', 'https://169.254.169.254/latest/meta-data']) {
      const result = await validateOpenAiEndpoint({ endpoint, apiKey: 'test-key', model: 'm', prompt: 'test' })
      assert.equal(result.ok, false)
      assert.equal(result.category, 'blocked_target')
    }
    assert.equal(calls, 0)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('anonymous validation drops key on a cross-host redirect', async () => {
  let secondAuth: string | null = null
  let calls = 0
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1
    if (calls === 1) return new Response(null, { status: 307, headers: { Location: 'https://redirect.example.net/v1' } })
    secondAuth = new Headers(init?.headers).get('authorization')
    return Response.json({ choices: [{ message: { content: 'OK' } }] })
  }) as typeof fetch
  try {
    const result = await validateOpenAiEndpoint({
      endpoint: 'https://api.example.com/v1', apiKey: 'temporary-secret', model: 'm', prompt: 'test',
    })
    assert.equal(result.ok, true)
    assert.equal(secondAuth, null)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('anonymous validation drops key when a redirect changes origin port', async () => {
  let secondAuth: string | null = null
  let calls = 0
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1
    if (calls === 1) return new Response(null, { status: 307, headers: { Location: 'https://api.example.com:9443/v1' } })
    secondAuth = new Headers(init?.headers).get('authorization')
    return Response.json({ choices: [{ message: { content: 'OK' } }] })
  }) as typeof fetch
  try {
    await validateOpenAiEndpoint({
      endpoint: 'https://api.example.com/v1', apiKey: 'temporary-secret', model: 'm', prompt: 'test',
    })
    assert.equal(secondAuth, null)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('anonymous validation bounds oversized upstream responses in the debug panel', async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({
    choices: [{ message: { content: 'private-completion'.repeat(5_000) } }],
  }))) as typeof fetch
  try {
    const result = await validateOpenAiEndpoint({
      endpoint: 'https://api.example.com/v1', apiKey: 'temporary-secret', model: 'm', prompt: 'test',
    })
    assert.equal(result.ok, false)
    assert.equal(result.category, 'response_too_large')
    // The panel shows what was captured, flags the truncation, and never grows unbounded.
    assert.equal(result.debug?.response?.truncated, true)
    const captured = result.debug?.response?.body ?? ''
    assert.ok(captured.length > 0)
    assert.ok(captured.length <= 64 * 1024)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('Validate page renders the raw request and response for tests and model discovery', () => {
  const page = require('fs').readFileSync('./src/pages/Validate.tsx', 'utf8') as string
  assert.ok(page.includes('result.debug'), 'test result does not render the upstream exchange')
  assert.ok(page.includes('modelResult?.debug'), 'model discovery does not render the upstream exchange')
  assert.ok(page.includes('ExchangePanel'), 'there is no raw exchange panel')
  assert.ok(page.includes('Upstream request / response'), 'the exchange has no visible label')
  assert.ok(page.includes('result.upstreamError'), 'the sanitized summary is no longer rendered')
})

function validationEnv(allowed: boolean): Env {
  const limiter = {
    fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request('https://rate-limiter/consume', init)
      const payload = await request.json() as { key: string; maxRequests: number; windowMs: number }
      assert.match(payload.key, /^rl:ai-validator:/)
      assert.equal(payload.maxRequests, 10)
      return Response.json({ allowed, retryAfter: 30, remaining: allowed ? 9 : 0, reset: 0 })
    },
  }
  return {
    ENVIRONMENT: 'test',
    RATE_LIMITER: { idFromName: () => 'global', get: () => limiter },
  } as unknown as Env
}

test('anonymous AI validation API requires neither session, API token, credits, nor pool DB', async () => {
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { content: 'OK' } }] })) as typeof fetch
  try {
    const response = await aiApp.request('/api/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: 'https://api.example.com/v1', apiKey: 'secret', model: 'm', prompt: 'test' }),
    }, validationEnv(true), { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext)
    assert.equal(response.status, 200)
    assert.equal((await response.json() as { ok: boolean }).ok, true)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('anonymous validation API includes the upstream error detail in its JSON', async () => {
  globalThis.fetch = (async () => Response.json({
    error: { message: 'model example-model does not exist', code: 'model_not_found' },
  }, { status: 404 })) as typeof fetch
  try {
    const response = await aiApp.request('/api/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: 'https://api.example.com/v1', apiKey: 'secret', model: 'example-model', prompt: 'test' }),
    }, validationEnv(true), { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext)
    assert.equal(response.status, 200)
    const body = await response.json() as {
      ok: boolean
      category: string
      upstreamError?: string
      debug?: { response?: { status: number; body: string } | null }
    }
    assert.equal(body.ok, false)
    assert.equal(body.category, 'model_or_endpoint_not_found')
    assert.match(body.upstreamError ?? '', /model example-model does not exist/)
    assert.match(body.upstreamError ?? '', /model_not_found/)
    assert.equal(body.debug?.response?.status, 404)
    assert.match(body.debug?.response?.body ?? '', /model example-model does not exist/)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('anonymous model discovery API returns model IDs without requiring login or pool DB', async () => {
  globalThis.fetch = (async () => Response.json({ data: [{ id: 'example-model' }] })) as typeof fetch
  try {
    const response = await aiApp.request('/api/validate/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: 'https://api.example.com/v1', apiKey: 'secret' }),
    }, validationEnv(true), { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext)
    assert.equal(response.status, 200)
    assert.deepEqual((await response.json() as { models: string[] }).models, ['example-model'])
  } finally {
    globalThis.fetch = realFetch
  }
})

test('anonymous AI validation API rate limits without logging in', async () => {
  const response = await aiApp.request('/api/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: 'https://api.example.com/v1', apiKey: 'secret', model: 'm', prompt: 'test' }),
  }, validationEnv(false), { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext)
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('retry-after'), '30')
})

test('provider monitoring API remains admin-only', async () => {
  const response = await aiApp.request('/api/admin/provider-monitoring', {
    method: 'GET',
  }, validationEnv(true), { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext)
  assert.equal(response.status, 401)
})

test('validateEmail: shape and disposable-domain gate', () => {
  assert.equal(validateEmail('user@example.com'), null)
  assert.equal(validateEmail('  user@example.com  '), null)
  assert.equal(validateEmail('not-an-email'), 'Enter a valid email address.')
  assert.equal(validateEmail('a@b'), 'Enter a valid email address.')
  assert.equal(validateEmail(''), 'Enter a valid email address.')
  assert.equal(validateEmail(null), 'Enter a valid email address.')
  assert.equal(validateEmail(42), 'Enter a valid email address.')
  assert.equal(validateEmail('spam@mailinator.com'), 'Disposable email domains are not allowed.')
  assert.equal(validateEmail('SPAM@MAILINATOR.COM'), 'Disposable email domains are not allowed.')
})

test('validateUsername: 3–24 lowercase/number/underscore', () => {
  assert.equal(validateUsername('alice'), null)
  assert.equal(validateUsername('ab'), 'Username must be 3–24 characters: lowercase letters, numbers, underscores.')
  assert.equal(validateUsername('Has Spaces'), 'Username must be 3–24 characters: lowercase letters, numbers, underscores.')
  assert.equal(validateUsername('Alice'), null, 'case is normalized before validating')
})

test('validatePassword: 8–200 chars', () => {
  assert.equal(validatePassword('12345678'), null)
  assert.equal(validatePassword('short'), 'Password must be at least 8 characters.')
  assert.equal(validatePassword('x'.repeat(201)), 'Password is too long.')
})

test('validateBaseUrl: https required unless http allowed', () => {
  assert.equal(validateBaseUrl('https://api.example.com/v1', false), null)
  assert.equal(validateBaseUrl('http://localhost:8788/v1', true), null)
  assert.equal(validateBaseUrl('http://localhost:8788/v1', false), 'Base URL must use https.')
  assert.equal(validateBaseUrl('ftp://example.com', false), 'Base URL must use https.')
  assert.equal(validateBaseUrl('api.example.com', false), 'Base URL must be an absolute URL (e.g. https://api.example.com/v1).')
  assert.equal(validateBaseUrl('   ', false), 'Base URL is required.')
})

test('validateUpstreamModel / validateBearer: required, bounded', () => {
  assert.equal(validateUpstreamModel('gpt-4o'), null)
  assert.equal(validateUpstreamModel('  '), 'Upstream model name is required.')
  assert.equal(validateUpstreamModel('x'.repeat(121)), 'Upstream model name is too long.')
  assert.equal(validateBearer('sk-abc'), null)
  assert.equal(validateBearer(''), 'Bearer key is required.')
  assert.equal(validateBearer('k'.repeat(501)), 'Bearer key is too long.')
})

test('validateCapabilities: tag shape and cap', () => {
  assert.equal(validateCapabilities(undefined), null)
  assert.equal(validateCapabilities(['coding', 'fast']), null)
  assert.equal(validateCapabilities('coding'), 'Capabilities must be an array of tags.')
  assert.equal(validateCapabilities(Array.from({ length: 9 }, (_, i) => `tag-${i}`)), 'At most 8 capability tags.')
  assert.equal(validateCapabilities(['Bad Tag']), 'Capability tags must be 2–24 chars: lowercase letters, numbers, hyphens.')
})

test('normalizers: trim + lowercase', () => {
  assert.equal(normalizeEmail('  User@Example.COM '), 'user@example.com')
  assert.equal(normalizeUsername('  Alice '), 'alice')
})

test('slugify: human label -> slug', () => {
  assert.equal(slugify('Poolside Laguna'), 'poolside-laguna')
  assert.equal(slugify('  --Hello, World!  '), 'hello-world')
  assert.equal(slugify('x'.repeat(60)).length, 48)
})

test('generateReferralCode: 8 chars from the unambiguous alphabet', () => {
  for (let i = 0; i < 20; i += 1) {
    const code = generateReferralCode()
    assert.match(code, /^[abcdefghjkmnpqrstuvwxyz23456789]{8}$/)
  }
})

// ------------------------------------------------------------ SSRF guard

test('isPrivateHost: flags loopback, private, link-local, and metadata space', () => {
  // IPv4 literals
  assert.equal(isPrivateHost('127.0.0.1'), true)
  assert.equal(isPrivateHost('10.0.0.5'), true)
  assert.equal(isPrivateHost('192.168.1.1'), true)
  assert.equal(isPrivateHost('172.16.0.1'), true)
  assert.equal(isPrivateHost('172.31.255.255'), true)
  assert.equal(isPrivateHost('169.254.169.254'), true, 'cloud metadata IP')
  assert.equal(isPrivateHost('100.64.0.1'), true, 'CGNAT')
  assert.equal(isPrivateHost('0.0.0.0'), true)
  assert.equal(isPrivateHost('224.0.0.1'), true, 'multicast')
  // public IPv4 is allowed
  assert.equal(isPrivateHost('8.8.8.8'), false)
  assert.equal(isPrivateHost('1.1.1.1'), false)
  assert.equal(isPrivateHost('172.32.0.1'), false, 'just outside 172.16/12')
  // IPv6 literals
  assert.equal(isPrivateHost('::1'), true)
  assert.equal(isPrivateHost('::'), true)
  assert.equal(isPrivateHost('fe80::1'), true)
  assert.equal(isPrivateHost('fc00::1'), true)
  assert.equal(isPrivateHost('fd12::1'), true)
  assert.equal(isPrivateHost('::ffff:127.0.0.1'), true, 'IPv4-mapped loopback')
  assert.equal(isPrivateHost('2606:4700:4700::1111'), false, 'public Cloudflare DNS')
  // hostnames
  assert.equal(isPrivateHost('localhost'), true)
  assert.equal(isPrivateHost('metadata.google.internal'), true)
  assert.equal(isPrivateHost('foo.internal'), true)
  assert.equal(isPrivateHost('foo.local'), true)
  assert.equal(isPrivateHost('bar.localhost'), true)
  assert.equal(isPrivateHost('api.example.com'), false)
  // bracketed IPv6 from a URL hostname
  assert.equal(isPrivateHost('[::1]'), true)
  // empty is treated as private (never fetchable)
  assert.equal(isPrivateHost(''), true)
})

test('validateBaseUrl: rejects private hosts at config time unless http is allowed', () => {
  assert.equal(validateBaseUrl('https://127.0.0.1/v1', false), 'Base URL must not point at a private or internal address.')
  assert.equal(validateBaseUrl('https://169.254.169.254', false), 'Base URL must not point at a private or internal address.')
  assert.equal(validateBaseUrl('https://localhost:8080/v1', false), 'Base URL must not point at a private or internal address.')
  assert.equal(validateBaseUrl('https://api.openai.com/v1', false), null)
  // dev: http + private host is allowed so local Ollama/vLLM keep working
  assert.equal(validateBaseUrl('http://localhost:8788/v1', true), null)
})

test('assertSafeBaseUrl: throws on private/internal URLs, allows public', () => {
  assert.throws(() => assertSafeBaseUrl('https://127.0.0.1/v1'), /private or internal/)
  assert.throws(() => assertSafeBaseUrl('http://169.254.169.254/'), /private or internal/)
  assert.throws(() => assertSafeBaseUrl('http://[::1]:8080/'), /private or internal/)
  assert.throws(() => assertSafeBaseUrl('ftp://example.com'), /http\(s\)/)
  assert.throws(() => assertSafeBaseUrl('not-a-url'), /valid absolute URL/)
  assert.doesNotThrow(() => assertSafeBaseUrl('https://api.example.com/v1'))
  assert.doesNotThrow(() => assertSafeBaseUrl('http://api.example.com/v1'))
})
