// Caller-defined tool calling: one canonical representation shared by every
// wire format (OpenAI Chat Completions, OpenAI Responses, Anthropic Messages,
// and the first-party /api/chat endpoint).
//
// The gateway never executes tools. It validates the tool envelope and size
// limits, routes only to provider configs tagged `tools`, forwards the
// definitions verbatim, and relays tool calls/results between turns.

// Matches OpenAI's per-request tool limit (Chat Completions / Responses).
// MCP/agent clients routinely send dozens of tools; a lower gateway cap
// rejects valid requests with a 400 before any upstream is consulted.
// Anthropic/Responses tool lists are converted to this canonical form first.

import { findUnsupportedSchemaKeywords, validateJsonSchema } from './decision.ts'
export const MAX_TOOLS = 128
export const MAX_TOOL_NAME_CHARS = 64
export const MAX_TOOL_DESCRIPTION_CHARS = 4_000
export const MAX_TOOL_SCHEMA_CHARS = 32_000
export const MAX_TOOLS_PAYLOAD_CHARS = 64_000
export const MAX_TOOL_ARGUMENT_CHARS = 64_000
export const MAX_TOOL_RESULT_CHARS = 64_000
export const MAX_TOOL_CALLS_PER_MESSAGE = 8
export const MAX_TOOL_ID_CHARS = 128

/** OpenAI and Anthropic both restrict function names to this alphabet. */
export const TOOL_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
/** Provider-generated call IDs (`call_…`, `toolu_…`) stay within this alphabet. */
export const TOOL_CALL_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/

export type FunctionToolDefinition = {
  name: string
  description?: string
  parameters: Record<string, unknown>
  strict?: boolean
}

export type ToolDefinition = {
  type: 'function'
  function: FunctionToolDefinition
}

export type NamedToolChoice = { type: 'function'; function: { name: string } }
export type ToolChoice = 'none' | 'auto' | 'required' | NamedToolChoice

export type ToolCall = {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export type ToolMessageShape = {
  role?: unknown
  tool_calls?: unknown
  tool_call_id?: unknown
}

export type ToolsParseResult =
  | { ok: true; tools: ToolDefinition[] }
  | { ok: false; error: string }

export type ToolChoiceParseResult =
  | { ok: true; toolChoice: ToolChoice | undefined }
  | { ok: false; error: string }

export type ParallelToolCallsParseResult =
  | { ok: true; parallelToolCalls: boolean | undefined }
  | { ok: false; error: string }

export type ToolCallsParseResult =
  | { ok: true; toolCalls: ToolCall[] }
  | { ok: false; error: string }

export type NativeToolCallsValidationResult =
  | { ok: true; toolCalls: ToolCall[] }
  | { ok: false; error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Renders a received tool `type` for error messages without echoing unbounded input. */
export function describeReceivedType(value: unknown): string {
  const text = typeof value === 'string' ? value : String(value)
  return JSON.stringify(text.length > 64 ? `${text.slice(0, 63)}…` : text)
}

/**
 * Validates an OpenAI-shaped `tools` array. Absent/null/empty means "no tools".
 * A tool with no `parameters` gets an empty object schema; any other schema
 * shape is forwarded verbatim (the upstream model interprets it).
 */
export function parseTools(raw: unknown): ToolsParseResult {
  if (raw === undefined) return { ok: true, tools: [] }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'tools must be an array of function tool definitions.' }
  }
  if (raw.length > MAX_TOOLS) {
    return { ok: false, error: `tools may contain at most ${MAX_TOOLS} definitions.` }
  }

  const tools: ToolDefinition[] = []
  const names = new Set<string>()
  let totalChars = 0

  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index]
    if (!isRecord(item)) return { ok: false, error: `tools[${index}] must be an object.` }
    if (item.type === undefined && isRecord(item.function)) {
      // Tolerate an omitted type on the unambiguous nested function shape;
      // canonical tools forwarded upstream always carry type: "function".
    } else if (item.type === undefined) {
      return { ok: false, error: `tools[${index}].type is required; only "function" tools are supported.` }
    } else if (item.type !== 'function') {
      return {
        ok: false,
        error: `tools[${index}].type ${describeReceivedType(item.type)} is not supported; only function tools are supported.`,
      }
    }
    const fn = item.function
    if (!isRecord(fn)) return { ok: false, error: `tools[${index}].function must be an object.` }

    const name = fn.name
    if (typeof name !== 'string' || !TOOL_NAME_PATTERN.test(name)) {
      return {
        ok: false,
        error: `tools[${index}].function.name must be 1–${MAX_TOOL_NAME_CHARS} letters, digits, underscores, or hyphens.`,
      }
    }
    if (names.has(name)) {
      return { ok: false, error: `tools[${index}].function.name "${name}" is duplicated.` }
    }
    names.add(name)

    let description: string | undefined
    if (fn.description !== undefined) {
      if (typeof fn.description !== 'string') {
        return { ok: false, error: `tools[${index}].function.description must be a string.` }
      }
      if (fn.description.length > MAX_TOOL_DESCRIPTION_CHARS) {
        return {
          ok: false,
          error: `tools[${index}].function.description exceeds ${MAX_TOOL_DESCRIPTION_CHARS.toLocaleString('en-US')} characters.`,
        }
      }
      description = fn.description
    }

    let parameters: Record<string, unknown>
    if (fn.parameters === undefined) {
      parameters = { type: 'object', properties: {} }
    } else if (isRecord(fn.parameters)) {
      parameters = fn.parameters
    } else {
      return { ok: false, error: `tools[${index}].function.parameters must be a JSON object.` }
    }
    const schemaChars = JSON.stringify(parameters).length
    if (schemaChars > MAX_TOOL_SCHEMA_CHARS) {
      return {
        ok: false,
        error: `tools[${index}].function.parameters exceeds ${MAX_TOOL_SCHEMA_CHARS.toLocaleString('en-US')} characters.`,
      }
    }

    let strict: boolean | undefined
    if (fn.strict !== undefined) {
      if (typeof fn.strict !== 'boolean') {
        return { ok: false, error: `tools[${index}].function.strict must be a boolean.` }
      }
      strict = fn.strict
    }

    const tool: ToolDefinition = {
      type: 'function',
      function: {
        name,
        ...(description !== undefined ? { description } : {}),
        parameters,
        ...(strict !== undefined ? { strict } : {}),
      },
    }
    totalChars += JSON.stringify(tool).length
    if (totalChars > MAX_TOOLS_PAYLOAD_CHARS) {
      return {
        ok: false,
        error: `tools exceeds ${MAX_TOOLS_PAYLOAD_CHARS.toLocaleString('en-US')} characters in total.`,
      }
    }
    tools.push(tool)
  }

  return { ok: true, tools }
}

/** Validates `tool_choice` against the parsed tool list. */
export function parseToolChoice(raw: unknown, tools: readonly ToolDefinition[]): ToolChoiceParseResult {
  if (raw === undefined) return { ok: true, toolChoice: undefined }
  if (raw === 'none' || raw === 'auto' || raw === 'required') {
    if (tools.length === 0 && raw !== 'none') {
      return { ok: false, error: 'tool_choice requires at least one tool definition.' }
    }
    return { ok: true, toolChoice: raw }
  }
  if (
    !isRecord(raw) ||
    raw.type !== 'function' ||
    !isRecord(raw.function) ||
    typeof raw.function.name !== 'string'
  ) {
    return {
      ok: false,
      error: 'tool_choice must be "none", "auto", "required", or {"type":"function","function":{"name":"…"}}.',
    }
  }
  const name = raw.function.name
  if (!TOOL_NAME_PATTERN.test(name)) {
    return { ok: false, error: 'tool_choice.function.name is invalid.' }
  }
  if (!tools.some((tool) => tool.function.name === name)) {
    return { ok: false, error: `tool_choice names "${name}", which is not in tools.` }
  }
  return { ok: true, toolChoice: { type: 'function', function: { name } } }
}

export function parseParallelToolCalls(raw: unknown): ParallelToolCallsParseResult {
  if (raw === undefined) return { ok: true, parallelToolCalls: undefined }
  if (typeof raw !== 'boolean') {
    return { ok: false, error: 'parallel_tool_calls must be a boolean.' }
  }
  return { ok: true, parallelToolCalls: raw }
}

/** Validates a message's `tool_calls` array (assistant turns). */
export function parseToolCalls(raw: unknown, label: string): ToolCallsParseResult {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: `${label} must be a non-empty array of tool calls.` }
  }
  if (raw.length > MAX_TOOL_CALLS_PER_MESSAGE) {
    return {
      ok: false,
      error: `${label} may contain at most ${MAX_TOOL_CALLS_PER_MESSAGE} tool calls.`,
    }
  }

  const toolCalls: ToolCall[] = []
  const ids = new Set<string>()
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index]
    if (!isRecord(item)) return { ok: false, error: `${label}[${index}] must be an object.` }
    const id = item.id
    if (typeof id !== 'string' || !TOOL_CALL_ID_PATTERN.test(id)) {
      return {
        ok: false,
        error: `${label}[${index}].id must be 1–${MAX_TOOL_ID_CHARS} letters, digits, dots, colons, underscores, or hyphens.`,
      }
    }
    if (ids.has(id)) return { ok: false, error: `${label}[${index}].id "${id}" is duplicated.` }
    ids.add(id)
    if (item.type !== 'function') {
      return {
        ok: false,
        error: `${label}[${index}].type ${describeReceivedType(item.type)} is not supported; only function tool calls are supported.`,
      }
    }
    const fn = item.function
    if (!isRecord(fn)) return { ok: false, error: `${label}[${index}].function must be an object.` }
    if (typeof fn.name !== 'string' || !TOOL_NAME_PATTERN.test(fn.name)) {
      return { ok: false, error: `${label}[${index}].function.name is invalid.` }
    }
    if (typeof fn.arguments !== 'string') {
      return { ok: false, error: `${label}[${index}].function.arguments must be a JSON string.` }
    }
    if (fn.arguments.length > MAX_TOOL_ARGUMENT_CHARS) {
      return {
        ok: false,
        error: `${label}[${index}].function.arguments exceeds ${MAX_TOOL_ARGUMENT_CHARS.toLocaleString('en-US')} characters.`,
      }
    }
    toolCalls.push({
      id,
      type: 'function',
      function: { name: fn.name, arguments: fn.arguments },
    })
  }
  return { ok: true, toolCalls }
}

export function hasToolDefinitions(tools: readonly ToolDefinition[] | undefined): boolean {
  return Array.isArray(tools) && tools.length > 0
}

/** True when the conversation history itself carries tool calls or results. */
export function messagesUseTools(messages: readonly ToolMessageShape[]): boolean {
  return messages.some((message) => {
    if (!isRecord(message)) return false
    if (message.role === 'tool') return true
    return Array.isArray(message.tool_calls) && message.tool_calls.length > 0
  })
}

/**
 * Adds the `tools` capability requirement when tool definitions or tool history
 * are present, so routing can never send a tool request to a text-only config.
 * Pushes into and returns the supplied array (matches the existing vision logic).
 */
export function addToolCapability(
  requiredCapabilities: string[],
  tools: readonly ToolDefinition[],
  messages: readonly ToolMessageShape[] = [],
): string[] {
  if ((hasToolDefinitions(tools) || messagesUseTools(messages)) && !requiredCapabilities.includes('tools')) {
    requiredCapabilities.push('tools')
  }
  return requiredCapabilities
}

/**
 * Merges OpenAI streamed `delta.tool_calls` fragments into canonical calls,
 * indexed by the provider's `index`. Names and arguments may be split across
 * chunks, so both are appended.
 */
export function mergeToolCallDelta(target: ToolCall[], rawDeltas: unknown): void {
  if (!Array.isArray(rawDeltas)) return
  for (const raw of rawDeltas) {
    if (!isRecord(raw)) continue
    const rawIndex = raw.index
    // Some OpenAI-compatible upstreams omit `index` on single-call deltas;
    // treat those as continuing the latest call rather than starting a new one.
    const index = typeof rawIndex === 'number' && Number.isInteger(rawIndex) && rawIndex >= 0 && rawIndex <= 64
      ? rawIndex
      : Math.max(0, target.length - 1)
    if (index > 64) continue
    const existing = target[index] ?? {
      id: '',
      type: 'function' as const,
      function: { name: '', arguments: '' },
    }
    if (typeof raw.id === 'string' && raw.id) existing.id = raw.id
    if (isRecord(raw.function)) {
      if (typeof raw.function.name === 'string') existing.function.name += raw.function.name
      if (typeof raw.function.arguments === 'string') existing.function.arguments += raw.function.arguments
    }
    target[index] = existing
  }
}

/**
 * Drops incomplete streamed tool calls, synthesizes missing IDs, and turns an
 * empty arguments string into `{}` so clients can always JSON.parse it.
 */
export function finalizeToolCalls(calls: readonly (ToolCall | undefined)[], fallbackIdPrefix = 'call'): ToolCall[] {
  const result: ToolCall[] = []
  for (const call of calls) {
    if (!call || !call.function.name) continue
    result.push({
      id: call.id || `${fallbackIdPrefix}_${result.length}`,
      type: 'function',
      function: {
        name: call.function.name,
        arguments: call.function.arguments.length > 0 ? call.function.arguments : '{}',
      },
    })
  }
  return result
}

/**
 * OpenAI clients expect finish_reason "tool_calls" whenever the model asked
 * for tools. Some OpenAI-compatible upstreams emit "stop" (or nothing) instead;
 * keep truncation/filter reasons intact so callers still know why it ended.
 */
export function finishReasonForToolCalls(
  finishReason: string | null | undefined,
  hasToolCalls: boolean,
): string {
  if (hasToolCalls && (finishReason == null || finishReason === 'stop')) return 'tool_calls'
  return finishReason ?? (hasToolCalls ? 'tool_calls' : 'stop')
}

/** Tolerant normalizer for complete upstream `message.tool_calls` arrays. */
export function normalizeUpstreamToolCalls(raw: unknown, fallbackIdPrefix = 'call'): ToolCall[] {
  if (!Array.isArray(raw)) return []
  const result: ToolCall[] = []
  const usedIds = new Set<string>()
  for (const item of raw) {
    if (!isRecord(item)) continue
    const fn = isRecord(item.function) ? item.function : null
    const name = fn && typeof fn.name === 'string' ? fn.name : ''
    if (!name) continue
    let id = typeof item.id === 'string' && item.id ? item.id : ''
    if (!id) {
      let suffix = result.length
      do {
        id = `${fallbackIdPrefix}_${suffix}`
        suffix += 1
      } while (usedIds.has(id))
    }
    usedIds.add(id)
    const args = fn && typeof fn.arguments === 'string' ? fn.arguments : '{}'
    result.push({
      id,
      type: 'function',
      function: { name, arguments: args.length > 0 ? args : '{}' },
    })
  }
  return result
}

/**
 * Strictly validates a complete native tool-call array against the tools and
 * choices offered on this request. This is deliberately protocol-only: it
 * never executes a tool and makes no assumptions about the client, harness,
 * operating system, or tool semantics.
 */
export function validateNativeToolCalls(
  raw: unknown,
  tools: readonly ToolDefinition[],
  choice?: ToolChoice,
  parallel?: boolean,
  fallbackIdPrefix = 'call',
): NativeToolCallsValidationResult {
  if (raw == null || (Array.isArray(raw) && raw.length === 0)) return { ok: true, toolCalls: [] }
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: 'upstream tool_calls must be a non-empty array.' }
  }
  if (raw.length > MAX_TOOL_CALLS_PER_MESSAGE) {
    return { ok: false, error: `upstream tool_calls may contain at most ${MAX_TOOL_CALLS_PER_MESSAGE} calls.` }
  }
  if (tools.length === 0 || choice === 'none') {
    return { ok: false, error: 'upstream returned tool calls when tools are not available.' }
  }
  if (parallel === false && raw.length > 1) {
    return { ok: false, error: 'upstream returned multiple tool calls while parallel_tool_calls is false.' }
  }

  const prepared: ToolCall[] = []
  const usedIds = new Set<string>()
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index]
    if (!isRecord(item)) return { ok: false, error: `upstream tool_calls[${index}] must be an object.` }
    const fn = item.function
    if (!isRecord(fn) || typeof fn.name !== 'string' || typeof fn.arguments !== 'string') {
      return { ok: false, error: `upstream tool_calls[${index}] has an invalid function envelope.` }
    }
    if (item.type !== undefined && item.type !== 'function') {
      return { ok: false, error: `upstream tool_calls[${index}].type must be "function".` }
    }
    let id = typeof item.id === 'string' && item.id ? item.id : `${fallbackIdPrefix}_${crypto.randomUUID()}`
    if (!TOOL_CALL_ID_PATTERN.test(id) || usedIds.has(id)) {
      return { ok: false, error: `upstream tool_calls[${index}].id is invalid or duplicated.` }
    }
    usedIds.add(id)
    prepared.push({ id, type: 'function', function: { name: fn.name, arguments: fn.arguments } })
  }

  const parsed = parseToolCalls(prepared, 'upstream tool_calls')
  if (!parsed.ok) return parsed
  for (const call of parsed.toolCalls) {
    const tool = tools.find((item) => item.function.name === call.function.name)
    if (!tool) return { ok: false, error: `upstream called an unavailable tool: ${call.function.name}.` }
    if (choice !== undefined && choice !== 'auto' && choice !== 'required' && choice.function.name !== call.function.name) {
      return { ok: false, error: `upstream called ${call.function.name} despite the requested tool choice.` }
    }
    let args: unknown
    try { args = JSON.parse(call.function.arguments) } catch {
      return { ok: false, error: `upstream arguments for ${call.function.name} are not valid JSON.` }
    }
    if (!isRecord(args)) return { ok: false, error: `upstream arguments for ${call.function.name} must be a JSON object.` }
    if (findUnsupportedSchemaKeywords(tool.function.parameters).length) {
      return { ok: false, error: `tool schema for ${call.function.name} uses unsupported keywords.` }
    }
    const schemaError = validateJsonSchema(args, tool.function.parameters)
    if (schemaError) return { ok: false, error: `upstream arguments for ${call.function.name} are invalid: ${schemaError}` }
  }
  return parsed
}
