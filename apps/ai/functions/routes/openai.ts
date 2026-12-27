// The OpenAI-compatible surface — /v1.
//
//   GET  /v1/models              the catalog in OpenAI's shape (public)
//   POST /v1/chat/completions    chat through The Pool, billed 1:1 on tokens
//   POST /v1/responses           Responses API compatibility adapter
//   POST /v1/messages            Anthropic Messages API compatibility adapter
//   POST /v1/decisions           validated structured decision from a pool model
//
// Auth: session cookie, `Authorization: Bearer fl_…`, or `x-api-key: fl_…`
// (the Anthropic SDK shape; see routes/apikeys.ts and aiGatewayAuthMiddleware).
// The wire contract is OpenAI's, so the OpenAI SDKs and every
// OpenAI-compatible tool work unchanged with:
//   new OpenAI({ baseURL: 'https://ai.hasit.in/v1', apiKey: 'fl_…' })
//
// Every request uses the admin-managed upstream pool: reserve, failover
// across provider configs, settle on provider-reported usage (flat rate as
// the fallback). Bearer tokens are plain credentials; they bill pool credits.

import { Hono, type Context } from 'hono'
import { aiGatewayAuthMiddleware, getCentralUser, getTokenId, canAccessCentralUserModel } from '../lib/middleware'
import { cors } from 'hono/cors'
import { GATEWAY_CORS_OPTIONS } from '../lib/gateway-cors'
import { computeSpendable, placeHold, settleRequest, IMAGE_RESERVE_TOKENS, resolveMaxOutputTokens, type Usage } from '../lib/metering'
import { MAX_MESSAGE_TEXT_CHARS, contentImageCount, contentTextLength, parseOpenAiMessages } from '../lib/openai-messages'
import { aliasSupportsTools, aliasSupportsVision, estimateAliasReserve, loadAlias, openCall, recordOutcome } from '../lib/providers'
import {
  addToolCapability,
  finalizeToolCalls,
  finishReasonForToolCalls,
  mergeToolCallDelta,
  messagesUseTools,
  parseParallelToolCalls,
  parseToolChoice,
  parseTools,
  validateNativeToolCalls,
  type ToolCall,
} from '../lib/tools'
import { newId } from '../lib/crypto'
import { readJsonBody } from '../lib/request-body'
import { allowRequest } from '../lib/ratelimit'
import { EMPTY_COMPLETION_REASON, isBillableCompletion } from '../lib/completion'
import { tierGatedMessage } from '../lib/tiers'
import { recordProviderStreamLifecycleFailure } from '../lib/telemetry'
import {
  reserveResponsesIdempotency,
  responsesBillingRequestId,
  canRetryResponsesReservationAfterFailure,
  isResponsesPreSettlementErrorStatus,
} from '../lib/responses-idempotency'
import type { Bindings, Variables } from '../lib/types'
import {
  parseChatResponseFormat,
  parseResponsesRequest,
  toResponseObject,
  type ChatResponseFormat,
  type ResponseTextFormat,
  type ResponsesChatRequest,
} from '../lib/responses-compat'
import { gatewayAuthHeader } from '../lib/gateway-auth'
import { internalSurfaceHeaders, surfaceForRequest } from '../lib/usage-attribution'
import { registerAnthropicRoutes } from './anthropic'
import { registerDecisionRoutes } from './decisions'

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()

app.use('/v1/*', cors(GATEWAY_CORS_OPTIONS))

// Keep the shared gateway auth middleware protocol-neutral while giving the
// OpenAI-shaped surfaces an OpenAI-shaped 401 envelope.
const openAiGatewayAuth = async (
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  next: () => Promise<void>,
) => {
  const maybeResponse = await aiGatewayAuthMiddleware(c, next)
  if (maybeResponse instanceof Response && maybeResponse.status === 401) {
    const body = await maybeResponse.clone().json().catch(() => null) as { message?: unknown } | null
    const hasCredential = c.req.header('Authorization') !== undefined || c.req.header('x-api-key') !== undefined
    const message = !hasCredential
      ? 'Missing API key. Send Authorization: Bearer fl_… or x-api-key: fl_….'
      : typeof body?.message === 'string'
        ? body.message
        : 'Sign in to continue.'
    c.res = c.json(openAiBody('invalid_request_error', message, 'unauthorized'), 401)
  }
}

// A single shared token fronts every fitness scan, so cap both the caller and
// the service. The global ceiling protects upstream quotas from a runaway
// client; the per-user ceiling keeps one account from starving the rest.
const V1_USER_RATE_LIMIT = 60
const V1_GLOBAL_RATE_LIMIT = 600
const V1_RATE_WINDOW_SECONDS = 60

// Fitness aborts a scan at 60s. Leave headroom for response parsing and
// settlement by capping the whole upstream failover walk for non-stream calls.
// First-party in-process callers (Quizify) may raise it per request via the
// x-freellm-deadline-ms header, clamped to V1_MAX_DEADLINE_MS.
const V1_NON_STREAM_DEADLINE_MS = 50_000
const V1_MAX_DEADLINE_MS = 115_000

/** OpenAI's error envelope, so SDKs surface a useful message instead of "undefined". */
const openAiBody = (type: string, message: string, code: string | null = null) => ({ error: { message, type, code } })

/** Extracts a JSON payload from an OpenAI-compatible SSE data line. */
function parseSseLine(line: string): Record<string, unknown> | null {
  if (!line.startsWith('data:')) return null
  const payload = line.slice(5).trim()
  if (!payload || payload === '[DONE]') return null
  try {
    return JSON.parse(payload) as Record<string, unknown>
  } catch {
    return null
  }
}

function usageFromChunk(chunk: Record<string, unknown>): Usage | null {
  const usage = chunk.usage as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined
  if (!usage) return null
  const { prompt_tokens: input, completion_tokens: output, total_tokens: total } = usage
  if (typeof input !== 'number' || typeof output !== 'number' || typeof total !== 'number') return null
  return { input, output, total }
}

// ------------------------------------------------------------- models list

app.get('/v1/models', async (c) => {
  // Alias capabilities plus the capabilities advertised by every active
  // provider config, so a model is marked `vision` when at least one config
  // can actually accept images.
  const rows = await c.env.DB.prepare(
    `SELECT m.slug, m.label, m.description, m.access_tier, m.scoped_only,
            m.capabilities, up.status AS provider_status,
            up.cooldown_until AS provider_cooldown_until,
            (SELECT COUNT(*) FROM freellm_upstream_keys k
              WHERE k.upstream_provider_id = up.id
                AND k.status != 'disabled'
                AND (k.cooldown_until IS NULL OR k.cooldown_until <= ?)) AS usable_keys,
            um.capabilities AS um_capabilities
     FROM freellm_models m
     LEFT JOIN freellm_model_providers mp ON mp.model_id = m.id AND mp.active = 1
     LEFT JOIN freellm_upstream_providers up ON up.id = mp.upstream_provider_id
     LEFT JOIN freellm_upstream_models um
       ON um.upstream_provider_id = mp.upstream_provider_id
      AND um.upstream_model = mp.upstream_model
     WHERE m.active = 1
     ORDER BY m.sort_order, m.slug`,
  )
    .bind(Date.now())
    .all<{
      slug: string
      label: string
      description: string | null
      access_tier: string
      scoped_only: number
      capabilities: string | null
      provider_status: 'unknown' | 'live' | 'slow' | 'down' | 'disabled' | null
      provider_cooldown_until: number | null
      usable_keys: number | null
      um_capabilities: string | null
    }>()

  const bySlug = new Map<
    string,
    {
      id: string
      object: 'model'
      created: number
      owned_by: string
      access_tier: string
      scoped_only: number
      description?: string
      capabilities: Set<string>
      visionServable: boolean
      toolsServable: boolean
    }
  >()

  const now = Date.now()
  for (const row of rows.results) {
    let entry = bySlug.get(row.slug)
    if (!entry) {
      entry = {
        id: row.slug,
        object: 'model',
        created: 0,
        owned_by: 'freellm',
        access_tier: row.access_tier,
        scoped_only: row.scoped_only,
        ...(row.description ? { description: row.description } : {}),
        capabilities: new Set(parseCapabilities(row.capabilities)),
        visionServable: false,
        toolsServable: false,
      }
      bySlug.set(row.slug, entry)
    }
    const configServes =
      row.provider_status != null &&
      row.provider_status !== 'disabled' &&
      (row.provider_cooldown_until == null || row.provider_cooldown_until <= now) &&
      (row.usable_keys ?? 0) > 0
    if (configServes) {
      for (let capability of parseCapabilities(row.um_capabilities)) {
        if (capability === 'vision') entry.visionServable = true
        if (capability === 'tools' || capability === 'tools-shim') {
          entry.toolsServable = true
          capability = 'tools'
        }
        entry.capabilities.add(capability)
      }
    }
  }

  return c.json({
    object: 'list',
    data: Array.from(bySlug.values()).map(({ capabilities, visionServable, toolsServable, ...entry }) => ({
      ...entry,
      capabilities: Array.from(capabilities)
        .filter((capability) => capability !== 'vision' || visionServable)
        .filter((capability) => capability !== 'tools' || toolsServable)
        .filter((capability) => capability !== 'tools-shim')
        .sort(),
    })),
  })
})

// OpenAI Responses API compatibility: this first iteration is intentionally
// synchronous/non-streaming and maps into the same authenticated, metered chat
// completion path. Unsupported stateful/tools/streaming fields fail explicitly.
app.post('/v1/responses', openAiGatewayAuth, async (c) => {
  const parsedBody = await readJsonBody<unknown>(c.req.raw)
  if (!parsedBody.ok) {
    return c.json(openAiBody('invalid_request_error', 'Request body is too large.', 'payload_too_large'), 413)
  }
  const parsed = parseResponsesRequest(parsedBody.value)
  if (!parsed.ok) {
    return c.json(openAiBody('invalid_request_error', parsed.error, 'invalid_request'), 400)
  }

  const key = c.req.header('Idempotency-Key')
  if (key && !/^[\w.-]{1,128}$/.test(key)) {
    return c.json(openAiBody('invalid_request_error', 'Idempotency-Key must be 1–128 letters, digits, dots, underscores, or hyphens.', 'invalid_idempotency_key'), 400)
  }
  const user = getCentralUser(c)
  const requestHash = key ? await idempotencyDigest(user.id, JSON.stringify(parsed.request)) : null
  const response = await runResponsesCompletion(c, parsed.request, {
    instructions: parsed.instructions,
    textFormat: parsed.textFormat,
    userId: user.id,
    idempotencyKey: key ?? null,
    requestHash,
  })
  return response
})

async function runResponsesCompletion(
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  request: ResponsesChatRequest,
  options: {
    instructions: string | null
    textFormat: ResponseTextFormat | null
    userId: string
    idempotencyKey: string | null
    requestHash: string | null
  },
): Promise<Response> {
  const { idempotencyKey: key, requestHash, userId } = options
  const cacheKey = key ? await idempotencyDigest(userId, key) : null
  // The cache row owns the request ID for the lifetime of this idempotency
  // reservation. Do not derive it from the key: usage events outlive the
  // 24-hour cache, and a reused/expired key must not collide with old billing.
  let requestId = ''
  let pending = false
  let dispatched = false
  let safeToRetry = true

  try {
    if (key && requestHash) {
      if (!cacheKey) throw new Error('Idempotency key digest is missing')
      const reserved = await reserveResponsesIdempotency(c.env.DB, {
        userId,
        cacheKey,
        requestHash,
        createdAt: Date.now(),
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      })
      if (reserved.kind === 'conflict') {
        return c.json(openAiBody('invalid_request_error', 'This Idempotency-Key was already used with a different request.', 'idempotency_conflict'), 409)
      }
      if (reserved.kind === 'replay') {
        return c.json(JSON.parse(reserved.responseJson), 200, {
          'Cache-Control': 'no-store',
          'Idempotency-Replayed': 'true',
        })
      }
      if (reserved.kind === 'in_progress') {
        return c.json(openAiBody('request_in_progress', 'A request with this Idempotency-Key is still in progress.', 'idempotency_in_progress'), 409, { 'Retry-After': '2' })
      }
      requestId = reserved.requestId
      pending = true
      await c.env.DB.prepare('DELETE FROM freellm_responses_cache WHERE expires_at <= ?')
        .bind(Date.now()).run().catch(() => {})
    } else {
      requestId = newId()
    }

    dispatched = true
    safeToRetry = false
    const chatResponse = await app.request('/v1/chat/completions', {
      method: 'POST',
      headers: {
        ...gatewayAuthHeader(c.req.raw.headers),
        ...internalSurfaceHeaders('responses'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: request.model,
        messages: request.messages,
        max_tokens: request.max_tokens,
        temperature: request.temperature,
        top_p: request.top_p,
        stream: false,
        response_format: request.response_format
          ? request.response_format.type === 'json_object'
            ? { type: 'json_object' }
            : request.response_format
          : undefined,
        ...(request.tools && request.tools.length > 0 ? { tools: request.tools } : {}),
        ...(request.tool_choice !== undefined ? { tool_choice: request.tool_choice } : {}),
        ...(request.parallel_tool_calls !== undefined
          ? { parallel_tool_calls: request.parallel_tool_calls }
          : {}),
        request_id: requestId,
      }),
    }, c.env)

    if (!chatResponse.ok) {
      // These statuses occur before any billable completion is settled. Keep
      // uncertain 5xx/409 outcomes reserved: retrying could repeat an already
      // settled request whose response was lost between settlement and cache.
      if (isResponsesPreSettlementErrorStatus(chatResponse.status)) {
        safeToRetry = true
      } else if (cacheKey) {
        let settlement: { status: string } | null = null
        let settlementLookupSucceeded = true
        try {
          settlement = await c.env.DB.prepare(
            'SELECT status FROM freellm_usage_events WHERE request_id = ? AND user_id = ?',
          ).bind(await responsesBillingRequestId(userId, requestId), userId)
            .first<{ status: string }>()
        } catch (error) {
          settlementLookupSucceeded = false
          console.error('[v1/responses] settlement lookup failed', requestId, error)
        }
        safeToRetry = canRetryResponsesReservationAfterFailure(
          chatResponse.status,
          settlement,
          settlementLookupSucceeded,
        )
      }
      return chatResponse
    }
    const completion = await chatResponse.json().catch(() => null) as Record<string, unknown> | null
    const result = completion && toResponseObject(completion, {
      instructions: options.instructions,
      textFormat: options.textFormat,
      temperature: request.temperature,
      top_p: request.top_p,
      tools: request.tools,
      toolChoice: request.tool_choice,
      parallelToolCalls: request.parallel_tool_calls,
    })
    if (!result) {
      return c.json(openAiBody('server_error', 'The AI gateway returned an invalid completion.', 'invalid_upstream_response'), 502)
    }
    if (cacheKey && requestHash) {
      try {
        const stored = await c.env.DB.prepare(
          `UPDATE freellm_responses_cache SET status = 'complete', response_json = ?
           WHERE user_id = ? AND idempotency_key = ? AND request_hash = ? AND status = 'pending'`,
        ).bind(JSON.stringify(result), userId, cacheKey, requestHash).run()
        if ((stored.meta?.changes ?? 0) > 0) pending = false
        else console.error('[v1/responses] idempotency result was not persisted', requestId)
      } catch (error) {
        // The chat request is already settled. Return its answer, but retain
        // the pending key so a retry cannot dispatch and bill it again.
        console.error('[v1/responses] idempotency result persistence failed', requestId, error)
      }
    }
    return c.json(result, 200, {
      'Cache-Control': 'no-store',
      ...(typeof completion?.freellm === 'object' && completion.freellm !== null
        ? { 'X-Hasit-Usage': JSON.stringify(completion.freellm) }
        : {}),
    })
  } finally {
    if (pending && cacheKey && (!dispatched || safeToRetry)) {
      await c.env.DB.prepare('DELETE FROM freellm_responses_cache WHERE user_id = ? AND idempotency_key = ? AND status = \'pending\'')
        .bind(userId, cacheKey).run().catch(() => {})
    }
  }
}

async function idempotencyDigest(userId: string, value: string): Promise<string> {
  const data = new TextEncoder().encode(`${userId}\u0000${value}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function parseCapabilities(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === 'string') : []
  } catch {
    return []
  }
}

// ------------------------------------------------------------- chat completions

app.post('/v1/chat/completions', openAiGatewayAuth, async (c) => {
  const user = getCentralUser(c)
  const tokenId = getTokenId(c)
  const surface = surfaceForRequest(c)
  const perUser = await allowRequest(
    c.env.freellm_sessions,
    `rate:v1:user:${user.id}`,
    V1_USER_RATE_LIMIT,
    V1_RATE_WINDOW_SECONDS,
  )
  const globallyAllowed =
    perUser &&
    (await allowRequest(
      c.env.freellm_sessions,
      'rate:v1:global',
      V1_GLOBAL_RATE_LIMIT,
      V1_RATE_WINDOW_SECONDS,
    ))
  if (!perUser || !globallyAllowed) {
    return c.json(
      openAiBody(
        'rate_limit_error',
        'Rate limit exceeded. Try again in a minute.',
        'rate_limited',
      ),
      429,
      { 'Retry-After': String(V1_RATE_WINDOW_SECONDS) },
    )
  }
  const parsed = await readJsonBody<{
    model?: unknown
    messages?: unknown
    max_tokens?: unknown
    max_completion_tokens?: unknown
    stream?: unknown
    stream_options?: unknown
    temperature?: unknown
    top_p?: unknown
    required_capabilities?: unknown
    response_format?: unknown
    stop?: unknown
    presence_penalty?: unknown
    frequency_penalty?: unknown
    n?: unknown
    request_id?: unknown
    tools?: unknown
    tool_choice?: unknown
    parallel_tool_calls?: unknown
    functions?: unknown
    function_call?: unknown
  }>(c.req.raw)
  if (!parsed.ok) {
    return c.json(openAiBody('invalid_request_error', 'Request body is too large.', 'payload_too_large'), 413)
  }
  const payload = parsed.value

  if (payload?.stop !== undefined || payload?.presence_penalty !== undefined ||
      payload?.frequency_penalty !== undefined || (payload?.n !== undefined && payload.n !== 1)) {
    return c.json(openAiBody('invalid_request_error', 'The request uses unsupported chat-completions options.', 'unsupported_option'), 400)
  }
  const hasLegacyFunctions =
    (payload?.functions !== undefined && !(Array.isArray(payload.functions) && payload.functions.length === 0)) ||
    payload?.function_call !== undefined
  if (hasLegacyFunctions) {
    return c.json(
      openAiBody(
        'invalid_request_error',
        'Legacy functions/function_call are not supported; use tools or tool_choice instead.',
        'unsupported_option',
      ),
      400,
    )
  }
  const parsedTools = parseTools(payload?.tools)
  if (!parsedTools.ok) {
    return c.json(openAiBody('invalid_request_error', parsedTools.error, 'invalid_tools'), 400)
  }
  const tools = parsedTools.tools
  const parsedToolChoice = parseToolChoice(payload?.tool_choice, tools)
  if (!parsedToolChoice.ok) {
    return c.json(openAiBody('invalid_request_error', parsedToolChoice.error, 'invalid_tool_choice'), 400)
  }
  const parsedParallelToolCalls = parseParallelToolCalls(payload?.parallel_tool_calls)
  if (!parsedParallelToolCalls.ok) {
    return c.json(openAiBody('invalid_request_error', parsedParallelToolCalls.error, 'invalid_tool_choice'), 400)
  }
  const responseFormat = payload?.response_format === undefined
    ? null
    : parseChatResponseFormat(payload.response_format)
  if (responseFormat === false) {
    return c.json(openAiBody('invalid_request_error', 'response_format must be text, json_object, or a named json_schema format.', 'invalid_response_format'), 400)
  }

  const slug = typeof payload?.model === 'string' ? payload.model.trim() : ''
  const suppliedRequestId = typeof payload?.request_id === 'string' ? payload.request_id : null
  if (suppliedRequestId !== null && !/^[\w.-]{1,128}$/.test(suppliedRequestId)) {
    return c.json(openAiBody('invalid_request_error', 'request_id is invalid.', 'invalid_request_id'), 400)
  }
  const parsedMessages = parseOpenAiMessages(payload?.messages)
  if (!parsedMessages.ok) {
    return c.json(openAiBody('invalid_request_error', parsedMessages.error, 'invalid_messages'), 400)
  }
  const messages = parsedMessages.messages
  const imageCount = messages.reduce((count, message) => count + contentImageCount(message.content), 0)
  // required_capabilities: array of capability strings (e.g., ["tools", "vision"]).
  // Images are authoritative: add vision automatically so routing can never
  // send them to a text-only config.
  const requiredCapabilities = Array.isArray(payload?.required_capabilities)
    ? payload.required_capabilities.filter((c): c is string => typeof c === 'string')
    : []
  if (imageCount > 0 && !requiredCapabilities.includes('vision')) requiredCapabilities.push('vision')
  addToolCapability(requiredCapabilities, tools, messages)

  if (!slug || messages.length === 0) {
    return c.json(openAiBody('invalid_request_error', 'model and a non-empty messages array are required.'), 400)
  }
  if (messages.some((m) => contentTextLength(m.content) > MAX_MESSAGE_TEXT_CHARS)) {
    return c.json(openAiBody('invalid_request_error', 'A single message is too long.'), 400)
  }

  // Optional per-request failover-walk deadline (first-party callers only in
  // practice; clamped so public clients cannot pin workers indefinitely).
  const requestedDeadlineRaw = Number(c.req.header('x-freellm-deadline-ms') ?? '')
  const requestedDeadlineMs =
    Number.isFinite(requestedDeadlineRaw) && requestedDeadlineRaw > 0
      ? Math.min(Math.max(Math.trunc(requestedDeadlineRaw), 5_000), V1_MAX_DEADLINE_MS)
      : undefined

  const stream = payload?.stream === true
  if (stream && responseFormat) {
    return c.json(openAiBody('invalid_request_error', 'Structured output is currently supported only for non-streaming requests.', 'unsupported_option'), 400)
  }
  const includeUsage =
    stream && (payload?.stream_options as { include_usage?: unknown } | undefined)?.include_usage === true

  // ---- Pool: resolve the alias, reserve, failover ----
  const alias = await loadAlias(c.env, slug)
  if (!alias || alias.providers.length === 0) {
    return c.json(
      openAiBody('invalid_request_error', `"${slug}" is not in The Pool. Browse GET /v1/models.`, 'model_not_found'),
      404,
    )
  }

  if (imageCount > 0 && !aliasSupportsVision(alias)) {
    return c.json(
      openAiBody(
        'invalid_request_error',
        `${alias.model.label} doesn't accept images — pick a vision model from GET /v1/models.`,
        'vision_unsupported',
      ),
      400,
    )
  }
  if ((tools.length > 0 || messagesUseTools(messages)) && !aliasSupportsTools(alias)) {
    return c.json(
      openAiBody(
        'invalid_request_error',
        `${alias.model.label} doesn't support tool calling — pick a tool-capable model from GET /v1/models.`,
        'tools_unsupported',
      ),
      400,
    )
  }

  // A forced JSON response cannot carry the shim's tagged text envelope.
  // Do not forward contradictory instructions or silently violate the format.
  if (responseFormat && tools.length > 0 && parsedToolChoice.toolChoice !== 'none' && !aliasSupportsTools(alias, true)) {
    return c.json(openAiBody('invalid_request_error', 'Structured output with active tools requires a native tool-capable provider.', 'unsupported_option'), 400)
  }

  // Tier gate runs before any reserve/hold so a denied caller is never charged.
    if (!canAccessCentralUserModel(user, alias.model)) {
    return c.json(
      openAiBody('invalid_request_error', tierGatedMessage(alias.model), 'upgrade_required'),
      403,
    )
  }

  const maxTokens = resolveMaxOutputTokens(
    typeof payload?.max_tokens === 'number' && payload.max_tokens > 0
      ? payload.max_tokens
      : payload?.max_completion_tokens,
    alias.model.max_output_tokens,
  )

  // Sampling params are forwarded verbatim when present — silently dropping
  // them would make the surface lie about what it honours. Out-of-range
  // values are rejected here instead of surface as an upstream 400 that
  // cools the endpoint (mirrors the Responses surface bounds).
  if (typeof payload?.temperature === 'number' && (payload.temperature < 0 || payload.temperature > 2)) {
    return c.json(openAiBody('invalid_request_error', 'temperature must be between 0 and 2.', 'invalid_temperature'), 400)
  }
  if (typeof payload?.top_p === 'number' && (payload.top_p < 0 || payload.top_p > 1)) {
    return c.json(openAiBody('invalid_request_error', 'top_p must be between 0 and 1.', 'invalid_top_p'), 400)
  }
  const sampling = {
    temperature: typeof payload?.temperature === 'number' ? payload.temperature : undefined,
    top_p: typeof payload?.top_p === 'number' ? payload.top_p : undefined,
  }
  const upstreamResponseFormat: ChatResponseFormat | undefined = responseFormat ?? undefined

  // ---- reserve ----
  const requestId = suppliedRequestId
    ? await responsesBillingRequestId(user.id, suppliedRequestId)
    : newId()
  if (suppliedRequestId) {
    const prior = await c.env.DB.prepare(
      'SELECT status FROM freellm_usage_events WHERE request_id = ? AND user_id = ?',
    ).bind(requestId, user.id).first<{ status: string }>()
    if (prior && prior.status !== 'failed') {
      return c.json(openAiBody('invalid_request_error', 'This request_id has already been settled.', 'request_already_settled'), 409)
    }
    if (prior?.status === 'failed') {
      await c.env.DB.prepare('DELETE FROM freellm_usage_events WHERE request_id = ? AND user_id = ?')
        .bind(requestId, user.id).run()
    }
  }
  const reserve = estimateAliasReserve(alias, messages, maxTokens, tools, !(responseFormat && tools.length > 0 && parsedToolChoice.toolChoice !== 'none'))
  const spendable = await computeSpendable(c.env.DB, user.id, user.balance_credits, alias.model.id, requestId)
  // Scoped-only aliases spend this alias's grant balance only — global
  // credits cannot buy into scarce provider capacity.
  if (alias.model.scoped_only === 1) {
    if (spendable.scoped < reserve || spendable.available < reserve) {
      return c.json(
        openAiBody(
          'billing_error',
          `${alias.model.label} spends ${alias.model.label} credits only — you have ${spendable.scoped.toLocaleString('en-US')} scoped. Redeem a promo code for this model.`,
          'insufficient_scoped_credits',
        ),
        402,
      )
    }
  } else if (spendable.available < reserve) {
    return c.json(
      openAiBody(
        'billing_error',
        `This request needs about ${reserve.toLocaleString('en-US')} credits — you have ${spendable.available.toLocaleString('en-US')} spendable. Earn more at https://ai.hasit.in/earn.`,
        'insufficient_credits',
      ),
      402,
    )
  }
  await placeHold(c.env.DB, user.id, requestId, reserve)

  // ---- acquire (failover across provider configs) ----
  const opened = await openCall(c.env, alias, messages, {
    maxTokens,
    sampling,
    responseFormat: upstreamResponseFormat,
    tools,
    toolChoice: parsedToolChoice.toolChoice,
    parallelToolCalls: parsedParallelToolCalls.parallelToolCalls,
    requiredCapabilities,
    telemetry: { modelId: alias.model.id },
    deadlineMs: requestedDeadlineMs ?? (stream ? undefined : V1_NON_STREAM_DEADLINE_MS),
  })
  if ('error' in opened) {
    await settleRequest(c.env.DB, {
          userId: user.id,
      requestId,
      model: alias.model,
      providerLabel: 'all-configs-failed',
      settlement: { kind: 'failed', reason: opened.error },
      latencyMs: 0,
      tokenId,
      surface,
    })
    return c.json(
      openAiBody('server_error', `${alias.model.label} is unavailable right now — no charge.`, 'upstream_failed'),
      502,
    )
  }

  const { provider, key, response, usage: preUsage, streaming } = opened
  const startedAt = Date.now()
  let lifecycleSettled = false
  const completionId = `chatcmpl-${requestId.replace(/-/g, '').slice(0, 24)}`
  const created = Math.floor(Date.now() / 1000)

  const settle = async (kind: 'completed' | 'aborted' | 'failed', usage?: Usage | null, reason?: string) => {
    if (lifecycleSettled) return null
    lifecycleSettled = true
    let result: Awaited<ReturnType<typeof settleRequest>> | null = null
    // One retry before giving up: a D1 hiccup must not turn an
    // already-streamed completion into a silent free one with no usage
    // event and no ledger row.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        result = await settleRequest(c.env.DB, {
                          userId: user.id,
          requestId,
          model: alias.model,
          providerLabel: provider.upstream.label,
          settlement: kind === 'completed' ? { kind, usage: usage ?? preUsage ?? null } : { kind, reason },
          latencyMs: Date.now() - startedAt,
          tokenId,
          surface,
          usage: usage ?? preUsage ?? null,
          abortedMinCharge: imageCount * IMAGE_RESERVE_TOKENS,
        })
        break
      } catch (err) {
        console.error('[v1] settleRequest failed (attempt %d)', attempt, completionId, err)
      }
    }
    // Health recording is best-effort: it must never turn an already-billed,
    // already-streamed completion into an error response.
    if (kind === 'completed') {
      try {
        await recordOutcome(c.env, provider.upstream.id, provider.id, { ok: true, latencyMs: Date.now() - startedAt, keyId: key.id })
      } catch (err) {
        console.error('[v1] recordOutcome failed', completionId, err)
      }
    }
    return result
  }

  const baseChunk = {
    id: completionId,
    object: 'chat.completion.chunk' as const,
    created,
    model: alias.model.slug,
  }
  const sse = (choices: unknown[], extra: Record<string, unknown> = {}) =>
    `data: ${JSON.stringify({ ...baseChunk, choices, ...extra })}\n\n`

  // ---- non-streaming: aggregate the upstream stream into one completion ----
  if (!stream) {
    let content = ''
    let finishReason: string | null = null
    let usage: Usage | null = preUsage ?? null
    const streamedToolCalls: ToolCall[] = []
    let completeToolCalls: ToolCall[] = []

    if (streaming) {
      // Upstream returned a streaming response (SSE), parse it
      try {
        const text = await response.text()
        for (const line of text.split('\n')) {
          const parsed = parseSseLine(line)
          if (!parsed) continue
          usage = usageFromChunk(parsed) ?? usage
          const choice = (
            parsed.choices as Array<{
              delta?: { content?: unknown; tool_calls?: unknown }
              finish_reason?: unknown
            }> | undefined
          )?.[0]
          if (typeof choice?.delta?.content === 'string') content += choice.delta.content
          if (choice?.delta?.tool_calls !== undefined) mergeToolCallDelta(streamedToolCalls, choice.delta.tool_calls)
          if (typeof choice?.finish_reason === 'string') finishReason = choice.finish_reason
        }
      } catch (err) {
        if (streaming) recordProviderStreamLifecycleFailure(c.env, {
          providerId: provider.upstream.id,
          modelId: alias.model.id,
          keyId: key.id,
          outcome: 'failed',
          latencyMs: Date.now() - startedAt,
        })
        await settle('failed', null, err instanceof Error ? err.message : 'upstream stream failed')
        return c.json(openAiBody('server_error', 'The upstream stream failed — no charge was made.', 'upstream_failed'), 502)
      }
    } else {
      // Upstream returned a non-streaming JSON response - parse it directly
      try {
        const data = (await response.json().catch(() => ({} as Record<string, unknown>))) as Record<string, unknown>
        const choices = data.choices as Array<{
          message?: { content?: string | null; tool_calls?: unknown }
          finish_reason?: string
        }> | undefined
        const choice = choices?.[0]
        if (typeof choice?.message?.content === 'string') content = choice.message.content
        const nativeCalls = validateNativeToolCalls(
          choice?.message?.tool_calls,
          tools,
          parsedToolChoice.toolChoice,
          parsedParallelToolCalls.parallelToolCalls,
          `call_${requestId.replace(/-/g, '').slice(0, 16)}`,
        )
        if (!nativeCalls.ok) throw new Error(nativeCalls.error)
        completeToolCalls = nativeCalls.toolCalls
        if (choice?.finish_reason) finishReason = choice.finish_reason
        // usage is already in preUsage from openCall
        usage = preUsage ?? null
      } catch (err) {
        if (streaming) recordProviderStreamLifecycleFailure(c.env, {
          providerId: provider.upstream.id,
          modelId: alias.model.id,
          keyId: key.id,
          outcome: 'failed',
          latencyMs: Date.now() - startedAt,
        })
        await settle('failed', null, err instanceof Error ? err.message : 'upstream response failed')
        return c.json(openAiBody('server_error', 'The upstream response failed — no charge was made.', 'upstream_failed'), 502)
      }
    }

    const toolCalls = completeToolCalls.length > 0
      ? completeToolCalls
      : finalizeToolCalls(streamedToolCalls, `call_${requestId.replace(/-/g, '').slice(0, 16)}`)

    const validatedToolCalls = validateNativeToolCalls(
      toolCalls,
      tools,
      parsedToolChoice.toolChoice,
      parsedParallelToolCalls.parallelToolCalls,
      `call_${requestId.replace(/-/g, '').slice(0, 16)}`,
    )
    if (!validatedToolCalls.ok || ((parsedToolChoice.toolChoice === 'required' || typeof parsedToolChoice.toolChoice === 'object') && validatedToolCalls.toolCalls.length === 0)) {
      if (streaming) recordProviderStreamLifecycleFailure(c.env, {
        providerId: provider.upstream.id,
        modelId: alias.model.id,
        keyId: key.id,
        outcome: 'failed',
        latencyMs: Date.now() - startedAt,
      })
      await settle('failed', null, validatedToolCalls.ok ? 'required tool call missing' : validatedToolCalls.error)
      return c.json(openAiBody('server_error', 'The upstream returned an invalid tool response.', 'invalid_upstream_response'), 502)
    }

    // An empty body is never a usable completion: it happens when the upstream
    // stops at the caller's token budget before emitting the answer. The caller
    // gets nothing, so it must not be charged for it. A tool-call-only turn is
    // a real answer and stays billable.
    if (!isBillableCompletion(content, toolCalls)) {
      if (streaming) recordProviderStreamLifecycleFailure(c.env, {
        providerId: provider.upstream.id,
        modelId: alias.model.id,
        keyId: key.id,
        outcome: 'failed',
        latencyMs: Date.now() - startedAt,
      })
      await settle('failed', null, EMPTY_COMPLETION_REASON)
      return c.json(
        openAiBody(
          'server_error',
          'The model returned an empty answer — no charge was made.',
          'upstream_empty',
        ),
        502,
      )
    }

    const result = await settle('completed', usage)
    return c.json({
      id: completionId,
      object: 'chat.completion',
      created,
      model: alias.model.slug,
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: validatedToolCalls.toolCalls.length > 0 && content.length === 0 ? null : content,
          ...(validatedToolCalls.toolCalls.length > 0 ? { tool_calls: validatedToolCalls.toolCalls } : {}),
        },
        finish_reason: finishReasonForToolCalls(finishReason, validatedToolCalls.toolCalls.length > 0),
      }],
      usage: usage
        ? { prompt_tokens: usage.input, completion_tokens: usage.output, total_tokens: usage.total }
        : undefined,
      freellm: {
        request_id: requestId,
        credits_charged: result ? result.creditsCharged : null,
        billed_source: result?.source ?? null,
        provider: provider.upstream.label,
      },
    })
  }

  // A non-streaming upstream (including the emulation shim) has already
  // completed. Emit its validated result as OpenAI chunks for stream callers.
  if (!streaming) {
    const data = await response.json().catch(() => null) as { choices?: Array<{ message?: { content?: unknown; tool_calls?: unknown }; finish_reason?: string }> } | null
    const choice = data?.choices?.[0]
    const content = typeof choice?.message?.content === 'string' ? choice.message.content : ''
    const validatedCalls = validateNativeToolCalls(
      choice?.message?.tool_calls,
      tools,
      parsedToolChoice.toolChoice,
      parsedParallelToolCalls.parallelToolCalls,
      `call_${requestId.replace(/-/g, '').slice(0, 16)}`,
    )
    if (!validatedCalls.ok || ((parsedToolChoice.toolChoice === 'required' || typeof parsedToolChoice.toolChoice === 'object') && validatedCalls.toolCalls.length === 0)) {
      await settle('failed', null, validatedCalls.ok ? 'required tool call missing' : validatedCalls.error)
      return c.json(openAiBody('server_error', 'The upstream returned an invalid tool response.', 'invalid_upstream_response'), 502)
    }
    const calls = validatedCalls.toolCalls
    if (!isBillableCompletion(content, calls)) {
      await settle('failed', null, EMPTY_COMPLETION_REASON)
      return c.json(openAiBody('server_error', 'The model returned an empty answer — no charge was made.', 'upstream_empty'), 502)
    }
    const delta = { role: 'assistant', ...(content ? { content } : {}), ...(calls.length ? { tool_calls: calls.map((call, index) => ({ index, ...call })) } : {}) }
    const usage = preUsage ? { prompt_tokens: preUsage.input, completion_tokens: preUsage.output, total_tokens: preUsage.total } : null
    const encoder = new TextEncoder()
    let sent = false
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (!sent) {
          sent = true
          controller.enqueue(encoder.encode(sse([{ index: 0, delta, finish_reason: null }])))
          return
        }
        await settle('completed', preUsage)
        if (cancelled) return
        const ending = sse([{ index: 0, delta: {}, finish_reason: finishReasonForToolCalls(choice?.finish_reason ?? null, calls.length > 0) }], !includeUsage && usage ? { usage } : {}) +
          (includeUsage ? sse([], { usage }) : '') + 'data: [DONE]\n\n'
        controller.enqueue(encoder.encode(ending))
        controller.close()
      },
      async cancel() {
        cancelled = true
        await settle('aborted', preUsage, 'client disconnected')
      },
    }, { highWaterMark: 0 })
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Freellm-Completion-Id': completionId } })
  }

  // ---- streaming: reshape upstream chunks into OpenAI chunks ----
  const body = response.body
  if (!body) {
    if (streaming) recordProviderStreamLifecycleFailure(c.env, {
      providerId: provider.upstream.id,
      modelId: alias.model.id,
      keyId: key.id,
      outcome: 'failed',
      latencyMs: Date.now() - startedAt,
    })
    await settle('failed', null, 'upstream returned no body')
    return c.json(openAiBody('server_error', 'Empty upstream response.', 'upstream_failed'), 502)
  }

  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let buffer = ''
  let usage: Usage | null = null
  let roleSent = false
  let finishReason: string | null = null
  let settled = false
  let sawContent = false
  let sawToolCall = false
  let lifecycleTelemetryRecorded = false

  const recordLifecycleFailure = (kind: 'completed' | 'aborted' | 'failed') => {
    if (kind === 'completed' || lifecycleTelemetryRecorded) return
    lifecycleTelemetryRecorded = true
    // openCall records the accepted provider attempt once. This additional row
    // describes only a later stream interruption/failure, not another success.
    recordProviderStreamLifecycleFailure(c.env, {
      providerId: provider.upstream.id,
      modelId: alias.model.id,
      keyId: key.id,
      outcome: kind,
      latencyMs: Date.now() - startedAt,
    })
  }

  const flushChunks = (
    controller: TransformStreamDefaultController<Uint8Array>,
    error?: { code: string; message: string },
  ) => {
    if (error) {
      controller.enqueue(encoder.encode(
        `data: ${JSON.stringify({ error: { message: error.message, type: 'server_error', code: error.code } })}\n\n`,
      ))
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      return
    }
    if (!roleSent) {
      controller.enqueue(encoder.encode(sse([{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }])))
    }
    controller.enqueue(
      encoder.encode(
        sse([{ index: 0, delta: {}, finish_reason: finishReasonForToolCalls(finishReason, sawToolCall) }], includeUsage ? {} : usage ? { usage: { prompt_tokens: usage.input, completion_tokens: usage.output, total_tokens: usage.total } } : {}),
      ),
    )
    if (includeUsage) {
      // OpenAI's include_usage convention: a trailing chunk with empty choices.
      controller.enqueue(
        encoder.encode(
          sse(
            [],
            {
              usage: usage
                ? { prompt_tokens: usage.input, completion_tokens: usage.output, total_tokens: usage.total }
                : null,
            },
          ),
        ),
      )
    }
    controller.enqueue(encoder.encode('data: [DONE]\n\n'))
  }

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const parsed = parseSseLine(line)
        if (!parsed) continue
        usage = usageFromChunk(parsed) ?? usage
        const choice = (
          parsed.choices as Array<{
            delta?: { role?: unknown; content?: unknown; tool_calls?: unknown }
            finish_reason?: unknown
          }> | undefined
        )?.[0]
        if (!choice) continue

        const rawToolCalls = choice.delta?.tool_calls
        const toolCallsDelta: unknown[] | null = Array.isArray(rawToolCalls)
          ? rawToolCalls.length > 0
            ? rawToolCalls
            : null
          : rawToolCalls && typeof rawToolCalls === 'object'
            ? [rawToolCalls]
            : null

        if (
          !roleSent &&
          (typeof choice.delta?.role === 'string' ||
            typeof choice.delta?.content === 'string' ||
            toolCallsDelta !== null)
        ) {
          roleSent = true
          controller.enqueue(
            encoder.encode(sse([{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }])),
          )
        }
        if (typeof choice.delta?.content === 'string' && choice.delta.content.length > 0) {
          sawContent = true
          controller.enqueue(
            encoder.encode(sse([{ index: 0, delta: { content: choice.delta.content }, finish_reason: null }])),
          )
        }
        if (toolCallsDelta !== null) {
          sawContent = true
          sawToolCall = true
          controller.enqueue(
            encoder.encode(sse([{ index: 0, delta: { tool_calls: toolCallsDelta }, finish_reason: null }])),
          )
        }
        if (typeof choice.finish_reason === 'string' && finishReason === null) {
          finishReason = choice.finish_reason
        }
      }
    },
    async flush(controller) {
      if (settled) return
      settled = true
      try {
        // Nothing ever reached the caller (no text and no tool calls): that is
        // not a completion, so it must not be billed. The upstream usually ran
        // out of the caller's token budget before it emitted anything.
        if (sawContent) await settle('completed', usage)
        else {
          recordLifecycleFailure('failed')
          await settle('failed', null, EMPTY_COMPLETION_REASON)
        }
      } catch (err) {
        console.error('[v1] settle failed in flush', completionId, err)
      }
      flushChunks(
        controller,
        sawContent ? undefined : { code: 'upstream_empty', message: 'The model returned an empty answer.' },
      )
    },
    cancel() {
      if (settled) return
      settled = true
      recordLifecycleFailure('aborted')
      void settle('aborted', usage, 'client disconnected')
    },
  })

  const upstreamReader = body.getReader()
  const guardedUpstream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await upstreamReader.read()
        if (next.done) controller.close()
        else controller.enqueue(next.value)
      } catch {
        recordLifecycleFailure('failed')
        void settle('failed', null, 'upstream stream interrupted')
        controller.error(new Error('upstream stream interrupted'))
      }
    },
    async cancel() {
      await upstreamReader.cancel().catch(() => {})
      recordLifecycleFailure('aborted')
      void settle('aborted', usage, 'client disconnected')
    },
  })

  return new Response(guardedUpstream.pipeThrough(transform), {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Freellm-Completion-Id': completionId,
    },
  })
})

// Both compatibility surfaces dispatch through the chat route above, so they
// are registered on the same app.
registerAnthropicRoutes(app)
registerDecisionRoutes(app)

export default app
