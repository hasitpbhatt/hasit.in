// Decision-model surface: POST /v1/decisions.
//
// One prompt in, one validated decision out. The model call goes through the
// gateway's own /v1/chat/completions (auth, pool, failover, metering and
// settlement stay there); this route owns the decision contract and its
// validation. Invalid model output is a 422 with bounded raw text, never a
// silently reshaped answer.

import type { Context, Hono } from 'hono'
import { aiGatewayAuthMiddleware } from '../lib/middleware'
import { readJsonBody } from '../lib/request-body'
import { gatewayAuthHeader } from '../lib/gateway-auth'
import { internalSurfaceHeaders } from '../lib/usage-attribution'
import { buildDecisionMessages, parseDecisionOutput, parseDecisionRequest, schemaAllowsObjectRoot } from '../lib/decision'
import type { Bindings, Variables } from '../lib/types'

type App = Hono<{ Bindings: Bindings; Variables: Variables }>
type AppContext = Context<{ Bindings: Bindings; Variables: Variables }>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Local failures use the same OpenAI-shaped envelope as the gateway, so a
 * client parses `error.message`/`error.code` regardless of which layer failed.
 */
function gatewayError(
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): Response {
  return new Response(JSON.stringify({
    error: { message, type: status >= 500 ? 'server_error' : 'invalid_request_error', code },
    ...extra,
  }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...(status >= 400 ? { 'Cache-Control': 'no-store' } : {}),
    },
  })
}

/**
 * The endpoint's behavior, with the model call injected: tests exercise this
 * directly, and registerDecisionRoutes wires the real chat route in.
 */
export async function handleDecision(
  c: AppContext,
  dispatch: (init: RequestInit) => Promise<Response>,
): Promise<Response> {
  const parsedBody = await readJsonBody<unknown>(c.req.raw)
  if (!parsedBody.ok) {
    return gatewayError(413, 'payload_too_large', 'Request body is too large.')
  }
  const parsed = parseDecisionRequest(parsedBody.value)
  if (!parsed.ok) return gatewayError(400, 'invalid_request', parsed.error)
  const request = parsed.request

  const chatResponse = await dispatch({
    method: 'POST',
    headers: {
      ...gatewayAuthHeader(c.req.raw.headers),
      ...internalSurfaceHeaders('decisions'),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: request.model,
      messages: buildDecisionMessages(request),
      max_tokens: request.max_tokens,
      temperature: request.temperature,
      stream: false,
      // json_object forces an object root. Only ask for it when the caller's
      // schema allows one; otherwise the model could never satisfy the schema.
      ...(schemaAllowsObjectRoot(request.schema) ? { response_format: { type: 'json_object' } } : {}),
    }),
  })

  // The gateway's OpenAI-shaped error is the /v1 contract; pass it through.
  if (!chatResponse.ok) return chatResponse

  const completion = await chatResponse.json().catch(() => null) as Record<string, unknown> | null
  const choices = completion?.choices
  const content = Array.isArray(choices)
    ? (choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content
    : undefined
  if (typeof content !== 'string') {
    return gatewayError(502, 'upstream_error', 'The model returned no content.')
  }

  const usage = isRecord(completion?.usage) ? completion.usage : null
  const hasit = isRecord(completion?.freellm) ? completion.freellm : null
  const outcome = parseDecisionOutput(content, request)
  if (!outcome.ok) {
    // The completion was already settled, so hand back the receipt with the
    // failure: a retry is a new paid request and the caller should know.
    return gatewayError(422, 'invalid_decision', outcome.message, {
      raw: outcome.raw,
      ...(usage ? { usage } : {}),
      ...(hasit ? { hasit } : {}),
    })
  }

  return c.json({
    decision: outcome.decision,
    ...(outcome.confidence !== undefined ? { confidence: outcome.confidence } : {}),
    ...(outcome.reasoning ? { reasoning: outcome.reasoning } : {}),
    model: request.model,
    ...(usage ? { usage } : {}),
    ...(hasit ? { hasit } : {}),
  }, 200, { 'Cache-Control': 'no-store' })
}

export function registerDecisionRoutes(app: App): void {
  // Auth stays protocol-neutral in the shared middleware; this wrapper reshapes
  // its 401 into the same OpenAI envelope every other /v1 failure uses.
  app.post('/v1/decisions', async (c, next) => {
    const maybeResponse = await aiGatewayAuthMiddleware(c, next)
    if (maybeResponse instanceof Response && maybeResponse.status === 401) {
      const body = await maybeResponse.clone().json().catch(() => null) as { message?: unknown } | null
      c.res = gatewayError(401, 'unauthorized', typeof body?.message === 'string' ? body.message : 'Sign in to continue.')
    }
  }, (c) =>
    handleDecision(c, async (init) => app.request('/v1/chat/completions', init, c.env)))
}
