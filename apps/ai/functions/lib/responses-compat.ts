import { MAX_MESSAGE_TEXT_CHARS, normalizeChatRole, parseOpenAiMessages, type ChatMessage } from './openai-messages.ts'
import {
  describeReceivedType,
  normalizeUpstreamToolCalls,
  parseParallelToolCalls,
  parseToolChoice,
  parseTools,
  type ToolChoice,
  type ToolDefinition,
} from './tools.ts'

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
  tools?: ToolDefinition[]
  tool_choice?: ToolChoice
  parallel_tool_calls?: boolean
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

/**
 * Responses API function tools are flat ({type, name, description, parameters});
 * the gateway's canonical shape nests them under `function`.
 */
function parseResponsesTools(raw: unknown): { ok: true; tools: ToolDefinition[] } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, tools: [] }
  if (!Array.isArray(raw)) return { ok: false, error: 'tools must be an array of function tools.' }
  const converted: unknown[] = []
  for (const [index, item] of raw.entries()) {
    if (!isRecord(item)) return { ok: false, error: `tools[${index}] must be an object.` }
    if (item.type === undefined) {
      // Tolerate an omitted type on an unambiguous function shape (flat
      // Responses fields or a nested `function` object); canonical tools
      // forwarded upstream always carry type: "function".
      if (!isRecord(item.function) && typeof item.name !== 'string') {
        return { ok: false, error: `tools[${index}].type is required; only "function" tools are supported.` }
      }
    } else if (item.type !== 'function') {
      return {
        ok: false,
        error: `tools[${index}].type ${describeReceivedType(item.type)} is not supported; only function tools are supported.`,
      }
    }
    const fn = isRecord(item.function) ? item.function : item
    converted.push({
      type: 'function',
      function: {
        name: fn.name,
        ...(fn.description !== undefined ? { description: fn.description } : {}),
        ...(fn.parameters !== undefined ? { parameters: fn.parameters } : {}),
        ...(fn.strict !== undefined ? { strict: fn.strict } : {}),
      },
    })
  }
  const parsed = parseTools(converted)
  if (!parsed.ok) return { ok: false, error: parsed.error.replace(/tools\[(\d+)\]\.function\./g, 'tools[$1].') }
  return parsed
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

    // Responses tool-conversation items: a prior call by the model and its output.
    if (item.type === 'function_call') {
      if (typeof item.call_id !== 'string' || typeof item.name !== 'string') {
        return { ok: false, error: `input[${index}] function_call requires call_id and name.` }
      }
      if (typeof item.arguments !== 'string') {
        return { ok: false, error: `input[${index}] function_call.arguments must be a JSON string.` }
      }
      messages.push({
        role: 'assistant',
        content: null,
        tool_calls: [{
          id: item.call_id,
          type: 'function',
          function: { name: item.name, arguments: item.arguments },
        }],
      })
      continue
    }
    if (item.type === 'function_call_output') {
      if (typeof item.call_id !== 'string') {
        return { ok: false, error: `input[${index}] function_call_output requires call_id.` }
      }
      let output: unknown = item.output
      if (Array.isArray(output)) {
        output = output.map((part) => {
          if (!isRecord(part)) return part
          if (part.type === 'input_text' || part.type === 'output_text') return { type: 'text', text: part.text }
          return part
        })
      }
      messages.push({ role: 'tool', tool_call_id: item.call_id, content: output })
      continue
    }

    const roleResult = normalizeChatRole(item.role, index, 'input')
    if (!roleResult.ok) return roleResult
    const role = roleResult.role

    let content: unknown = item.content
    if (Array.isArray(content)) {
      content = content.map((part) => {
        if (!isRecord(part)) return part
        // Assistant history echoes output_text parts; user turns use input_text.
        if (part.type === 'input_text' || part.type === 'output_text') return { type: 'text', text: part.text }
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
  for (const unsupported of ['background', 'conversation', 'prompt', 'reasoning', 'truncation']) {
    if (value[unsupported] !== undefined) {
      return { ok: false, error: `${unsupported} is not supported by this Responses endpoint.` }
    }
  }

  const parsedTools = parseResponsesTools(value.tools)
  if (!parsedTools.ok) return parsedTools
  const tools = parsedTools.tools

  // Responses tool_choice names a tool flat: {type: "function", name: "…"}.
  let canonicalToolChoice = value.tool_choice
  if (
    isRecord(canonicalToolChoice) &&
    canonicalToolChoice.type === 'function' &&
    typeof canonicalToolChoice.name === 'string' &&
    canonicalToolChoice.function === undefined
  ) {
    canonicalToolChoice = { type: 'function', function: { name: canonicalToolChoice.name } }
  }
  const parsedToolChoice = parseToolChoice(canonicalToolChoice, tools)
  if (!parsedToolChoice.ok) return parsedToolChoice
  const parsedParallelToolCalls = parseParallelToolCalls(value.parallel_tool_calls)
  if (!parsedParallelToolCalls.ok) return parsedParallelToolCalls

  const model = typeof value.model === 'string' ? value.model.trim() : ''
  if (!model) return { ok: false, error: 'model is required.' }

  const parsedInput = toInputMessages(value.input)
  if (!parsedInput.ok) return parsedInput
  const instructions = typeof value.instructions === 'string' ? value.instructions : null
  if (instructions !== null && instructions.length > MAX_MESSAGE_TEXT_CHARS) {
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
      ...(tools.length > 0 ? { tools } : {}),
      ...(parsedToolChoice.toolChoice !== undefined ? { tool_choice: parsedToolChoice.toolChoice } : {}),
      ...(parsedParallelToolCalls.parallelToolCalls !== undefined
        ? { parallel_tool_calls: parsedParallelToolCalls.parallelToolCalls }
        : {}),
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
    tools?: ToolDefinition[]
    toolChoice?: ToolChoice
    parallelToolCalls?: boolean
  },
): Record<string, unknown> | null {
  const choice = (completion.choices as Array<{
    message?: { content?: unknown; tool_calls?: unknown }
    finish_reason?: unknown
  }> | undefined)?.[0]
  const rawText = choice?.message?.content
  const toolCalls = normalizeUpstreamToolCalls(choice?.message?.tool_calls, 'call')
  if (typeof rawText !== 'string' && toolCalls.length === 0) return null
  const text = typeof rawText === 'string' ? rawText : ''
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

  const output: Record<string, unknown>[] = []
  if (text.length > 0 || toolCalls.length === 0) {
    output.push({
      id: outputId,
      type: 'message',
      status: incomplete ? 'incomplete' : 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text, annotations: [] }],
    })
  }
  toolCalls.forEach((call, index) => {
    output.push({
      id: `fc_${responseId.slice('resp_'.length)}_${index}`,
      type: 'function_call',
      status: incomplete ? 'incomplete' : 'completed',
      call_id: call.id,
      name: call.function.name,
      arguments: call.function.arguments,
    })
  })

  return {
    id: responseId,
    object: 'response',
    created_at: createdAt,
    status: incomplete ? 'incomplete' : 'completed',
    error: null,
    incomplete_details: incomplete ? { reason: 'max_output_tokens' } : null,
    model: completion.model,
    output,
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
    tool_choice: params.toolChoice ?? (params.tools && params.tools.length > 0 ? 'auto' : 'none'),
    tools: params.tools ?? [],
    // OpenAI defaults parallel tool calls to true when tools are present.
    parallel_tool_calls:
      params.parallelToolCalls ?? (params.tools !== undefined && params.tools.length > 0),
    text: {
      format: params.textFormat ?? { type: 'text' },
    },
    store: false,
    ...(params.instructions !== null ? { instructions: params.instructions } : {}),
  }
}
