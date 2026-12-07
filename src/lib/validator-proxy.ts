import { openPublicUrl, readCapped, type OpenUrlOptions } from './outbound.ts'

/** Shared outbound boundary for both the standalone validator and AI Validate. */
export async function forwardValidatorRequest(
  target: string,
  options: OpenUrlOptions & { allowedHosts?: readonly string[] },
) {
  return openPublicUrl(target, {
    ...options,
    // A validator is not a general-purpose redirect service. Keep redirects
    // bounded even for legacy callers.
    maxRedirects: Math.min(options.maxRedirects ?? 3, 3),
  })
}

export type ValidationResult = {
  ok: boolean
  latencyMs: number
  status: number | null
  category: string
  message: string
}

export type ModelListResult = {
  models: string[]
  status: number | null
  category: string
  message: string
}

/** Discover model IDs from a bounded OpenAI-compatible `/models` response. */
export async function fetchOpenAiModels(input: {
  endpoint: string
  apiKey: string
  allowedHosts?: readonly string[]
}): Promise<ModelListResult> {
  if (input.endpoint.length > 2_048 || input.apiKey.length === 0 || input.apiKey.length > 4_096) {
    return { models: [], status: null, category: 'invalid_input', message: 'Check the endpoint and API key lengths.' }
  }

  let endpoint: URL
  try {
    endpoint = new URL(input.endpoint)
  } catch {
    return { models: [], status: null, category: 'invalid_endpoint', message: 'Enter a valid absolute HTTPS endpoint.' }
  }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    return { models: [], status: null, category: 'invalid_endpoint', message: 'Use an HTTPS endpoint without embedded credentials, query parameters, or a fragment.' }
  }

  const basePath = endpoint.pathname.replace(/\/+$/, '')
  endpoint.pathname = `${basePath}/models`.startsWith('/') ? `${basePath}/models` : `/${basePath}/models`
  const opened = await forwardValidatorRequest(endpoint.toString(), {
    method: 'GET',
    timeoutMs: 8_000,
    maxRedirects: 2,
    httpsOnly: true,
    allowedHosts: input.allowedHosts,
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
      Accept: 'application/json',
    },
  })
  if (!opened.ok) {
    return { models: [], status: opened.status, category: opened.code, message: opened.message }
  }

  const status = opened.response.status
  if (!opened.response.ok) {
    await opened.response.body?.cancel()
    const category = status === 401 || status === 403 ? 'authentication_error' : status === 404 ? 'not_found' : 'upstream_error'
    return { models: [], status, category, message: status === 401 || status === 403 ? 'Authentication failed. Check the API key and endpoint permissions.' : status === 404 ? 'The models endpoint was not found.' : 'The provider could not return its model list.' }
  }

  const body = await readCapped(opened.response, 256 * 1024)
  if (!body.ok) return { models: [], status, category: body.code, message: body.message }
  if (body.truncated) return { models: [], status, category: 'response_too_large', message: 'The model list exceeded the 256 KB limit.' }

  let parsed: unknown
  try {
    parsed = JSON.parse(body.text)
  } catch {
    return { models: [], status, category: 'invalid_response', message: 'The endpoint did not return valid JSON.' }
  }
  const data = parsed && typeof parsed === 'object' ? (parsed as { data?: unknown; models?: unknown }) : null
  const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : []
  const models = [...new Set(rows.map((row) => {
    if (typeof row === 'string') return row
    if (!row || typeof row !== 'object') return ''
    const item = row as { id?: unknown; name?: unknown }
    return typeof item.id === 'string' ? item.id : typeof item.name === 'string' ? item.name : ''
  }).filter((model) => model.length > 0 && model.length <= 256))].slice(0, 500)
  if (!models.length) return { models: [], status, category: 'empty_model_list', message: 'No model IDs were found. You can still enter a model name manually.' }
  return { models, status, category: 'success', message: `Loaded ${models.length} models.` }
}

/**
 * Perform one bounded OpenAI-compatible chat completion check. The result is
 * deliberately diagnostic only: response content, headers, endpoint, and the
 * caller's credential are never returned or persisted.
 */
export async function validateOpenAiEndpoint(input: {
  endpoint: string
  apiKey: string
  model: string
  prompt: string
  allowedHosts?: readonly string[]
}): Promise<ValidationResult> {
  if (
    input.endpoint.length > 2_048 ||
    input.apiKey.length === 0 || input.apiKey.length > 4_096 ||
    input.model.trim().length === 0 || input.model.length > 128 ||
    input.prompt.trim().length === 0 || input.prompt.length > 1_000
  ) {
    return { ok: false, latencyMs: 0, status: null, category: 'invalid_input', message: 'Check the endpoint, API key, model, and test prompt lengths.' }
  }

  let endpoint: URL
  try {
    endpoint = new URL(input.endpoint)
  } catch {
    return { ok: false, latencyMs: 0, status: null, category: 'invalid_endpoint', message: 'Enter a valid absolute HTTPS endpoint.' }
  }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    return { ok: false, latencyMs: 0, status: null, category: 'invalid_endpoint', message: 'Use an HTTPS endpoint without embedded credentials, query parameters, or a fragment.' }
  }

  const basePath = endpoint.pathname.replace(/\/+$/, '')
  const chatCompletionPath = ['chat', 'completions'].join('/')
  const completionPath = endpoint.pathname.toLowerCase().endsWith(`/${chatCompletionPath}`)
    ? basePath
    : `${basePath}/${chatCompletionPath}`
  endpoint.pathname = completionPath.startsWith('/') ? completionPath : `/${completionPath}`
  endpoint.search = ''
  endpoint.hash = ''

  const startedAt = Date.now()
  const opened = await forwardValidatorRequest(endpoint.toString(), {
    method: 'POST',
    timeoutMs: 12_000,
    maxRedirects: 2,
    httpsOnly: true,
    allowedHosts: input.allowedHosts,
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      model: input.model,
      messages: [{ role: 'user', content: input.prompt }],
      max_tokens: 16,
      stream: false,
    }),
  })
  const latencyMs = Date.now() - startedAt

  if (!opened.ok) {
    return {
      ok: false,
      latencyMs,
      status: opened.status,
      category: opened.code,
      message: opened.message,
    }
  }

  const status = opened.response.status
  const body = opened.response.ok
    ? await readCapped(opened.response, 64 * 1024)
    : { ok: true as const, text: '', truncated: false }
  if (!body.ok) {
    return { ok: false, latencyMs, status, category: body.code, message: body.message }
  }
  if (body.truncated) {
    return { ok: false, latencyMs, status, category: 'response_too_large', message: 'The endpoint response exceeded the 64 KB validation limit.' }
  }
  if (!opened.response.ok) {
    const failure = status === 401 || status === 403
      ? ['authentication_error', 'Authentication failed. Check the API key and endpoint permissions.']
      : status === 404
        ? ['model_or_endpoint_not_found', 'The endpoint or model was not found. Check the URL and model name.']
        : status === 429
          ? ['rate_limited', 'The provider rate-limited this validation request. Try again later.']
          : status >= 500
            ? ['provider_error', 'The provider returned a server error. Try again later.']
            : ['request_rejected', 'The provider rejected the validation request. Check the endpoint settings.']
    return { ok: false, latencyMs, status, category: failure[0], message: failure[1] }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(body.text)
  } catch {
    return { ok: false, latencyMs, status, category: 'invalid_response', message: 'The endpoint did not return valid JSON.' }
  }
  const content = (parsed as { choices?: Array<{ message?: { content?: unknown } }> } | null)
    ?.choices?.[0]?.message?.content
  if (typeof content !== 'string' || content.trim().length === 0) {
    return { ok: false, latencyMs, status, category: 'invalid_response', message: 'The response was JSON but did not match the expected chat-completion format.' }
  }

  return { ok: true, latencyMs, status, category: 'success', message: 'Connection, authentication, model, and response format checks passed.' }
}
