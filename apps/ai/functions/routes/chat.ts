// Chat: the metered proxy.
//
// POST /api/chat  { model: slug, messages, request_id, max_tokens? }
//   -> SSE stream. Passthrough deltas, then usage/settled events, [DONE].
//
// Flow: validate -> load alias -> reserve (hold) -> pick config by routing
// strategy -> stream upstream (failover on refusal) -> settle:
//   completed  provider-reported usage
//   aborted    flat rate (client disconnected before the usage chunk)
//   failed     no charge (upstream error)
// Every request uses the admin-managed upstream pool and is metered.

import { Hono } from 'hono'
import { centralAuthMiddleware, getCentralUser, getTokenId, canAccessCentralUserModel } from '../lib/middleware'
import { computeSpendable, placeHold, settleRequest, IMAGE_RESERVE_TOKENS, resolveMaxOutputTokens, type Usage } from '../lib/metering'
import { MAX_MESSAGE_TEXT_CHARS, contentImageCount, contentTextLength, parseOpenAiMessages } from '../lib/openai-messages'
import { aliasSupportsTools, aliasSupportsVision, estimateAliasReserve, loadAlias, openCall, recordOutcome, resolveCandidates, type ModelProviderRow, type UpstreamProviderWithModel } from '../lib/providers' // up_labels is unused and can be removed in future
import { readJsonBody } from '../lib/request-body'
import { recordProviderStreamLifecycleFailure } from '../lib/telemetry'
import { tierGatedMessage } from '../lib/tiers'
import {
  addToolCapability,
  finishReasonForToolCalls,
  messagesUseTools,
  parseParallelToolCalls,
  parseToolChoice,
  parseTools,
  validateNativeToolCalls,
} from '../lib/tools'
import type { Bindings, UpstreamKeyRow, Variables } from '../lib/types'


const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()

const encoder = new TextEncoder()
const sse = (event: unknown) => `data: ${JSON.stringify(event)}\n\n`

/** Extracts the usage block from an OpenAI-compatible SSE data line. */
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

function usageFromChunk(chunk: Record<string, unknown>): { input: number; output: number; total: number } | null {
  const usage = chunk.usage as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined
  if (!usage) return null
  const input = usage.prompt_tokens
  const output = usage.completion_tokens
  const total = usage.total_tokens
  if (typeof input !== 'number' || typeof output !== 'number' || typeof total !== 'number') return null
  return { input, output, total }
}

// ------------------------------------------------------------- chat estimate

app.post('/api/chat/estimate', centralAuthMiddleware, async (c) => {
  const user = getCentralUser(c)
  const parsed = await readJsonBody<{
    model?: unknown
    messages?: unknown
    tools?: unknown
    max_tokens?: unknown
  }>(c.req.raw)
  if (!parsed.ok) {
    return c.json({ error: 'payload_too_large', message: 'Request body is too large.' }, 413)
  }
  const payload = parsed.value
  const slug = typeof payload?.model === 'string' ? payload.model.trim() : ''
  const parsedMessages = parseOpenAiMessages(payload?.messages)
  if (!parsedMessages.ok) {
    return c.json({ error: 'invalid_input', message: parsedMessages.error }, 400)
  }
  const parsedTools = parseTools(payload?.tools)
  if (!parsedTools.ok) {
    return c.json({ error: 'invalid_input', message: parsedTools.error }, 400)
  }
  const alias = await loadAlias(c.env, slug)
  if (!alias || alias.providers.length === 0) {
    return c.json({ error: 'model_unavailable', message: `"${slug}" is not in The Pool right now.` }, 404)
  }
  const maxTokens = resolveMaxOutputTokens(payload?.max_tokens, alias.model.max_output_tokens)
  const reserve = estimateAliasReserve(alias, parsedMessages.messages, maxTokens, parsedTools.tools)
  const spendable = await computeSpendable(
    c.env.DB,
    user.id,
    user.balance_credits,
    alias.model.id,
    'estimate',
  )
  return c.json({
    estimated_credits: reserve,
    sufficient: spendable.available >= reserve,
    spendable: spendable.available,
    max_tokens: maxTokens,
    model: alias.model.slug,
  })
})

// ------------------------------------------------------------- chat

app.post('/api/chat', centralAuthMiddleware, async (c) => {
  const user = getCentralUser(c)
  const tokenId = getTokenId(c)
  const surface = 'chat' as const
  const parsed = await readJsonBody<{
    model?: unknown
    messages?: unknown
    request_id?: unknown
    max_tokens?: unknown
    required_capabilities?: unknown
    tools?: unknown
    tool_choice?: unknown
    parallel_tool_calls?: unknown
  }>(c.req.raw)
  if (!parsed.ok) {
    return c.json({ error: 'payload_too_large', message: 'Request body is too large.' }, 413)
  }
  const payload = parsed.value

  const slug = typeof payload?.model === 'string' ? payload.model.trim() : ''
  const requestId = typeof payload?.request_id === 'string' ? payload.request_id : ''
  const parsedMessages = parseOpenAiMessages(payload?.messages)
  if (!parsedMessages.ok) {
    return c.json({ error: 'invalid_input', message: parsedMessages.error }, 400)
  }
  const messages = parsedMessages.messages
  const parsedTools = parseTools(payload?.tools)
  if (!parsedTools.ok) {
    return c.json({ error: 'invalid_input', message: parsedTools.error }, 400)
  }
  const tools = parsedTools.tools
  const parsedToolChoice = parseToolChoice(payload?.tool_choice, tools)
  if (!parsedToolChoice.ok) {
    return c.json({ error: 'invalid_input', message: parsedToolChoice.error }, 400)
  }
  const parsedParallelToolCalls = parseParallelToolCalls(payload?.parallel_tool_calls)
  if (!parsedParallelToolCalls.ok) {
    return c.json({ error: 'invalid_input', message: parsedParallelToolCalls.error }, 400)
  }

  const imageCount = messages.reduce((count, message) => count + contentImageCount(message.content), 0)
  // required_capabilities: array of capability strings (e.g., ["tools", "vision"]).
  // Images are authoritative: add vision automatically so routing can never
  // send them to a text-only config. Tool definitions or tool history add
  // tools the same way.
  const requiredCapabilities = Array.isArray(payload?.required_capabilities)
    ? payload.required_capabilities.filter((c): c is string => typeof c === 'string')
    : []
  if (imageCount > 0 && !requiredCapabilities.includes('vision')) requiredCapabilities.push('vision')
  addToolCapability(requiredCapabilities, tools, messages)

  if (!slug || messages.length === 0 || !/^[\w.-]{2,48}$/.test(requestId)) {
    return c.json({ error: 'invalid_input', message: 'model, messages, and a request_id are required.' }, 400)
  }
  if (messages.some((m) => contentTextLength(m.content) > MAX_MESSAGE_TEXT_CHARS)) {
    return c.json({ error: 'invalid_input', message: 'A single message is too long.' }, 400)
  }

  // Idempotency + alias load are independent: run them together so a
  // cache-cold request pays one round trip instead of two.
  const [priorEvent, alias] = await Promise.all([
    c.env.DB.prepare(
      'SELECT credits_charged, source, status FROM freellm_usage_events WHERE request_id = ? AND user_id = ?',
    )
      .bind(requestId, user.id)
      .first<{ credits_charged: number; source: string; status: string }>(),
    loadAlias(c.env, slug),
  ])
  if (priorEvent) {
    // Failed requests cost nothing — allow the same request_id to retry by
    // clearing the failed marker instead of dead-ending with 409.
    if (priorEvent.status === 'failed') {
      await c.env.DB.prepare('DELETE FROM freellm_usage_events WHERE request_id = ? AND user_id = ?')
        .bind(requestId, user.id)
        .run()
        .catch(() => {})
    } else {
      return c.json(
        {
          error: 'already_settled',
          message: 'This request was already billed.',
          credits_charged: priorEvent.credits_charged,
          retryable: false,
        },
        409,
      )
    }
  }

  if (!alias || alias.providers.length === 0) {
    return c.json({ error: 'model_unavailable', message: `"${slug}" is not in The Pool right now.` }, 404)
  }
  if (imageCount > 0 && !aliasSupportsVision(alias)) {
    return c.json(
      {
        error: 'vision_unsupported',
        message: `${alias.model.label} doesn't accept images — pick a vision model from the catalog.`,
      },
      400,
    )
  }
  if ((tools.length > 0 || messagesUseTools(messages)) && !aliasSupportsTools(alias)) {
    return c.json(
      {
        error: 'tools_unsupported',
        message: `${alias.model.label} doesn't support tool calling — pick a tool-capable model from the catalog.`,
      },
      400,
    )
  }

  // Tier gate runs before any reserve/hold so a denied caller is never charged.
  if (!canAccessCentralUserModel(user, alias.model)) {
    return c.json(
      { error: 'upgrade_required', message: tierGatedMessage(alias.model), required_tier: alias.model.access_tier },
      403,
    )
  }

  const settleModel = alias.model
  const maxTokens = resolveMaxOutputTokens(payload?.max_tokens, alias.model.max_output_tokens)

  // ---- Step 1: reserve, candidates, failover ----
  let response: Response | null = null
  let providerLabel = ''
  let startedAt = Date.now()
  // The winning pool candidate (full row incl. upstream), set in the failover
  // loop so the success path can record health + impact.
  let selectedProvider: (ModelProviderRow & { upstream: UpstreamProviderWithModel }) | null = null
  // The key that served the winning Pool candidate, so the success outcome is
  // recorded against the same key that was used.
  let selectedKey: UpstreamKeyRow | null = null

  // --- Pool path: reserve, candidates, failover ---
  if (!alias) {
      return c.json({ error: 'model_unavailable', message: `"${slug}" is not in The Pool right now.` }, 404)
    }
    const reserve = estimateAliasReserve(alias, messages, maxTokens, tools)
    const spendable = await computeSpendable(c.env.DB, user.id, user.balance_credits, alias.model.id, requestId)
    // Scoped-only aliases spend this alias's grant balance only — global
    // credits cannot buy into scarce provider capacity.
    if (alias.model.scoped_only === 1) {
      if (spendable.scoped < reserve || spendable.available < reserve) {
        const shortfall = reserve - Math.min(spendable.scoped, spendable.available)
        return c.json(
          {
            error: 'insufficient_scoped_credits',
            message: `${alias.model.label} spends ${alias.model.label} credits only — you have ${spendable.scoped.toLocaleString('en-US')} scoped. Redeem a promo code for this model.`,
            shortfall,
            scoped: spendable.scoped,
          },
          402,
        )
      }
    } else if (spendable.available < reserve) {
      const shortfall = reserve - spendable.available
      return c.json(
        {
          error: 'insufficient_credits',
          message: `This message needs about ${reserve.toLocaleString('en-US')} cr — you have ${spendable.available.toLocaleString('en-US')} spendable.`,
          shortfall,
        },
        402,
      )
    }
    // The hold write and the routing-counter read/write are independent:
    // overlap them so candidate selection costs no extra round trip.
    const [candidates] = await Promise.all([
      resolveCandidates(c.env, alias, Date.now(), { requiredCapabilities }),
      placeHold(c.env.DB, user.id, requestId, reserve),
    ])
    if (candidates.length === 0) {
      await settleRequest(c.env.DB, {
        userId: user.id,
        requestId,
        model: alias.model,
        providerLabel: 'none',
        settlement: { kind: 'failed', reason: 'no usable provider configs' },
        latencyMs: 0,
        tokenId,
        surface,
      })
      return c.json({ error: 'model_unavailable', message: 'All provider configs for this model are down.' }, 503)
    }

    // Use openCall for failover with streaming + non-streaming fallback
    const opened = await openCall(c.env, alias, messages, {
      maxTokens,
      sampling: undefined,
      tools,
      toolChoice: parsedToolChoice.toolChoice,
      parallelToolCalls: parsedParallelToolCalls.parallelToolCalls,
      requiredCapabilities,
      telemetry: { modelId: alias.model.id },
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
        {
          error: 'upstream_failed',
          message: `${alias.model.label} is unavailable right now — no charge. Try again shortly.`,
        },
        502,
      )
    }

    const { provider, key, response: openedResponse, usage: preUsage, streaming } = opened
    response = openedResponse
    providerLabel = provider.upstream.label
    selectedProvider = provider
    selectedKey = key
    startedAt = Date.now()

    // If non-streaming, handle it directly without the TransformStream
    if (!streaming) {
      const text = await response.text()
      let content = ''
      let finishReason: string | undefined
      let rawToolCalls: unknown
      let usage: Usage | null = preUsage ?? null
      try {
        const data = JSON.parse(text)
        const choice = data.choices?.[0]
        const message = choice?.message ?? {}
        content = typeof message.content === 'string' ? message.content : ''
        if (Object.prototype.hasOwnProperty.call(message, 'tool_calls')) rawToolCalls = message.tool_calls
        finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : undefined
      } catch {}
      const nativeCalls = validateNativeToolCalls(
        rawToolCalls,
        tools,
        parsedToolChoice.toolChoice,
        parsedParallelToolCalls.parallelToolCalls,
        `call_${requestId.replace(/-/g, '').slice(0, 16)}`,
      )
      if (!nativeCalls.ok || ((parsedToolChoice.toolChoice === 'required' || typeof parsedToolChoice.toolChoice === 'object') && nativeCalls.toolCalls.length === 0)) {
        await settleRequest(c.env.DB, {
          userId: user.id,
          requestId,
          model: alias.model,
          providerLabel,
          settlement: { kind: 'failed', reason: nativeCalls.ok ? 'required tool call missing' : nativeCalls.error },
          latencyMs: Date.now() - startedAt,
          tokenId,
        })
        return c.json({ error: 'upstream_failed', message: 'The upstream returned an invalid tool response.' }, 502)
      }
      const toolCalls = nativeCalls.toolCalls.length > 0 ? nativeCalls.toolCalls : undefined
      // Inline settle for non-streaming case to avoid temporal dead zone.
      // The settlement result is returned so JSON clients can render a
      // truthful receipt (actual reported usage or fallback charge).
      const settled = await settleRequest(c.env.DB, {
        userId: user.id,
        requestId,
        model: alias.model,
        providerLabel,
        settlement: { kind: 'completed', usage },
        latencyMs: Date.now() - startedAt,
        tokenId,
        surface,
        usage,
      })
      // Record outcome for the key
      if (selectedKey) {
        recordOutcome(c.env, provider.upstream.id, provider.id, { ok: true, latencyMs: Date.now() - startedAt, keyId: selectedKey.id }).catch(() => {})
      }
      return c.json({
        choices: [{
          index: 0,
          message: {
            role: 'assistant',
            content: toolCalls && content.length === 0 ? null : content,
            ...(toolCalls ? { tool_calls: toolCalls } : {}),
          },
          finish_reason: finishReasonForToolCalls(finishReason, !!toolCalls && toolCalls.length > 0),
        }],
        usage: usage
          ? { prompt_tokens: usage.input, completion_tokens: usage.output, total_tokens: usage.total }
          : undefined,
        billing: {
          credits_charged: settled.creditsCharged,
          balance: settled.balance,
          status: settled.status,
          source: settled.source,
          model: alias.model.slug,
          provider: providerLabel,
          latency_ms: Date.now() - startedAt,
          request_id: requestId,
        },
      })
    }

  // ---- Step 2: Shared streaming + settle ----
  const upstream = response
  if (!upstream) {
    return c.json({ error: 'upstream_failed', message: 'No upstream response.' }, 502)
  }
  const prov = selectedProvider
  const streamStart = Date.now()

  let usage: { input: number; output: number; total: number } | null = null
  let buffer = ''
  let settled = false
  const decoder = new TextDecoder()

  const settle = async (kind: 'completed' | 'aborted' | 'failed', reason?: string): Promise<Awaited<ReturnType<typeof settleRequest>> | null> => {
    if (settled) return null
    settled = true
    // openCall already records the accepted upstream attempt as a success.
    // Only write a separate lifecycle event when the client stream does not
    // complete; never turn normal completion into a duplicate success row.
    if (kind !== 'completed' && prov) {
      recordProviderStreamLifecycleFailure(c.env, {
        providerId: prov.upstream.id,
        modelId: settleModel.id,
        keyId: selectedKey?.id,
        outcome: kind,
        latencyMs: Date.now() - streamStart,
      })
    }
    // One retry: a D1 hiccup used to be swallowed and the flush event
    // below invented a flat-rate charge that never happened. Now the
    // client is told the truth — credits_charged null, status unknown —
    // rather than shown a receipt for tokens it got for free.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        // Health bookkeeping must never block or break billing: settle the
        // credits first-class, and record the outcome alongside it.
        const settlePromise = settleRequest(c.env.DB, {
          userId: user.id,
          requestId,
          model: settleModel,
          providerLabel,
          settlement: kind === 'completed' ? { kind, usage } : { kind, reason },
          latencyMs: Date.now() - startedAt,
          tokenId,
          surface,
          usage,
          abortedMinCharge: imageCount * IMAGE_RESERVE_TOKENS,
        })
        const outcomePromise =
          kind === 'completed' && prov
            ? recordOutcome(c.env, prov.upstream.id, prov.id, { ok: true, latencyMs: Date.now() - streamStart, keyId: selectedKey?.id }).catch((err) => {
                console.error('[chat] recordOutcome failed', requestId, err)
              })
            : Promise.resolve()
        const [result] = await Promise.all([settlePromise, outcomePromise])
        return result
      } catch (err) {
        console.error('[chat] settle failed (attempt %d)', attempt, requestId, err)
      }
    }
    return null
  }

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      // Strip upstream terminators — billing events are appended at flush
      // followed by a single [DONE], so generic clients see one terminator.
      const text = decoder.decode(chunk, { stream: true })
      const lines = (buffer + text).split('\n')
      buffer = lines.pop() ?? ''
      const passthrough: string[] = []
      for (const line of lines) {
        const trimmed = line.trim()
        if (trimmed === 'data: [DONE]' || trimmed === '[DONE]') continue
        passthrough.push(line)
        // Parse every data line for usage — pretty-printed blocks span lines.
        if (!line.startsWith('data:') && !line.includes('"usage"')) continue
        const parsed = parseSseLine(trimmed.startsWith('data:') ? trimmed : line)
        if (!parsed) continue
        const found = usageFromChunk(parsed)
        if (found) usage = found
      }
      if (passthrough.length > 0) controller.enqueue(encoder.encode(passthrough.join('\n') + '\n'))
    },
    async flush(controller) {
      buffer += decoder.decode()
      if (buffer.trim()) {
        for (const line of buffer.split('\n')) {
          const parsed = parseSseLine(line.trim())
          if (!parsed) continue
          const found = usageFromChunk(parsed)
          if (found) usage = found
        }
      }
      buffer = ''
      let result: Awaited<ReturnType<typeof settleRequest>> | null = null
      try {
        result = await settle('completed', usage ? undefined : 'no usage block in stream')
      } catch (err) {
        console.error('[chat] settle failed in flush', requestId, err)
      }
      const status = result?.status ?? (usage ? 'completed' : 'aborted')
      controller.enqueue(
        encoder.encode(
          sse({
            type: 'usage',
            input: usage?.input ?? null,
            output: usage?.output ?? null,
            total: usage?.total ?? null,
            source: result?.source ?? 'flat_rate',
          }),
        ),
      )
      controller.enqueue(
        encoder.encode(
          sse({
            type: 'settled',
            // null (not flat_rate) when settlement genuinely failed — the
            // charge may land asynchronously; never report one that didn't.
            credits_charged: result?.creditsCharged ?? null,
            balance: result?.balance ?? { global: user.balance_credits, scoped: 0 },
            status: result ? status : 'unknown',
            model: settleModel.slug,
            provider: providerLabel,
            latency_ms: Date.now() - startedAt,
            request_id: requestId,
          }),
        ),
      )
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
    },
    cancel() {
      void settle('aborted', 'client disconnected')
    },
  })

  const body = upstream.body
  if (!body) {
    await settle('failed', 'upstream returned no body')
    return c.json({ error: 'upstream_failed', message: 'Empty upstream response.' }, 502)
  }

  c.req.raw.signal?.addEventListener('abort', () => {
    void settle('aborted', 'client disconnected')
  })

  const upstreamReader = body.getReader()
  const guardedUpstream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await upstreamReader.read()
        if (next.done) controller.close()
        else controller.enqueue(next.value)
      } catch {
        void settle('failed', 'upstream stream interrupted')
        controller.error(new Error('upstream stream interrupted'))
      }
    },
    async cancel() {
      await upstreamReader.cancel().catch(() => {})
      void settle('aborted', 'client disconnected')
    },
  })

  return new Response(guardedUpstream.pipeThrough(transform), {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' },
  })
})

// ------------------------------------------------------------- models catalog

/**
 * Public catalog: every active alias with the shape the SPA (and API clients)
 * consume — slug, display fields, a status rolled up from the alias's active
 * provider configs, and the provider count. Deliberately NOT the provider
 * configs themselves: base_url / upstream_model are pool infrastructure,
 * not public data (admin gets those from /api/admin/models).
 */
app.get('/api/models', async (c) => {
  // Join model_providers -> upstream_providers -> upstream_models
  const rows = await c.env.DB.prepare(
    `SELECT m.slug, m.label, m.description, m.capabilities, m.context_window,
            m.max_output_tokens, m.flat_rate_credits, m.routing, m.access_tier, m.scoped_only,
            up.id AS up_id, up.label AS up_label, up.base_url,
            up.status AS provider_status, up.avg_latency_ms, up.cooldown_until AS provider_cooldown_until,
            (SELECT COUNT(*) FROM freellm_upstream_keys k
              WHERE k.upstream_provider_id = up.id
                AND k.status != 'disabled'
                AND (k.cooldown_until IS NULL OR k.cooldown_until <= ?)) AS usable_keys,
            um.capabilities AS um_capabilities
     FROM freellm_models m
     LEFT JOIN freellm_model_providers mp ON mp.model_id = m.id AND mp.active = 1
     LEFT JOIN freellm_upstream_providers up ON up.id = mp.upstream_provider_id
     LEFT JOIN freellm_upstream_models um
       ON um.upstream_provider_id = up.id AND um.upstream_model = mp.upstream_model
     WHERE m.active = 1
     ORDER BY m.sort_order, m.slug`,
  )
    .bind(Date.now())
    .all<{
    slug: string
    label: string
    description: string | null
    capabilities: string
    context_window: number | null
    max_output_tokens: number
    flat_rate_credits: number
    routing: string
    access_tier: string
    scoped_only: number
    up_id: string | null
    up_label: string | null
    base_url: string | null
    provider_status: 'unknown' | 'live' | 'slow' | 'down' | 'disabled' | null
    avg_latency_ms: number | null
    provider_cooldown_until: number | null
    usable_keys: number | null
    um_capabilities: string | null
  }>()

  type PublicModel = {
    slug: string
    label: string
    description: string | null
    capabilities: string[]
    context_window: number | null
    max_output_tokens: number
    flat_rate_credits: number
    routing: string
    access_tier: string
    scoped_only: number
    status: 'live' | 'slow' | 'down' | 'unknown'
    provider_count: number
  }

  const now = Date.now()
  const bySlug = new Map<
    string,
    PublicModel & { statuses: string[]; up_labels: string[]; visionServable: boolean; toolsServable: boolean; serves: boolean }
  >()
  for (const row of rows.results) {
    let entry = bySlug.get(row.slug)
    if (!entry) {
      entry = {
        slug: row.slug,
        label: row.label,
        description: row.description,
        capabilities: parseCapabilities(row.capabilities),
        context_window: row.context_window,
        max_output_tokens: row.max_output_tokens,
        flat_rate_credits: row.flat_rate_credits,
        routing: row.routing,
        access_tier: row.access_tier,
        scoped_only: row.scoped_only,
        status: 'unknown',
        provider_count: 0,
        statuses: [],
        up_labels: [],
        visionServable: false,
        toolsServable: false,
        serves: false,
      }
      bySlug.set(row.slug, entry)
    }
    const configServes =
      row.up_id !== null &&
      row.provider_status !== 'disabled' &&
      (row.provider_cooldown_until == null || row.provider_cooldown_until <= now) &&
      (row.usable_keys ?? 0) > 0
    if (configServes) {
      entry.serves = true
      for (let capability of parseCapabilities(row.um_capabilities)) {
        if (capability === 'vision') entry.visionServable = true
        if (capability === 'tools' || capability === 'tools-shim') {
          entry.toolsServable = true
          capability = 'tools'
        }
        if (!entry.capabilities.includes(capability)) entry.capabilities.push(capability)
      }
    }
    if (row.provider_status && row.up_id) {
      entry.statuses.push(row.provider_status)
      entry.up_labels.push(row.up_label!)
    }
  }

  const models = Array.from(bySlug.values()).map(({ statuses, up_labels: _up_labels, visionServable, toolsServable, serves, ...model }) => ({
    ...model,
    // Alias metadata can describe intent, but `vision` / `tools` are only
    // advertised when a config can currently serve that capability.
    capabilities: [...model.capabilities]
      .filter((capability) => capability !== 'vision' || visionServable)
      .filter((capability) => capability !== 'tools' || toolsServable)
      .filter((capability) => capability !== 'tools-shim')
      .sort(),
    provider_count: statuses.length,
    // A provider row can say "live" while every key is cooled down; only
    // report live/slow when at least one config can actually serve traffic.
    status: !serves
      ? statuses.length > 0
        ? ('down' as const)
        : ('unknown' as const)
      : statuses.includes('live')
        ? ('live' as const)
        : statuses.includes('slow')
          ? ('slow' as const)
          : ('unknown' as const),
  }))

  return c.json({ models })
})

/** `capabilities` is a JSON text column; tolerate junk rather than 500. */
function parseCapabilities(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : []
  } catch {
    return []
  }
}

export default app
