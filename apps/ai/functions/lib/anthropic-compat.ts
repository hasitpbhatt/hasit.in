// Anthropic Messages API compatibility for the /v1 surface.
//
// Anthropic-shaped clients send `POST /v1/messages` with `x-api-key` and
// `anthropic-version`, a `system` field beside `messages`, and content blocks.
// The gateway's own contract is OpenAI chat completions, so this module only
// translates: the route dispatches the translated request through
// /v1/chat/completions, which keeps auth, the pool, failover, metering and
// settlement in one implementation.

import {
  MAX_IMAGE_URL_CHARS,
  MAX_IMAGES_PER_REQUEST,
  MAX_MESSAGE_TEXT_CHARS,
  MAX_TOTAL_IMAGE_URL_CHARS,
  isAllowedImageUrl,
  type ChatMessage,
} from './openai-messages.ts'

export type AnthropicChatRequest = {
  model: string
  /** System instructions (when present) followed by the conversation. */
  messages: ChatMessage[]
  max_tokens: number
  temperature?: number
  top_p?: number
  stream: boolean
}

export type AnthropicParseResult =
  | { ok: true; request: AnthropicChatRequest }
  | { ok: false; error: string }

type JsonRecord = { [key: string]: unknown }

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Anthropic content blocks we can forward as OpenAI content parts. */
type AnthropicBlock = {
  type?: unknown
  text?: unknown
  source?: unknown
}

function systemText(raw: unknown): string | null | false {
  if (raw === undefined) return null
  if (typeof raw === 'string') return raw
  if (!Array.isArray(raw)) return false
  const texts: string[] = []
  for (const block of raw) {
    if (!isRecord(block) || block.type !== 'text' || typeof block.text !== 'string') return false
    texts.push(block.text)
  }
  return texts.join('\n')
}

function imageUrlFromBlock(block: AnthropicBlock): string | null {
  const source = block.source
  if (!isRecord(source)) return null
  if (source.type === 'base64') {
    const mediaType = source.media_type
    const data = source.data
    if (typeof mediaType !== 'string' || typeof data !== 'string') return null
    if (!/^image\/[a-z0-9.+-]+$/i.test(mediaType)) return null
    return `data:${mediaType};base64,${data}`
  }
  if (source.type === 'url') {
    return typeof source.url === 'string' ? source.url : null
  }
  return null
}

type ContentBudget = { images: number; imageChars: number }

function convertContent(
  raw: unknown,
  label: string,
  budget: ContentBudget,
): { ok: true; content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string; detail?: string } }> } | { ok: false; error: string } {
  if (typeof raw === 'string') {
    if (raw.length > MAX_MESSAGE_TEXT_CHARS) {
      return { ok: false, error: `${label} exceeds ${MAX_MESSAGE_TEXT_CHARS.toLocaleString('en-US')} text characters.` }
    }
    return { ok: true, content: raw }
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: `${label} must be a string or a non-empty array of content blocks.` }
  }

  const parts: Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string; detail?: string } }> = []
  let textChars = 0
  for (const item of raw) {
    if (!isRecord(item)) return { ok: false, error: `${label} contains a non-object block.` }
    const block = item as AnthropicBlock
    if (block.type === 'text') {
      if (typeof block.text !== 'string') return { ok: false, error: `${label} has a text block without text.` }
      textChars += block.text.length
      if (textChars > MAX_MESSAGE_TEXT_CHARS) {
        return { ok: false, error: `${label} exceeds ${MAX_MESSAGE_TEXT_CHARS.toLocaleString('en-US')} text characters.` }
      }
      parts.push({ type: 'text', text: block.text })
      continue
    }
    if (block.type === 'image') {
      const url = imageUrlFromBlock(block)
      if (!url) return { ok: false, error: `${label} has an unsupported image source. Use base64 or url.` }
      // Same policy as the rest of the gateway: public HTTPS or base64 image
      // data only. Checked here so the caller gets an Anthropic-shaped error
      // instead of a generic 400 from the inner route.
      if (!isAllowedImageUrl(url)) {
        return { ok: false, error: `${label} has an image that is not public HTTPS or base64 image data.` }
      }
      if (budget.images <= 0) return { ok: false, error: `Too many images: the limit is ${MAX_IMAGES_PER_REQUEST} per request.` }
      if (url.length > MAX_IMAGE_URL_CHARS) {
        return { ok: false, error: `${label} has an image larger than ${MAX_IMAGE_URL_CHARS.toLocaleString('en-US')} characters.` }
      }
      if (url.length > budget.imageChars) {
        return { ok: false, error: `Images exceed the ${MAX_TOTAL_IMAGE_URL_CHARS.toLocaleString('en-US')} character request budget.` }
      }
      budget.images -= 1
      budget.imageChars -= url.length
      parts.push({ type: 'image_url', image_url: { url } })
      continue
    }
    return {
      ok: false,
      error: `${label} uses the unsupported block type "${String(block.type ?? 'unknown')}". This gateway supports text and image blocks.`,
    }
  }

  // A text-only block array is just a string: some pool upstreams only accept
  // classic string content, and joining preserves the block order.
  if (parts.every((part) => part.type === 'text')) {
    return { ok: true, content: parts.map((part) => part.text).join('\n') }
  }
  return { ok: true, content: parts }
}

/**
 * Translates one Anthropic Messages request into the OpenAI-shaped payload the
 * gateway already understands. Returns an Anthropic-style error string when
 * the request uses something this surface cannot honour.
 */
export function parseAnthropicRequest(value: unknown): AnthropicParseResult {
  if (!isRecord(value)) return { ok: false, error: 'Request body must be a JSON object.' }

  const model = typeof value.model === 'string' ? value.model.trim() : ''
  if (!model) return { ok: false, error: 'model is required.' }

  if (value.tools !== undefined && !(Array.isArray(value.tools) && value.tools.length === 0)) {
    return { ok: false, error: 'tools are not supported by this gateway.' }
  }
  for (const field of ['tool_choice', 'thinking', 'top_k', 'stop_sequences', 'mcp_servers'] as const) {
    if (value[field] !== undefined) return { ok: false, error: `${field} is not supported by this gateway.` }
  }

  const maxTokens = value.max_tokens
  if (typeof maxTokens !== 'number' || !Number.isInteger(maxTokens) || maxTokens <= 0) {
    return { ok: false, error: 'max_tokens must be a positive integer.' }
  }

  const system = systemText(value.system)
  if (system === false) return { ok: false, error: 'system must be a string or an array of text blocks.' }
  if (system !== null && system.length > MAX_MESSAGE_TEXT_CHARS) {
    return {
      ok: false,
      error: `system exceeds ${MAX_MESSAGE_TEXT_CHARS.toLocaleString('en-US')} text characters.`,
    }
  }

  if (!Array.isArray(value.messages) || value.messages.length === 0) {
    return { ok: false, error: 'messages must be a non-empty array.' }
  }

  const budget: ContentBudget = { images: MAX_IMAGES_PER_REQUEST, imageChars: MAX_TOTAL_IMAGE_URL_CHARS }
  const messages: ChatMessage[] = []
  if (system) messages.push({ role: 'system', content: system })

  for (let index = 0; index < value.messages.length; index += 1) {
    const message = value.messages[index]
    if (!isRecord(message)) return { ok: false, error: `messages[${index}] must be an object.` }
    const role = message.role
    if (role !== 'user' && role !== 'assistant') {
      return { ok: false, error: `messages[${index}].role must be user or assistant.` }
    }
    const converted = convertContent(message.content, `messages[${index}].content`, budget)
    if (!converted.ok) return converted
    messages.push({ role, content: converted.content })
  }

  const temperature = value.temperature
  const topP = value.top_p
  if (temperature !== undefined && (typeof temperature !== 'number' || !Number.isFinite(temperature))) {
    return { ok: false, error: 'temperature must be a number.' }
  }
  if (topP !== undefined && (typeof topP !== 'number' || !Number.isFinite(topP))) {
    return { ok: false, error: 'top_p must be a number.' }
  }
  if (value.stream !== undefined && typeof value.stream !== 'boolean') {
    return { ok: false, error: 'stream must be a boolean.' }
  }

  return {
    ok: true,
    request: {
      model,
      messages,
      max_tokens: maxTokens,
      ...(temperature !== undefined ? { temperature } : {}),
      ...(topP !== undefined ? { top_p: topP } : {}),
      stream: value.stream === true,
    },
  }
}

function stopReason(finishReason: unknown): string {
  if (finishReason === 'length') return 'max_tokens'
  if (finishReason === 'content_filter') return 'refusal'
  if (finishReason === 'tool_calls' || finishReason === 'function_call') return 'tool_use'
  return 'end_turn'
}

/** Anthropic's error envelope, used for every failure on /v1/messages. */
export function anthropicError(status: number, message: string): Record<string, unknown> {
  const type =
    status === 400 || status === 422 ? 'invalid_request_error'
      : status === 401 ? 'authentication_error'
        : status === 402 || status === 403 ? 'permission_error'
          : status === 404 ? 'not_found_error'
            : status === 413 ? 'request_too_large'
              : status === 429 ? 'rate_limit_error'
                : status === 529 ? 'overloaded_error'
                  : status >= 500 ? 'api_error'
                    : 'invalid_request_error'
  return { type: 'error', error: { type, message } }
}

/** Maps one OpenAI completion object onto Anthropic's message shape. */
export function toAnthropicMessage(
  completion: Record<string, unknown>,
  model: string,
  messageId: string,
): Record<string, unknown> | null {
  const choices = completion.choices
  if (!Array.isArray(choices) || choices.length === 0) return null
  const choice = choices[0] as { message?: { content?: unknown }; finish_reason?: unknown }
  const text = choice?.message?.content
  if (typeof text !== 'string') return null
  const usage = isRecord(completion.usage) ? completion.usage : null
  const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

  return {
    id: messageId,
    type: 'message',
    role: 'assistant',
    model,
    content: text.length > 0 ? [{ type: 'text', text }] : [],
    stop_reason: stopReason(choice?.finish_reason),
    stop_sequence: null,
    usage: {
      input_tokens: number(usage?.prompt_tokens),
      output_tokens: number(usage?.completion_tokens),
    },
    ...(isRecord(completion.freellm) ? { hasit: completion.freellm } : {}),
  }
}

/**
 * Rewrites the OpenAI SSE chunks from /v1/chat/completions into Anthropic
 * message events.
 *
 * `message_start` is emitted before any content arrives, so its input token
 * count is 0: the gateway only learns usage at the end of the stream. The real
 * counts are included in `message_delta` (Anthropic's schema carries
 * output_tokens there; input_tokens is an added field clients can read).
 */
export function toAnthropicSseStream(
  source: ReadableStream<Uint8Array>,
  options: { model: string; messageId: string },
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let buffer = ''
  let blockStarted = false
  let finishReason: string | null = null
  let inputTokens = 0
  let outputTokens = 0
  let sawContent = false
  let streamError: string | null = null

  const event = (type: string, data: Record<string, unknown>) =>
    encoder.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)

  const startBlock = (controller: TransformStreamDefaultController<Uint8Array>) => {
    if (blockStarted) return
    blockStarted = true
    controller.enqueue(
      event('content_block_start', {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'text', text: '' },
      }),
    )
  }

  // A source error must become an Anthropic `error` event: pipeThrough would
  // otherwise skip flush and leave the client with a truncated stream it
  // cannot tell apart from a successful short answer.
  const reader = source.getReader()
  const guarded = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await reader.read()
        if (next.done) controller.close()
        else controller.enqueue(next.value)
      } catch (error) {
        const message = error instanceof Error ? error.message : 'The upstream stream failed.'
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ __hasit_stream_error: message })}\n\n`))
        controller.close()
      }
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })

  return guarded.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      start(controller) {
        controller.enqueue(
          event('message_start', {
            type: 'message_start',
            message: {
              id: options.messageId,
              type: 'message',
              role: 'assistant',
              model: options.model,
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 0, output_tokens: 0 },
            },
          }),
        )
      },
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('data:')) continue
          const raw = line.slice(5).trim()
          if (!raw || raw === '[DONE]') continue
          let parsed: Record<string, unknown>
          try {
            parsed = JSON.parse(raw) as Record<string, unknown>
          } catch {
            continue
          }
          if (typeof parsed.__hasit_stream_error === 'string') {
            streamError = parsed.__hasit_stream_error
            continue
          }
          const usage = isRecord(parsed.usage) ? parsed.usage : null
          if (typeof usage?.prompt_tokens === 'number') inputTokens = usage.prompt_tokens
          if (typeof usage?.completion_tokens === 'number') outputTokens = usage.completion_tokens

          const choices = parsed.choices
          const choice = Array.isArray(choices) && choices.length > 0
            ? choices[0] as { delta?: { content?: unknown }; finish_reason?: unknown }
            : null
          if (typeof choice?.finish_reason === 'string') finishReason = choice.finish_reason
          const delta = choice?.delta?.content
          if (typeof delta === 'string' && delta.length > 0) {
            sawContent = true
            startBlock(controller)
            controller.enqueue(
              event('content_block_delta', {
                type: 'content_block_delta',
                index: 0,
                delta: { type: 'text_delta', text: delta },
              }),
            )
          }
        }
      },
      flush(controller) {
        if (streamError) {
          controller.enqueue(event('error', { type: 'error', error: { type: 'api_error', message: streamError } }))
          return
        }
        if (!sawContent) {
          // The gateway bills an empty completion as a failure, so it must not
          // look like a successful end_turn to the client either.
          controller.enqueue(event('error', {
            type: 'error',
            error: { type: 'api_error', message: 'The model returned no content.' },
          }))
          return
        }
        startBlock(controller)
        controller.enqueue(event('content_block_stop', { type: 'content_block_stop', index: 0 }))
        controller.enqueue(
          event('message_delta', {
            type: 'message_delta',
            delta: { stop_reason: stopReason(finishReason), stop_sequence: null },
            usage: { output_tokens: outputTokens, input_tokens: inputTokens },
          }),
        )
        controller.enqueue(event('message_stop', { type: 'message_stop' }))
      },
    }),
  )
}
