// Anthropic Messages API compatibility: POST /v1/messages.
//
// The route translates an Anthropic-shaped request into the gateway's own
// OpenAI chat payload, dispatches it through /v1/chat/completions (so auth,
// the pool, failover, metering and settlement stay in one place), and
// translates the result back into Anthropic's message or SSE shape.
//
// Auth: `x-api-key: fl_…` (Anthropic SDK default) or a bearer token.

import type { Hono } from 'hono'
import { aiGatewayAuthMiddleware } from '../lib/middleware'
import { readJsonBody } from '../lib/request-body'
import { gatewayAuthHeader } from '../lib/gateway-auth'
import { internalSurfaceHeaders } from '../lib/usage-attribution'
import { newId } from '../lib/crypto'
import {
  anthropicError,
  parseAnthropicRequest,
  toAnthropicMessage,
  toAnthropicSseStream,
} from '../lib/anthropic-compat'
import type { Bindings, Variables } from '../lib/types'

type App = Hono<{ Bindings: Bindings; Variables: Variables }>

function jsonError(status: number, message: string, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(anthropicError(status, message)), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  })
}

/**
 * Registers /v1/messages on the parent app. It takes the app because the
 * adapter dispatches through the /v1/chat/completions route registered there.
 */
export function registerAnthropicRoutes(app: App): void {
  // Auth stays protocol-neutral in the shared middleware; this wrapper rewrites
  // its 401 into Anthropic's envelope for this route only.
  app.post('/v1/messages', async (c, next) => {
    const maybeResponse = await aiGatewayAuthMiddleware(c, next)
    if (maybeResponse instanceof Response && maybeResponse.status === 401) {
      const body = await maybeResponse.clone().json().catch(() => null) as { message?: unknown } | null
      c.res = jsonError(401, typeof body?.message === 'string' ? body.message : 'Sign in to continue.')
    }
  }, async (c) => {
    const parsedBody = await readJsonBody<unknown>(c.req.raw)
    if (!parsedBody.ok) return jsonError(413, 'Request body is too large.')
    const parsed = parseAnthropicRequest(parsedBody.value)
    if (!parsed.ok) return jsonError(400, parsed.error)
    const request = parsed.request

    // The inner /v1/chat/completions call runs the gateway auth again, so it
    // needs the same credential the caller used.
    const requestId = newId()
    const chatResponse = await app.request('/v1/chat/completions', {
      method: 'POST',
      headers: {
        ...gatewayAuthHeader(c.req.raw.headers),
        ...internalSurfaceHeaders('anthropic'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: request.model,
        messages: request.messages,
        max_tokens: request.max_tokens,
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.top_p !== undefined ? { top_p: request.top_p } : {}),
        ...(request.tools && request.tools.length > 0 ? { tools: request.tools } : {}),
        ...(request.tool_choice !== undefined ? { tool_choice: request.tool_choice } : {}),
        ...(request.parallel_tool_calls !== undefined
          ? { parallel_tool_calls: request.parallel_tool_calls }
          : {}),
        stream: request.stream,
        ...(request.stream ? { stream_options: { include_usage: true } } : {}),
        request_id: requestId,
      }),
    }, c.env)

    if (!chatResponse.ok) {
      const body = await chatResponse.json().catch(() => null) as {
        error?: { message?: unknown }
      } | null
      const message = typeof body?.error?.message === 'string'
        ? body.error.message
        : `The gateway failed with HTTP ${chatResponse.status}.`
      const retryAfter = chatResponse.headers.get('Retry-After')
      return jsonError(chatResponse.status, message, retryAfter ? { 'Retry-After': retryAfter } : {})
    }

    const messageId = `msg_${requestId.replace(/-/g, '').slice(0, 24)}`

    if (!request.stream) {
      const completion = await chatResponse.json().catch(() => null) as Record<string, unknown> | null
      const message = completion ? toAnthropicMessage(completion, request.model, messageId) : null
      if (!message) return jsonError(502, 'The gateway returned an invalid completion.')
      return new Response(JSON.stringify(message), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }

    if (!chatResponse.body) return jsonError(502, 'The gateway returned an empty stream.')
    return new Response(
      toAnthropicSseStream(chatResponse.body, { model: request.model, messageId }),
      {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        },
      },
    )
  })
}
