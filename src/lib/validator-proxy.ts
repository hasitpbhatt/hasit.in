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

/**
 * The exact exchange the validator performed, returned to the caller that
 * supplied the endpoint and credential. Nothing here is logged or persisted:
 * it exists so a failing check can be debugged from the UI instead of guessed
 * at. The Authorization header and upstream body are shown as sent/received.
 */
export type DebugRequest = {
  method: string
  url: string
  headers: Record<string, string>
  body: string | null
}

export type DebugResponse = {
  status: number
  statusText: string
  headers: Record<string, string>
  body: string
  truncated: boolean
}

export type ExchangeDebug = {
  request: DebugRequest
  response: DebugResponse | null
  /** Where the request actually landed after any redirects. */
  finalUrl?: string
  /** Set when the request never produced a response (blocked, timeout, …). */
  error?: { status: number | null; code: string; message: string }
}

export type ValidationResult = {
  ok: boolean
  latencyMs: number
  status: number | null
  category: string
  message: string
  /**
   * What the upstream actually said, when it failed. Extracted from the
   * provider's error payload, with the caller's key redacted, control/HTML
   * stripped, and length bounded. Absent on success.
   */
  upstreamError?: string
  /** Raw request/response for debugging, bounded but not redacted. */
  debug?: ExchangeDebug
}

export type ModelListResult = {
  models: string[]
  status: number | null
  category: string
  message: string
  /** Sanitized upstream error text, same rules as ValidationResult. */
  upstreamError?: string
  /** Raw request/response for debugging, bounded but not redacted. */
  debug?: ExchangeDebug
}

function headersRecord(headers: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  new Headers(headers).forEach((value, name) => {
    out[name] = value
  })
  return out
}

function responseDebug(
  response: Response,
  body: string,
  truncated: boolean,
): DebugResponse {
  return {
    status: response.status,
    statusText: response.statusText,
    headers: headersRecord(response.headers),
    body,
    truncated,
  }
}

/** Longest upstream error text echoed back to the caller. */
const MAX_UPSTREAM_ERROR_CHARS = 500;
/** Most of an error response body we will read before extracting a message. */
const MAX_UPSTREAM_ERROR_BYTES = 16 * 1024;

/** Pull the human-readable message out of a provider's error JSON. */
function extractErrorText(value: unknown, depth = 0): string {
  if (depth > 4 || value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return value
      .slice(0, 3)
      .map((item) => extractErrorText(item, depth + 1))
      .filter(Boolean)
      .join('; ');
  }
  if (typeof value !== 'object') return '';

  const record = value as Record<string, unknown>;
  let message = '';
  for (const key of ['message', 'detail', 'error', 'error_description', 'description', 'reason', 'errors']) {
    if (!(key in record)) continue;
    message = extractErrorText(record[key], depth + 1);
    if (message) break;
  }
  const code = [record.code, record.type, record.status]
    .find((item): item is string => typeof item === 'string' && item.trim().length > 0)
    ?.trim() ?? '';
  if (message && code && !message.includes(code)) return `${message} (${code})`;
  return message || code;
}

/**
 * Turn an upstream error payload into one safe line of debug text.
 *
 * The caller supplied the endpoint and the key, so showing them the provider's
 * own error is not a disclosure — but arbitrary response text can still echo the
 * credential or carry HTML, and this runs on a public anonymous route. Secrets
 * are redacted, HTML is flattened, and the result is capped.
 */
export function sanitizeUpstreamError(raw: string, secrets: readonly string[] = []): string {
  let text = raw;
  for (const secret of secrets) {
    if (secret) text = text.split(secret).join('[redacted]');
  }
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]');
  if (/^\s*<(?:!doctype|html|head|body)\b/i.test(text)) {
    text = text
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]*>/g, ' ');
  }
  // Control characters are exactly what this strips; the range is intentional.
  // eslint-disable-next-line no-control-regex
  text = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length > MAX_UPSTREAM_ERROR_CHARS) {
    text = `${text.slice(0, MAX_UPSTREAM_ERROR_CHARS - 1)}…`;
  }
  return text;
}

/** Extract and sanitize the provider's own error message. */
function upstreamErrorFrom(rawBody: string, apiKey: string): string {
  const trimmed = rawBody.trim();
  if (!trimmed) return '';
  let extracted = trimmed;
  try {
    extracted = extractErrorText(JSON.parse(trimmed)) || trimmed;
  } catch {
    // Not JSON (HTML error page, plain text, empty proxy response).
  }
  return sanitizeUpstreamError(extracted, [apiKey]);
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
  const requestHeaders = {
    Authorization: `Bearer ${input.apiKey}`,
    Accept: 'application/json',
  }
  const debug: ExchangeDebug = {
    request: { method: 'GET', url: endpoint.toString(), headers: headersRecord(requestHeaders), body: null },
    response: null,
  }
  const opened = await forwardValidatorRequest(endpoint.toString(), {
    method: 'GET',
    timeoutMs: 8_000,
    maxRedirects: 2,
    httpsOnly: true,
    allowedHosts: input.allowedHosts,
    headers: requestHeaders,
  })
  if (!opened.ok) {
    debug.error = { status: opened.status, code: opened.code, message: opened.message }
    return { models: [], status: opened.status, category: opened.code, message: opened.message, debug }
  }
  debug.finalUrl = opened.finalUrl

  const status = opened.response.status
  if (!opened.response.ok) {
    const errorBody = await readCapped(opened.response, MAX_UPSTREAM_ERROR_BYTES)
    debug.response = responseDebug(
      opened.response,
      errorBody.ok ? errorBody.text : '',
      errorBody.ok ? errorBody.truncated : false,
    )
    if (!errorBody.ok) {
      debug.error = { status: errorBody.status, code: errorBody.code, message: errorBody.message }
    }
    const upstreamError = errorBody.ok ? upstreamErrorFrom(errorBody.text, input.apiKey) : ''
    const category = status === 401 || status === 403 ? 'authentication_error' : status === 404 ? 'not_found' : 'upstream_error'
    return {
      models: [],
      status,
      category,
      message: status === 401 || status === 403 ? 'Authentication failed. Check the API key and endpoint permissions.' : status === 404 ? 'The models endpoint was not found.' : 'The provider could not return its model list.',
      ...(upstreamError ? { upstreamError } : {}),
      debug,
    }
  }

  const body = await readCapped(opened.response, 256 * 1024)
  if (!body.ok) {
    debug.response = responseDebug(opened.response, '', false)
    debug.error = { status: body.status, code: body.code, message: body.message }
    return { models: [], status, category: body.code, message: body.message, debug }
  }
  debug.response = responseDebug(opened.response, body.text, body.truncated)
  if (body.truncated) return { models: [], status, category: 'response_too_large', message: 'The model list exceeded the 256 KB limit.', debug }

  let parsed: unknown
  try {
    parsed = JSON.parse(body.text)
  } catch {
    const upstreamError = sanitizeUpstreamError(body.text, [input.apiKey])
    return {
      models: [],
      status,
      category: 'invalid_response',
      message: 'The endpoint did not return valid JSON.',
      ...(upstreamError ? { upstreamError } : {}),
      debug,
    }
  }
  const data = parsed && typeof parsed === 'object' ? (parsed as { data?: unknown; models?: unknown }) : null
  const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : []
  const models = [...new Set(rows.map((row) => {
    if (typeof row === 'string') return row
    if (!row || typeof row !== 'object') return ''
    const item = row as { id?: unknown; name?: unknown }
    return typeof item.id === 'string' ? item.id : typeof item.name === 'string' ? item.name : ''
  }).filter((model) => model.length > 0 && model.length <= 256))].slice(0, 500)
  if (!models.length) {
    const upstreamError = upstreamErrorFrom(body.text, input.apiKey)
    return {
      models: [],
      status,
      category: 'empty_model_list',
      message: 'No model IDs were found. You can still enter a model name manually.',
      ...(upstreamError ? { upstreamError } : {}),
      debug,
    }
  }
  return { models, status, category: 'success', message: `Loaded ${models.length} models.`, debug }
}

export type SurfaceId = 'chat' | 'responses' | 'anthropic' | 'decisions'

export const VALIDATION_SURFACES: readonly SurfaceId[] = ['chat', 'responses', 'anthropic', 'decisions']

/** Normalize a caller-supplied surface; missing means the legacy chat check. */
export function parseValidationSurface(value: unknown): SurfaceId | null {
  if (value === undefined) return 'chat'
  return typeof value === 'string' && (VALIDATION_SURFACES as readonly string[]).includes(value)
    ? value as SurfaceId
    : null
}

/** Map any endpoint base to the concrete URL for a surface. */
export function surfaceEndpoint(endpoint: URL, surface: SurfaceId): URL {
  const next = new URL(endpoint.toString())
  const basePath = next.pathname.replace(/\/+$/, '')
  const suffix = surface === 'chat'
    ? ['chat', 'completions']
    : surface === 'responses'
      ? ['responses']
      : surface === 'anthropic'
        ? ['messages']
        : ['decisions']
  const joinedSuffix = suffix.join('/')
  // Accept a URL that already ends in the surface path (plus /v1 on chat).
  const lower = basePath.toLowerCase()
  const already = surface === 'chat'
    ? lower.endsWith(`/${joinedSuffix}`) || lower.endsWith(`/v1/${joinedSuffix}`)
    : lower.endsWith(`/${joinedSuffix}`)
  const path = already ? basePath : `${basePath}/${joinedSuffix}`
  next.pathname = path.startsWith('/') ? path : `/${path}`
  next.search = ''
  next.hash = ''
  return next
}

/** Build the provider-facing request for one validation surface. */
export function buildValidationRequest(input: {
  endpoint: URL
  apiKey: string
  model: string
  prompt: string
  surface: SurfaceId
}): { url: string; headers: Record<string, string>; body: Record<string, unknown> } {
  const url = surfaceEndpoint(input.endpoint, input.surface).toString()
  if (input.surface === 'anthropic') {
    return {
      url,
      headers: {
        'x-api-key': input.apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: {
        model: input.model,
        max_tokens: 16,
        messages: [{ role: 'user', content: input.prompt }],
      },
    }
  }
  if (input.surface === 'decisions') {
    return {
      url,
      headers: {
        'x-api-key': input.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: {
        model: input.model,
        input: input.prompt,
        options: ['pass', 'fail'],
        max_tokens: 16,
      },
    }
  }
  if (input.surface === 'responses') {
    return {
      url,
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: {
        model: input.model,
        input: input.prompt,
        max_output_tokens: 16,
      },
    }
  }
  return {
    url,
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: {
      model: input.model,
      messages: [{ role: 'user', content: input.prompt }],
      max_tokens: 16,
      stream: false,
    },
  }
}

/** Pull the assistant text out of a response in the surface's own shape. */
export function validationOutputText(parsed: unknown, surface: SurfaceId): string | null {
  const record = parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null
  if (!record) return null
  if (surface === 'responses') {
    const direct = typeof record.output_text === 'string' ? record.output_text : ''
    if (direct.trim()) return direct
    const output = Array.isArray(record.output) ? record.output : []
    for (const item of output) {
      if (!item || typeof item !== 'object') continue
      const content = Array.isArray((item as { content?: unknown }).content)
        ? (item as { content?: unknown[] }).content!
        : []
      for (const block of content) {
        if (!block || typeof block !== 'object') continue
        const text = (block as { text?: unknown }).text
        if (typeof text === 'string' && text.trim()) return text
      }
    }
    return null
  }
  if (surface === 'anthropic') {
    const content = Array.isArray(record.content) ? record.content : []
    const text = content
      .filter((block): block is { text: string } => !!block && typeof block === 'object' && typeof (block as { text?: unknown }).text === 'string')
      .map((block) => block.text)
      .join('')
    return text.trim() ? text : null
  }
  if (surface === 'decisions') {
    if (record.decision === undefined || record.decision === null) return null
    return typeof record.decision === 'string' ? record.decision : JSON.stringify(record.decision)
  }
  const choices = Array.isArray(record.choices)
    ? record.choices as Array<{ message?: { content?: unknown } }>
    : []
  const content = choices[0]?.message?.content
  return typeof content === 'string' && content.trim().length > 0 ? content : null
}

/**
 * Perform one bounded check against an OpenAI-compatible endpoint.
 *
 * The result carries a diagnostic summary plus `debug`: the exact request
 * sent and the raw upstream response, bounded by the same byte caps as the
 * parsing path. That exchange is returned only to the caller who supplied the
 * endpoint and key, is never logged or persisted, and the route keeps
 * `Cache-Control: no-store`. On failure, the provider's own error message is
 * also extracted into `upstreamError`.
 */
export async function validateOpenAiEndpoint(input: {
  endpoint: string
  apiKey: string
  model: string
  prompt: string
  surface?: SurfaceId
  allowedHosts?: readonly string[]
}): Promise<ValidationResult> {
  const surface = parseValidationSurface(input.surface)
  if (
    surface === null ||
    input.endpoint.length > 2_048 ||
    input.apiKey.length === 0 || input.apiKey.length > 4_096 ||
    input.model.trim().length === 0 || input.model.length > 128 ||
    input.prompt.trim().length === 0 || input.prompt.length > 1_000
  ) {
    return { ok: false, latencyMs: 0, status: null, category: 'invalid_input', message: 'Check the surface, endpoint, API key, model, and test prompt lengths.' }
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

  const request = buildValidationRequest({
    endpoint,
    apiKey: input.apiKey,
    model: input.model,
    prompt: input.prompt,
    surface,
  })
  const requestHeaders = request.headers
  const requestBody = JSON.stringify(request.body)
  const debug: ExchangeDebug = {
    request: {
      method: 'POST',
      url: request.url,
      headers: headersRecord(requestHeaders),
      body: requestBody,
    },
    response: null,
  }
  const startedAt = Date.now()
  const opened = await forwardValidatorRequest(request.url, {
    method: 'POST',
    timeoutMs: 12_000,
    maxRedirects: 2,
    httpsOnly: true,
    allowedHosts: input.allowedHosts,
    headers: requestHeaders,
    body: requestBody,
  })
  const latencyMs = Date.now() - startedAt

  if (!opened.ok) {
    debug.error = { status: opened.status, code: opened.code, message: opened.message }
    return {
      ok: false,
      latencyMs,
      status: opened.status,
      category: opened.code,
      message: opened.message,
      debug,
    }
  }
  debug.finalUrl = opened.finalUrl

  const status = opened.response.status
  if (!opened.response.ok) {
    const errorBody = await readCapped(opened.response, MAX_UPSTREAM_ERROR_BYTES)
    debug.response = responseDebug(
      opened.response,
      errorBody.ok ? errorBody.text : '',
      errorBody.ok ? errorBody.truncated : false,
    )
    if (!errorBody.ok) {
      debug.error = { status: errorBody.status, code: errorBody.code, message: errorBody.message }
    }
    const upstreamError = errorBody.ok ? upstreamErrorFrom(errorBody.text, input.apiKey) : ''
    const failure = status === 401 || status === 403
      ? ['authentication_error', 'Authentication failed. Check the API key and endpoint permissions.']
      : status === 404
        ? ['model_or_endpoint_not_found', 'The endpoint or model was not found. Check the URL and model name.']
        : status === 429
          ? ['rate_limited', 'The provider rate-limited this validation request. Try again later.']
          : status >= 500
            ? ['provider_error', 'The provider returned a server error. Try again later.']
            : ['request_rejected', 'The provider rejected the validation request. Check the endpoint settings.']
    return {
      ok: false,
      latencyMs,
      status,
      category: failure[0],
      message: failure[1],
      ...(upstreamError ? { upstreamError } : {}),
      debug,
    }
  }

  const body = await readCapped(opened.response, 64 * 1024)
  if (!body.ok) {
    debug.response = responseDebug(opened.response, '', false)
    debug.error = { status: body.status, code: body.code, message: body.message }
    return { ok: false, latencyMs, status, category: body.code, message: body.message, debug }
  }
  debug.response = responseDebug(opened.response, body.text, body.truncated)
  if (body.truncated) {
    return { ok: false, latencyMs, status, category: 'response_too_large', message: 'The endpoint response exceeded the 64 KB validation limit.', debug }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(body.text)
  } catch {
    const upstreamError = sanitizeUpstreamError(body.text, [input.apiKey])
    return {
      ok: false,
      latencyMs,
      status,
      category: 'invalid_response',
      message: 'The endpoint did not return valid JSON.',
      ...(upstreamError ? { upstreamError } : {}),
      debug,
    }
  }
  const content = validationOutputText(parsed, surface)
  if (content === null) {
    const upstreamError = upstreamErrorFrom(body.text, input.apiKey)
    const expected = surface === 'chat' ? 'chat-completion' : surface === 'responses' ? 'Responses' : surface === 'anthropic' ? 'Anthropic Messages' : 'decision'
    return {
      ok: false,
      latencyMs,
      status,
      category: 'invalid_response',
      message: `The response was JSON but did not match the expected ${expected} format.`,
      ...(upstreamError ? { upstreamError } : {}),
      debug,
    }
  }

  return { ok: true, latencyMs, status, category: 'success', message: 'Connection, authentication, model, and response format checks passed.', debug }
}
