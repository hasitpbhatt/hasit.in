import { parseOpenAiMessages, type ChatMessage } from './openai-messages.ts'

export type ChatResponseFormat =
  | { type: 'json_object' }
  | { type: 'json_schema'; json_schema: { name: string; schema: unknown; strict?: boolean } }

/** Public Responses API `text.format` shape. */
export type ResponseTextFormat =
  | { type: 'json_object' }
  | { type: 'json_schema'; name: string; schema: unknown; strict?: boolean }

export type ResponsesChatRequest = {
  model: string
  messages: ChatMessage[]
  max_tokens?: number
  temperature?: number
  top_p?: number
  response_format?: ChatResponseFormat
}

export type ResponsesParseResult =
  | { ok: true; request: ResponsesChatRequest; instructions: string | null; textFormat: ResponseTextFormat | null }
  | { ok: false; error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseChatFormat(value: unknown): ChatResponseFormat | null | false {
  if (value === undefined) return null
  if (!isRecord(value)) return false
  const format = value
  if (format.type === 'json_object') return { type: 'json_object' }
  if (format.type !== 'json_schema' || !isRecord(format.json_schema)) return false
  const schema = format.json_schema
  if (typeof schema.name !== 'string' || !schema.name.trim() || !('schema' in schema)) return false
  if (schema.strict !== undefined && typeof schema.strict !== 'boolean') return false
  return {
    type: 'json_schema',
    json_schema: {
      name: schema.name,
      schema: schema.schema,
      ...(typeof schema.strict === 'boolean' ? { strict: schema.strict } : {}),
    },
  }
}

export function parseChatResponseFormat(value: unknown): ChatResponseFormat | null | false {
  return parseChatFormat(value)
}

function parseTextFormat(value: unknown): ResponseTextFormat | null | false {
  if (value === undefined) return null
  if (!isRecord(value) || !('format' in value)) return false
  const format = value.format
  if (!isRecord(format)) return false
  if (format.type === 'text') return null
  if (format.type === 'json_object') return { type: 'json_object' }
  if (format.type !== 'json_schema' || typeof format.name !== 'string' || !format.name.trim() || !('schema' in format)) {
    return false
  }
  if (format.strict !== undefined && typeof format.strict !== 'boolean') return false
  return {
    type: 'json_schema',
    name: format.name,
    schema: format.schema,
    ...(typeof format.strict === 'boolean' ? { strict: format.strict } : {}),
  }
}

function toChatFormat(format: ResponseTextFormat): ChatResponseFormat {
  if (format.type === 'json_object') return format
  return {
    type: 'json_schema',
    json_schema: {
      name: format.name,
      schema: format.schema,
      ...(format.strict !== undefined ? { strict: format.strict } : {}),
    },
  }
}

function toInputMessages(input: unknown): { ok: true; messages: ChatMessage[] } | { ok: false; error: string } {
  if (typeof input === 'string') {
    return { ok: true, messages: [{ role: 'user', content: input }] }
  }
  if (!Array.isArray(input) || input.length === 0 || input.length > 100) {
    return { ok: false, error: 'input must be a non-empty string or an array of at most 100 messages.' }
  }

  const messages: unknown[] = []
  for (const [index, item] of input.entries()) {
    if (!isRecord(item)) return { ok: false, error: `input[${index}] must be an object.` }
    const role = item.role === 'developer' ? 'system' : item.role
    if (role !== 'system' && role !== 'user' && role !== 'assistant') {
      return { ok: false, error: `input[${index}].role must be system, developer, user, or assistant.` }
    }

    let content: unknown = item.content
    if (Array.isArray(content)) {
      content = content.map((part) => {
        if (!isRecord(part)) return part
        if (part.type === 'input_text') return { type: 'text', text: part.text }
        if (part.type === 'input_image' && isRecord(part.image_url)) {
          return { type: 'image_url', image_url: part.image_url }
        }
        if (part.type === 'input_image' && typeof part.image_url === 'string') {
          return { type: 'image_url', image_url: { url: part.image_url, detail: part.detail } }
        }
        return part
      })
    }
    messages.push({ role, content })
  }

  const parsed = parseOpenAiMessages(messages)
  return parsed.ok ? parsed : { ok: false, error: parsed.error }
}

export function parseResponsesRequest(value: unknown): ResponsesParseResult {
  if (!isRecord(value)) return { ok: false, error: 'Request body must be a JSON object.' }
  if (value.stream === true) return { ok: false, error: 'Streaming Responses requests are not supported yet.' }
  if (value.previous_response_id !== undefined) {
    return { ok: false, error: 'previous_response_id is not supported; send the conversation input explicitly.' }
  }
  if (value.store !== undefined && typeof value.store !== 'boolean') {
    return { ok: false, error: 'store must be a boolean.' }
  }
  if (value.store === true) {
    return { ok: false, error: 'Stored response retrieval is not supported yet; use an Idempotency-Key to replay a response.' }
  }
  if (value.stream !== undefined && typeof value.stream !== 'boolean') {
    return { ok: false, error: 'stream must be a boolean.' }
  }
  for (const unsupported of ['background', 'conversation', 'prompt', 'reasoning', 'tool_choice', 'parallel_tool_calls', 'truncation']) {
    if (value[unsupported] !== undefined) {
      return { ok: false, error: `${unsupported} is not supported by this Responses endpoint.` }
    }
  }
  if (value.tools !== undefined && (!Array.isArray(value.tools) || value.tools.length > 0)) {
    return { ok: false, error: 'Tools are not supported by this Responses endpoint.' }
  }

  const model = typeof value.model === 'string' ? value.model.trim() : ''
  if (!model) return { ok: false, error: 'model is required.' }

  const parsedInput = toInputMessages(value.input)
  if (!parsedInput.ok) return parsedInput
  const instructions = typeof value.instructions === 'string' ? value.instructions : null
  if (instructions !== null && instructions.length > 100_000) {
    return { ok: false, error: 'instructions exceeds the size limit.' }
  }
  const messages = instructions
    ? [
        { role: 'system' as const, content: instructions },
        ...parsedInput.messages,
      ]
    : parsedInput.messages
  const validatedMessages = parseOpenAiMessages(messages)
  if (!validatedMessages.ok) return { ok: false, error: validatedMessages.error }

  const textFormat = parseTextFormat(value.text)
  if (textFormat === false) {
    return { ok: false, error: 'text.format must be text, json_object, or a named json_schema format.' }
  }

  const maxOutputTokens = value.max_output_tokens
  if (maxOutputTokens !== undefined &&
      (typeof maxOutputTokens !== 'number' || !Number.isInteger(maxOutputTokens) || maxOutputTokens < 1)) {
    return { ok: false, error: 'max_output_tokens must be a positive integer.' }
  }
  for (const parameter of ['temperature', 'top_p'] as const) {
    const setting = value[parameter]
    if (setting !== undefined && (typeof setting !== 'number' || !Number.isFinite(setting))) {
      return { ok: false, error: `${parameter} must be a finite number.` }
    }
  }
  if (typeof value.temperature === 'number' && (value.temperature < 0 || value.temperature > 2)) {
    return { ok: false, error: 'temperature must be between 0 and 2.' }
  }
  if (typeof value.top_p === 'number' && (value.top_p < 0 || value.top_p > 1)) {
    return { ok: false, error: 'top_p must be between 0 and 1.' }
  }

  return {
    ok: true,
    instructions,
    textFormat,
    request: {
      model,
      messages: validatedMessages.messages,
      ...(typeof maxOutputTokens === 'number' ? { max_tokens: maxOutputTokens } : {}),
      ...(typeof value.temperature === 'number' ? { temperature: value.temperature } : {}),
      ...(typeof value.top_p === 'number' ? { top_p: value.top_p } : {}),
      ...(textFormat ? { response_format: toChatFormat(textFormat) } : {}),
    },
  }
}

export function toResponseObject(
  completion: Record<string, unknown>,
  params: {
    instructions: string | null
    textFormat: ResponseTextFormat | null
    temperature?: number
    top_p?: number
  },
): Record<string, unknown> | null {
  const choice = (completion.choices as Array<{
    message?: { content?: unknown }
    finish_reason?: unknown
  }> | undefined)?.[0]
  const text = choice?.message?.content
  if (typeof text !== 'string') return null
  const incomplete = choice?.finish_reason === 'length'

  const usage = completion.usage as
    | { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown }
    | undefined
  const hasUsage = typeof usage?.prompt_tokens === 'number' && typeof usage?.completion_tokens === 'number'
  const inputTokens = hasUsage ? usage.prompt_tokens as number : 0
  const outputTokens = hasUsage ? usage.completion_tokens as number : 0
  const totalTokens = hasUsage
    ? typeof usage?.total_tokens === 'number' ? usage.total_tokens : inputTokens + outputTokens
    : 0
  const completionId = typeof completion.id === 'string' ? completion.id : crypto.randomUUID()
  const responseId = completionId.startsWith('chatcmpl-')
    ? `resp_${completionId.slice('chatcmpl-'.length)}`
    : `resp_${completionId}`
  const outputId = `msg_${responseId.slice('resp_'.length)}`
  const createdAt = typeof completion.created === 'number' ? completion.created : Math.floor(Date.now() / 1000)

  return {
    id: responseId,
    object: 'response',
    created_at: createdAt,
    status: incomplete ? 'incomplete' : 'completed',
    error: null,
    incomplete_details: incomplete ? { reason: 'max_output_tokens' } : null,
    model: completion.model,
    output: [{
      id: outputId,
      type: 'message',
      status: incomplete ? 'incomplete' : 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text, annotations: [] }],
    }],
    output_text: text,
    usage: hasUsage ? {
      input_tokens: inputTokens,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: outputTokens,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: totalTokens,
    } : null,
    metadata: {},
    temperature: params.temperature ?? null,
    top_p: params.top_p ?? null,
    tool_choice: 'none',
    tools: [],
    parallel_tool_calls: false,
    text: {
      format: params.textFormat ?? { type: 'text' },
    },
    store: false,
    ...(params.instructions !== null ? { instructions: params.instructions } : {}),
  }
}
