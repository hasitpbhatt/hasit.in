// SSE client for the metered chat endpoint. Handles the passthrough deltas
// from the upstream plus freellm's own usage/settled events.
//
// Tool calls are part of the same wire protocol: OpenAI-style
// `delta.tool_calls` fragments are merged by index and reported once the stream
// finishes, so callers never execute a half-received call.
import {
  finalizeToolCalls,
  mergeToolCallDelta,
  normalizeUpstreamToolCalls,
  type ToolCall,
  type ToolChoice,
  type ToolDefinition,
} from '../../functions/lib/tools.ts'

import { fetchWithAuthRetry } from './auth-fetch'
import { persistAccessToken } from './session-refresh'

export type { ToolCall, ToolChoice, ToolDefinition }

export type ChatSseEvent =
  | { type: 'delta'; content: string }
  | { type: 'usage'; input: number | null; output: number | null; total: number | null; source: 'reported' | 'flat_rate' }
  | { type: 'settled'; credits_charged: number | null; balance: { global: number; scoped: number }; status: string; model?: string; provider?: string; latency_ms?: number; request_id?: string }

export type StreamHandlers = {
  onDelta: (content: string) => void
  /** Called once after the stream ends with all complete tool calls it announced. */
  onToolCalls?: (toolCalls: ToolCall[]) => void
  onUsage?: (usage: { input: number | null; output: number | null; total: number | null; source: string }) => void
  onSettled: (event: Extract<ChatSseEvent, { type: 'settled' }>) => void
}

export type WireContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

export type WireMessage = {
  role: string
  content: string | WireContentPart[] | null
  tool_calls?: ToolCall[]
  tool_call_id?: string
}

/** Oldest images are dropped first so the newest visual context still goes. */
export const MAX_WIRE_IMAGES = 8

export type WireHistoryMessage = {
  role: string
  content: string
  images?: string[]
  tool_calls?: ToolCall[]
  tool_call_id?: string
}

/**
 * Minimal shape of a visible chat message, enough to build wire history.
 * Assistant tool calls are forwarded only once their result exists; hidden
 * tool messages become role:"tool" turns keyed by tool_call_id.
 */
export type ChatHistoryEntry = {
  role: string
  content: string
  images?: string[]
  toolCalls?: ReadonlyArray<{ id: string; name: string; arguments: string; output?: string; status?: string }>
  toolCallId?: string
}

export function toWireHistory(messages: readonly ChatHistoryEntry[]): WireHistoryMessage[] {
  const history: WireHistoryMessage[] = []
  for (const message of messages) {
    if (message.role === 'user') {
      history.push({
        role: 'user',
        content: message.content,
        ...(message.images && message.images.length > 0 ? { images: message.images } : {}),
      })
    } else if (message.role === 'assistant') {
      const toolCalls: ToolCall[] = (message.toolCalls ?? [])
        .filter((call) => call.output !== undefined)
        .map((call) => ({
          id: call.id,
          type: 'function' as const,
          function: { name: call.name, arguments: call.arguments },
        }))
      history.push({
        role: 'assistant',
        content: message.content,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      })
    } else if (message.role === 'tool' && message.toolCallId) {
      history.push({ role: 'tool', content: message.content, tool_call_id: message.toolCallId })
    }
  }
  return history
}

/**
 * Decides the tool fields for one /api/chat request. When tools are toggled off
 * but the history already contains tool turns, definitions are still sent with
 * tool_choice "none": upstreams reject tool messages that reference tools they
 * were never given, and "none" keeps the model from calling them again.
 */
export function toolRequestPayload(
  definitions: readonly ToolDefinition[],
  toolsEnabled: boolean,
  history: readonly ChatHistoryEntry[],
): { tools?: ToolDefinition[]; tool_choice?: ToolChoice } {
  if (definitions.length === 0) return {}
  const historyUsesTools = history.some(
    (message) =>
      message.role === 'tool' ||
      (message.role === 'assistant' && (message.toolCalls?.length ?? 0) > 0),
  )
  if (!toolsEnabled && !historyUsesTools) return {}
  return {
    tools: [...definitions],
    tool_choice: toolsEnabled ? 'auto' : 'none',
  }
}

/**
 * Converts chat history to the wire shape. A long conversation can contain
 * more images than one request may carry, so keep the most recent ones and
 * report how many were omitted instead of silently pretending they were sent.
 */
export function toWireMessages(
  messages: readonly WireHistoryMessage[],
  maxImages: number = MAX_WIRE_IMAGES,
): { messages: WireMessage[]; omittedImages: number } {
  let remaining = Math.max(0, maxImages)
  let omittedImages = 0
  const wire: WireMessage[] = new Array(messages.length)
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    const images = message.images ?? []
    const keep = images.slice(Math.max(0, images.length - remaining))
    omittedImages += images.length - keep.length
    remaining -= keep.length
    wire[index] = {
      role: message.role,
      content:
        keep.length > 0
          ? [
              ...(message.content ? [{ type: 'text' as const, text: message.content }] : []),
              ...keep.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
            ]
          : message.content,
      ...(message.tool_calls && message.tool_calls.length > 0 ? { tool_calls: message.tool_calls } : {}),
      ...(message.tool_call_id ? { tool_call_id: message.tool_call_id } : {}),
    }
  }
  return { messages: wire, omittedImages }
}

export type StreamResult = { completed: boolean; error?: string; status?: number; shortfall?: number; retryable?: boolean }

interface ErrorBody {
  message?: string
  shortfall?: number
  retryable?: boolean
  credits_charged?: number
}

/**
 * Streams a chat request. Resolves when the stream ends (or the caller
 * aborts via the signal). SSE keep-alives and unknown events are ignored;
 * upstream `data: {...}` chunks are decoded for delta content.
 */
export async function streamChat(
  payload: {
    model: string
    messages: WireMessage[]
    request_id: string
    max_tokens?: number
    tools?: ToolDefinition[]
    tool_choice?: ToolChoice
    parallel_tool_calls?: boolean
  },
  accessToken: string,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<StreamResult> {
  let response: Response
  try {
    response = await fetchWithAuthRetry('/api/chat', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
    }, {
      currentToken: accessToken,
      onToken: persistAccessToken,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return { completed: false, error: 'aborted' }
    return { completed: false, error: 'Network error — check your connection.' }
  }

  if (!response.ok || !response.body) {
    const body = (await response.json().catch(() => null)) as (ErrorBody & Record<string, unknown>) | null
    const message = body?.message ?? `Chat request failed (HTTP ${response.status}).`
    return {
      completed: false,
      error: message,
      status: response.status,
      shortfall: typeof body?.shortfall === 'number' ? body.shortfall : undefined,
      retryable: typeof body?.retryable === 'boolean' ? body.retryable : undefined,
    }
  }

  const contentType =
    typeof response.headers?.get === 'function' ? (response.headers.get('content-type') ?? '') : ''
  if (contentType.includes('application/json')) {
    const body = await response.json().catch(() => null) as {
      choices?: { message?: { content?: unknown; tool_calls?: unknown } }[]
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown }
      billing?: {
        credits_charged?: unknown
        balance?: { global?: unknown; scoped?: unknown }
        status?: unknown
        source?: unknown
        model?: unknown
        provider?: unknown
      }
    } | null
    const message = body?.choices?.[0]?.message
    const content = message?.content
    if (typeof content === 'string' && content) handlers.onDelta(content)
    const toolCalls = normalizeUpstreamToolCalls(message?.tool_calls, 'call')
    if (toolCalls.length > 0) handlers.onToolCalls?.(toolCalls)
    const usage = body?.usage
    const numeric = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0 ? value : null
    const input = numeric(usage?.prompt_tokens)
    const output = numeric(usage?.completion_tokens)
    const total = numeric(usage?.total_tokens)
    const billing = body?.billing
    const source = billing?.source === 'reported' || billing?.source === 'flat_rate' ? billing.source : total !== null ? 'reported' : 'flat_rate'
    if (input !== null || output !== null || total !== null) {
      handlers.onUsage?.({ input, output, total, source })
    }
    const credits = numeric(billing?.credits_charged) ?? total
    const balanceGlobal = numeric(billing?.balance?.global) ?? 0
    const balanceScoped = numeric(billing?.balance?.scoped) ?? 0
    handlers.onSettled({
      type: 'settled',
      credits_charged: credits,
      balance: { global: balanceGlobal, scoped: balanceScoped },
      status: typeof billing?.status === 'string' ? billing.status : 'completed',
      model: typeof billing?.model === 'string' ? billing.model : undefined,
      provider: typeof billing?.provider === 'string' ? billing.provider : undefined,
    })
    // HTTP 200 + parsed JSON means the server settled the request; an empty
    // content string is an upstream content issue, not a transport failure.
    return { completed: body !== null }
  }

  const reader = response.body.getReader()
  const release = () => {
    try {
      reader.releaseLock()
    } catch {
      // already released/cancelled
    }
  }
  if (signal) {
    if (signal.aborted) {
      await reader.cancel().catch(() => {})
      release()
      return { completed: false, error: 'aborted' }
    }
    signal.addEventListener(
      'abort',
      () => {
        void reader.cancel().catch(() => {})
      },
      { once: true },
    )
  }
  const decoder = new TextDecoder()
  let buffer = ''
  let settledReceived = false
  const streamedToolCalls: ToolCall[] = []

  const handleLine = (line: string) => {
    if (!line.startsWith('data:')) return
    const raw = line.slice(5).trim()
    if (!raw || raw === '[DONE]') return
    let event: Record<string, unknown>
    try {
      event = JSON.parse(raw)
    } catch {
      return
    }
    // freellm protocol events
    if (event.type === 'usage') {
      handlers.onUsage?.({
        input: (event.input as number | null) ?? null,
        output: (event.output as number | null) ?? null,
        total: (event.total as number | null) ?? null,
        source: String(event.source ?? 'flat_rate'),
      })
      return
    }
    if (event.type === 'settled') {
      settledReceived = true
      handlers.onSettled(event as unknown as Extract<ChatSseEvent, { type: 'settled' }>)
      return
    }
    // Upstream OpenAI-compatible passthrough delta. Accept reasoning +
    // tool-call dialects so thinking models don't render empty bubbles.
    const choices = event.choices as
      | {
          delta?: {
            content?: unknown
            reasoning_content?: unknown
            text?: unknown
            tool_calls?: unknown
          }
          text?: unknown
          message?: { content?: unknown; tool_calls?: unknown }
        }[]
      | undefined
    const choice = choices?.[0]
    const delta = choice?.delta as {
      content?: unknown
      reasoning_content?: unknown
      text?: unknown
      tool_calls?: unknown
    } | undefined
    // Tool-call fragments may arrive split across many chunks; merge them by
    // index and report complete calls only after the stream has ended.
    if (delta?.tool_calls !== undefined && delta.tool_calls !== null) {
      mergeToolCallDelta(
        streamedToolCalls,
        Array.isArray(delta.tool_calls) ? delta.tool_calls : [delta.tool_calls],
      )
    }
    if (choice?.message?.tool_calls !== undefined) {
      for (const call of normalizeUpstreamToolCalls(choice.message.tool_calls, 'call')) {
        streamedToolCalls.push(call)
      }
    }
    const partText = (part: unknown): string | null => {
      if (typeof part === 'string') return part
      if (part && typeof part === 'object') {
        const t = (part as { type?: unknown; text?: unknown }).text
        if (typeof t === 'string') return t
      }
      return null
    }
    const contentParts = Array.isArray(delta?.content)
      ? (delta.content as unknown[]).map(partText).filter((t): t is string => typeof t === 'string')
      : []
    const candidates = [
      typeof delta?.content === 'string' ? delta.content : undefined,
      ...contentParts,
      typeof delta?.text === 'string' ? delta.text : undefined,
      typeof delta?.reasoning_content === 'string' ? delta.reasoning_content : undefined,
      choice?.text,
      choice?.message?.content,
      event.content,
      event.text,
      event.token,
    ]
    const content = candidates.find((candidate): candidate is string => typeof candidate === 'string' && candidate.length > 0)
    if (content) handlers.onDelta(content)
  }

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) handleLine(line)
    }
    // A final event may arrive without a trailing newline. Parse it rather
    // than silently dropping usage/settled metadata.
    buffer += decoder.decode()
    const tail = buffer.trim()
    if (tail && tail !== '[DONE]' && tail !== 'data: [DONE]') {
      // Tail may hold usage + settled without a final newline — split first.
      for (const line of tail.split('\n')) handleLine(line.trim())
    }
    release()
    const toolCalls = finalizeToolCalls(streamedToolCalls, 'call')
    if (toolCalls.length > 0) handlers.onToolCalls?.(toolCalls)
    return { completed: settledReceived }
  } catch (err) {
    try {
      await reader.cancel().catch(() => {})
    } catch {
      // ignore
    }
    release()
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { completed: false, error: 'aborted' }
    }
    return { completed: false, error: err instanceof Error ? err.message : 'Stream failed.' }
  }
}
