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
import {
  MAX_TOOL_ARGUMENT_CHARS,
  MAX_TOOL_CALLS_PER_MESSAGE,
  MAX_TOOL_RESULT_CHARS,
  TOOL_CALL_ID_PATTERN,
  TOOL_NAME_PATTERN,
  describeReceivedType,
  finalizeToolCalls,
  mergeToolCallDelta,
  normalizeUpstreamToolCalls,
  parseToolChoice,
  parseTools,
  type ToolCall,
  type ToolChoice,
  type ToolDefinition,
} from './tools.ts'

export type AnthropicChatRequest = {
  model: string
  /** System instructions (when present) followed by the conversation. */
  messages: ChatMessage[]
  max_tokens: number
  temperature?: number
  top_p?: number
  stream: boolean
  tools?: ToolDefinition[]
  tool_choice?: ToolChoice
  parallel_tool_calls?: boolean
}

export type AnthropicParseResult =
  | { ok: true; request: AnthropicChatRequest }
  | { ok: false; error: string }

type JsonRecord = { [key: string]: unknown }

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Anthropic content blocks we can forward as OpenAI content parts or tool turns. */
type AnthropicBlock = {
  type?: unknown
  text?: unknown
  source?: unknown
  id?: unknown
  name?: unknown
  input?: unknown
  tool_use_id?: unknown
  content?: unknown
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

type ConvertedPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string; detail?: string } }

function convertTextBlock(
  block: AnthropicBlock,
  label: string,
  textChars: { count: number },
): { ok: true; part: { type: 'text'; text: string } } | { ok: false; error: string } {
  if (typeof block.text !== 'string') return { ok: false, error: `${label} has a text block without text.` }
  textChars.count += block.text.length
  if (textChars.count > MAX_MESSAGE_TEXT_CHARS) {
    return { ok: false, error: `${label} exceeds ${MAX_MESSAGE_TEXT_CHARS.toLocaleString('en-US')} text characters.` }
  }
  return { ok: true, part: { type: 'text', text: block.text } }
}

function convertImageBlock(
  block: AnthropicBlock,
  label: string,
  budget: ContentBudget,
): { ok: true; part: { type: 'image_url'; image_url: { url: string } } } | { ok: false; error: string } {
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
  return { ok: true, part: { type: 'image_url', image_url: { url } } }
}

/**
 * A text-only block array is just a string: some pool upstreams only accept
 * classic string content, and joining preserves the block order.
 */
function partsToContent(parts: ConvertedPart[]): string | ConvertedPart[] {
  if (parts.every((part) => part.type === 'text')) {
    return parts.map((part) => (part as { type: 'text'; text: string }).text).join('\n')
  }
  // Copy: the caller reuses its accumulator array after flushing.
  return [...parts]
}

/**
 * Converts one Anthropic message into OpenAI-shaped messages. Assistant turns
 * may carry `tool_use` blocks (-> assistant.tool_calls); user turns may carry
 * `tool_result` blocks (-> one role:"tool" message each, keyed by tool_use_id).
 */
function convertMessage(
  raw: unknown,
  label: string,
  role: 'user' | 'assistant',
  budget: ContentBudget,
): { ok: true; messages: ChatMessage[] } | { ok: false; error: string } {
  if (typeof raw === 'string') {
    if (raw.length > MAX_MESSAGE_TEXT_CHARS) {
      return { ok: false, error: `${label} exceeds ${MAX_MESSAGE_TEXT_CHARS.toLocaleString('en-US')} text characters.` }
    }
    return { ok: true, messages: [{ role, content: raw }] }
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: `${label} must be a string or a non-empty array of content blocks.` }
  }

  const unsupported = (type: unknown) => ({
    ok: false as const,
    error: `${label} uses the unsupported block type "${String(type ?? 'unknown')}". This gateway supports text, image, and tool blocks.`,
  })

  if (role === 'assistant') {
    const parts: ConvertedPart[] = []
    const textChars = { count: 0 }
    const toolCalls: ToolCall[] = []
    const callIds = new Set<string>()

    for (const item of raw) {
      if (!isRecord(item)) return { ok: false, error: `${label} contains a non-object block.` }
      const block = item as AnthropicBlock
      if (block.type === 'text') {
        const converted = convertTextBlock(block, label, textChars)
        if (!converted.ok) return converted
        parts.push(converted.part)
        continue
      }
      if (block.type === 'image') {
        const converted = convertImageBlock(block, label, budget)
        if (!converted.ok) return converted
        parts.push(converted.part)
        continue
      }
      if (block.type === 'tool_use') {
        if (typeof block.id !== 'string' || !TOOL_CALL_ID_PATTERN.test(block.id)) {
          return { ok: false, error: `${label} has a tool_use block without a valid id.` }
        }
        if (callIds.has(block.id)) {
          return { ok: false, error: `${label} has a duplicate tool_use id "${block.id}".` }
        }
        callIds.add(block.id)
        if (typeof block.name !== 'string' || !TOOL_NAME_PATTERN.test(block.name)) {
          return { ok: false, error: `${label} has a tool_use block without a valid name.` }
        }
        if (block.input !== undefined && !isRecord(block.input)) {
          return { ok: false, error: `${label} has a tool_use block whose input is not a JSON object.` }
        }
        const args = JSON.stringify(block.input ?? {})
        if (args.length > MAX_TOOL_ARGUMENT_CHARS) {
          return { ok: false, error: `${label} has tool_use input larger than ${MAX_TOOL_ARGUMENT_CHARS.toLocaleString('en-US')} characters.` }
        }
        if (toolCalls.length >= MAX_TOOL_CALLS_PER_MESSAGE) {
          return { ok: false, error: `${label} may contain at most ${MAX_TOOL_CALLS_PER_MESSAGE} tool_use blocks.` }
        }
        toolCalls.push({
          id: block.id,
          type: 'function',
          function: { name: block.name, arguments: args },
        })
        continue
      }
      return unsupported(block.type)
    }

    return {
      ok: true,
      messages: [{
        role: 'assistant',
        content: parts.length > 0 ? partsToContent(parts) : '',
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      }],
    }
  }

  // User turn: text/image blocks become a user message; each tool_result block
  // becomes its own role:"tool" message (OpenAI keys results by tool_call_id).
  const messages: ChatMessage[] = []
  const parts: ConvertedPart[] = []
  const textChars = { count: 0 }
  const flushParts = () => {
    if (parts.length === 0) return
    messages.push({ role: 'user', content: partsToContent(parts) })
    parts.length = 0
  }

  for (const item of raw) {
    if (!isRecord(item)) return { ok: false, error: `${label} contains a non-object block.` }
    const block = item as AnthropicBlock
    if (block.type === 'text') {
      const converted = convertTextBlock(block, label, textChars)
      if (!converted.ok) return converted
      parts.push(converted.part)
      continue
    }
    if (block.type === 'image') {
      const converted = convertImageBlock(block, label, budget)
      if (!converted.ok) return converted
      parts.push(converted.part)
      continue
    }
    if (block.type === 'tool_result') {
      flushParts()
      if (typeof block.tool_use_id !== 'string' || !TOOL_CALL_ID_PATTERN.test(block.tool_use_id)) {
        return { ok: false, error: `${label} has a tool_result block without a valid tool_use_id.` }
      }
      let resultText = ''
      if (typeof block.content === 'string') {
        resultText = block.content
      } else if (Array.isArray(block.content)) {
        const texts: string[] = []
        for (const resultBlock of block.content) {
          if (!isRecord(resultBlock) || resultBlock.type !== 'text' || typeof resultBlock.text !== 'string') {
            return { ok: false, error: `${label} has a tool_result block with unsupported content. Use a string or text blocks.` }
          }
          texts.push(resultBlock.text)
        }
        resultText = texts.join('\n')
      } else if (block.content !== undefined && block.content !== null) {
        return { ok: false, error: `${label} has a tool_result block with unsupported content. Use a string or text blocks.` }
      }
      if (resultText.length > MAX_TOOL_RESULT_CHARS) {
        return { ok: false, error: `${label} has a tool_result larger than ${MAX_TOOL_RESULT_CHARS.toLocaleString('en-US')} characters.` }
      }
      messages.push({ role: 'tool', tool_call_id: block.tool_use_id, content: resultText })
      continue
    }
    return unsupported(block.type)
  }
  flushParts()
  if (messages.length === 0) return { ok: false, error: `${label} contains no content.` }
  return { ok: true, messages }
}

function parseAnthropicTools(raw: unknown): { ok: true; tools: ToolDefinition[] } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, tools: [] }
  if (!Array.isArray(raw)) return { ok: false, error: 'tools must be an array.' }
  const converted: unknown[] = []
  for (const [index, item] of raw.entries()) {
    if (!isRecord(item)) return { ok: false, error: `tools[${index}] must be an object.` }
    if (item.type !== undefined && item.type !== 'custom') {
      return {
        ok: false,
        error: `tools[${index}].type ${describeReceivedType(item.type)} is not supported; only custom tools are supported.`,
      }
    }
    converted.push({
      type: 'function',
      function: {
        name: item.name,
        ...(item.description !== undefined ? { description: item.description } : {}),
        ...(item.input_schema !== undefined ? { parameters: item.input_schema } : {}),
      },
    })
  }
  const parsed = parseTools(converted)
  if (!parsed.ok) return { ok: false, error: parsed.error.replace(/tools\[(\d+)\]\.function\./g, 'tools[$1].') }
  return parsed
}

function parseAnthropicToolChoice(
  raw: unknown,
  tools: ToolDefinition[],
): { ok: true; toolChoice: ToolChoice | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, toolChoice: undefined }
  if (!isRecord(raw)) return { ok: false, error: 'tool_choice must be an object.' }
  if (raw.disable_parallel_tool_use !== undefined && typeof raw.disable_parallel_tool_use !== 'boolean') {
    return { ok: false, error: 'tool_choice.disable_parallel_tool_use must be a boolean.' }
  }
  let canonical: unknown
  if (raw.type === 'auto') canonical = 'auto'
  else if (raw.type === 'any') canonical = 'required'
  else if (raw.type === 'none') canonical = 'none'
  else if (raw.type === 'tool') canonical = { type: 'function', function: { name: raw.name } }
  else return { ok: false, error: 'tool_choice.type must be auto, any, tool, or none.' }
  return parseToolChoice(canonical, tools)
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

  const parsedTools = parseAnthropicTools(value.tools)
  if (!parsedTools.ok) return parsedTools
  const tools = parsedTools.tools
  const parsedToolChoice = parseAnthropicToolChoice(value.tool_choice, tools)
  if (!parsedToolChoice.ok) return parsedToolChoice
  const disableParallelToolUse = isRecord(value.tool_choice) && value.tool_choice.disable_parallel_tool_use === true

  for (const field of ['thinking', 'top_k', 'stop_sequences', 'mcp_servers'] as const) {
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
    const converted = convertMessage(message.content, `messages[${index}].content`, role, budget)
    if (!converted.ok) return converted
    messages.push(...converted.messages)
  }

  const temperature = value.temperature
  const topP = value.top_p
  if (temperature !== undefined && (typeof temperature !== 'number' || !Number.isFinite(temperature))) {
    return { ok: false, error: 'temperature must be a number.' }
  }
  if (topP !== undefined && (typeof topP !== 'number' || !Number.isFinite(topP))) {
    return { ok: false, error: 'top_p must be a number.' }
  }
  if (typeof temperature === 'number' && (temperature < 0 || temperature > 2)) {
    return { ok: false, error: 'temperature must be between 0 and 2.' }
  }
  if (typeof topP === 'number' && (topP < 0 || topP > 1)) {
    return { ok: false, error: 'top_p must be between 0 and 1.' }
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
      ...(tools.length > 0 ? { tools } : {}),
      ...(parsedToolChoice.toolChoice !== undefined ? { tool_choice: parsedToolChoice.toolChoice } : {}),
      ...(disableParallelToolUse ? { parallel_tool_calls: false } : {}),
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

/** Parses a tool-call arguments JSON string into Anthropic's object `input`. */
function toolInput(argumentsText: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(argumentsText)
    if (isRecord(parsed)) return parsed
  } catch {
    // Malformed model JSON is surfaced as an empty input, never thrown.
  }
  return {}
}

/** Maps one OpenAI completion object onto Anthropic's message shape. */
export function toAnthropicMessage(
  completion: Record<string, unknown>,
  model: string,
  messageId: string,
): Record<string, unknown> | null {
  const choices = completion.choices
  if (!Array.isArray(choices) || choices.length === 0) return null
  const choice = choices[0] as {
    message?: { content?: unknown; tool_calls?: unknown }
    finish_reason?: unknown
  }
  const rawText = choice?.message?.content
  const toolCalls = normalizeUpstreamToolCalls(choice?.message?.tool_calls, `toolu_${messageId}`)
  if (typeof rawText !== 'string' && toolCalls.length === 0) return null
  const text = typeof rawText === 'string' ? rawText : ''
  const usage = isRecord(completion.usage) ? completion.usage : null
  const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

  const content: Record<string, unknown>[] = []
  if (text.length > 0) content.push({ type: 'text', text })
  for (const call of toolCalls) {
    content.push({
      type: 'tool_use',
      id: call.id,
      name: call.function.name,
      input: toolInput(call.function.arguments),
    })
  }

  // A truncated (max_tokens) or filtered turn keeps its own stop_reason even
  // when partial tool_use blocks were emitted, so clients don't run a cut-off call.
  const reason = stopReason(choice?.finish_reason)
  const stop = reason === 'end_turn' && toolCalls.length > 0 ? 'tool_use' : reason

  return {
    id: messageId,
    type: 'message',
    role: 'assistant',
    model,
    content,
    stop_reason: stop,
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
 * message events, including tool_use content blocks.
 *
 * `message_start` is emitted before any content arrives, so its input token
 * count is 0: the gateway only learns usage at the end of the stream. The real
 * counts are included in `message_delta` (Anthropic's schema carries
 * output_tokens there; input_tokens is an added field clients can read).
 *
 * Streamed OpenAI tool-call fragments are accumulated and emitted as complete
 * Anthropic tool_use blocks at flush: Anthropic requires `content_block_start`
 * to carry the tool id and name, and OpenAI may split name and arguments
 * across arbitrary chunks.
 */
export function toAnthropicSseStream(
  source: ReadableStream<Uint8Array>,
  options: { model: string; messageId: string },
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let buffer = ''
  let finishReason: string | null = null
  let inputTokens = 0
  let outputTokens = 0
  let sawContent = false
  let streamError: string | null = null
  let textStarted = false
  let textIndex = 0
  let nextIndex = 0
  const pendingToolCalls: ToolCall[] = []

  const event = (type: string, data: Record<string, unknown>) =>
    encoder.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)

  const startTextBlock = (controller: TransformStreamDefaultController<Uint8Array>) => {
    if (textStarted) return
    textStarted = true
    textIndex = nextIndex
    nextIndex += 1
    controller.enqueue(
      event('content_block_start', {
        type: 'content_block_start',
        index: textIndex,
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
            ? choices[0] as { delta?: { content?: unknown; tool_calls?: unknown }; finish_reason?: unknown }
            : null
          if (typeof choice?.finish_reason === 'string') finishReason = choice.finish_reason
          const delta = choice?.delta?.content
          if (typeof delta === 'string' && delta.length > 0) {
            sawContent = true
            startTextBlock(controller)
            controller.enqueue(
              event('content_block_delta', {
                type: 'content_block_delta',
                index: textIndex,
                delta: { type: 'text_delta', text: delta },
              }),
            )
          }
          const rawToolCalls = choice?.delta?.tool_calls
          const hasToolCallsDelta = Array.isArray(rawToolCalls)
            ? rawToolCalls.length > 0
            : isRecord(rawToolCalls)
          if (hasToolCallsDelta) {
            sawContent = true
            mergeToolCallDelta(pendingToolCalls, Array.isArray(rawToolCalls) ? rawToolCalls : [rawToolCalls])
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
        if (textStarted) {
          controller.enqueue(event('content_block_stop', { type: 'content_block_stop', index: textIndex }))
        }
        const toolCalls = finalizeToolCalls(pendingToolCalls, `toolu_${options.messageId}`)
        for (const call of toolCalls) {
          const index = nextIndex
          nextIndex += 1
          controller.enqueue(
            event('content_block_start', {
              type: 'content_block_start',
              index,
              content_block: {
                type: 'tool_use',
                id: call.id,
                name: call.function.name,
                input: {},
              },
            }),
          )
          if (call.function.arguments.length > 0) {
            controller.enqueue(
              event('content_block_delta', {
                type: 'content_block_delta',
                index,
                delta: { type: 'input_json_delta', partial_json: call.function.arguments },
              }),
            )
          }
          controller.enqueue(event('content_block_stop', { type: 'content_block_stop', index }))
        }
        const reason = stopReason(finishReason)
        controller.enqueue(
          event('message_delta', {
            type: 'message_delta',
            delta: {
              stop_reason: reason === 'end_turn' && toolCalls.length > 0 ? 'tool_use' : reason,
              stop_sequence: null,
            },
            usage: { output_tokens: outputTokens, input_tokens: inputTokens },
          }),
        )
        controller.enqueue(event('message_stop', { type: 'message_stop' }))
      },
    }),
  )
}
