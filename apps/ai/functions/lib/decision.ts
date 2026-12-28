// Decision-model helper: one prompt in, one validated decision out.
//
// POST /v1/decisions asks a pool model for a decision and validates it before
// returning:
//   - options: the decision must be exactly one of the caller's strings
//   - schema:  the decision must match the caller's JSON Schema using the
//              supported subset (see SUPPORTED_SCHEMA_KEYWORDS); anything
//              outside it is rejected before a model is called
//   - neither: the decision may be any JSON value the model returns
// The model output is never trusted: invalid output is a 422 with the raw text,
// not a silently reshaped answer.

import type { ChatMessage } from './openai-messages.ts'

export type DecisionRequest = {
  model: string
  input: string
  options?: string[]
  schema?: unknown
  instructions?: string
  max_tokens: number
  temperature: number
}

export type DecisionParseResult =
  | { ok: true; request: DecisionRequest }
  | { ok: false; error: string }

export type DecisionOutcome =
  | { ok: true; decision: unknown; confidence?: number; reasoning?: string }
  | { ok: false; message: string; raw: string }

const MAX_INPUT_CHARS = 100_000
const MAX_OPTIONS = 50
const MAX_OPTION_CHARS = 200
const MAX_SCHEMA_CHARS = 20_000
const MAX_RAW_CHARS = 2_000

/** Keywords validateJsonSchema actually enforces (plus inert annotations). */
const SUPPORTED_SCHEMA_KEYWORDS = new Set([
  'type', 'enum', 'properties', 'required', 'additionalProperties', 'items',
  'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems',
  // Annotation-only keywords: they never change whether a value validates.
  'title', 'description', '$comment', 'default', 'examples', 'deprecated',
  'readOnly', 'writeOnly', '$schema', '$id',
])

const JSON_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])

/**
 * Names every schema keyword this endpoint cannot enforce, so a caller is
 * never told a decision was validated by a schema we silently ignored.
 * Recurses through `properties` and `items`.
 */
export function findUnsupportedSchemaKeywords(schema: unknown, found = new Set<string>(), depth = 0): string[] {
  if (depth > 64) {
    found.add('schema nesting exceeds 64 levels')
    return [...found]
  }
  if (!isRecord(schema)) return [...found]
  for (const [key, value] of Object.entries(schema)) {
    if (!SUPPORTED_SCHEMA_KEYWORDS.has(key)) {
      found.add(key)
      continue
    }
    switch (key) {
      case 'type': {
        const types = Array.isArray(value) ? value : [value]
        for (const type of types) {
          if (typeof type !== 'string' || !JSON_TYPES.has(type)) found.add(`type: ${String(type)}`)
        }
        break
      }
      case 'enum':
        if (!Array.isArray(value)) found.add('enum (not an array)')
        break
      case 'required':
        if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
          found.add('required (not an array of strings)')
        }
        break
      case 'properties':
        if (!isRecord(value)) {
          found.add('properties (not an object)')
          break
        }
        for (const [name, child] of Object.entries(value)) {
          if (!isRecord(child)) {
            found.add(`properties.${name} (non-object schema)`)
            continue
          }
          findUnsupportedSchemaKeywords(child, found, depth + 1)
        }
        break
      case 'items':
        if (!isRecord(value)) found.add('items (non-object schema)')
        else findUnsupportedSchemaKeywords(value, found, depth + 1)
        break
      case 'additionalProperties':
        if (typeof value !== 'boolean') {
          found.add(isRecord(value) ? 'additionalProperties (object form)' : 'additionalProperties (not a boolean)')
        }
        break
      case 'minimum':
      case 'maximum':
        if (typeof value !== 'number' || !Number.isFinite(value)) found.add(`${key} (not a number)`)
        break
      case 'minLength':
      case 'maxLength':
      case 'minItems':
      case 'maxItems':
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
          found.add(`${key} (not a non-negative integer)`)
        }
        break
      default:
        // Annotation-only keywords never change whether a value validates.
        break
    }
  }
  return [...found]
}

/**
 * Whether a schema permits an object at the root. Drives the prompt wording
 * and `response_format`: asking a provider for `json_object` when the caller's
 * schema is an array guarantees a billed 422.
 */
export function schemaAllowsObjectRoot(schema: unknown): boolean {
  if (schema === undefined) return true
  if (!isRecord(schema)) return true
  if (schema.type === undefined) {
    // No `type`: an enum alone decides whether an object root is possible.
    if (Array.isArray(schema.enum)) return schema.enum.some(isRecord)
    return true
  }
  const types = Array.isArray(schema.type) ? schema.type : [schema.type]
  return types.includes('object')
}

type UnknownRecord = { [key: string]: unknown }

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseDecisionRequest(value: unknown): DecisionParseResult {
  if (!isRecord(value)) return { ok: false, error: 'Request body must be a JSON object.' }

  const model = typeof value.model === 'string' ? value.model.trim() : ''
  if (!model) return { ok: false, error: 'model is required.' }

  const input = typeof value.input === 'string' ? value.input : ''
  if (!input.trim()) return { ok: false, error: 'input must be a non-empty string.' }
  if (input.length > MAX_INPUT_CHARS) {
    return { ok: false, error: `input exceeds ${MAX_INPUT_CHARS.toLocaleString('en-US')} characters.` }
  }

  let options: string[] | undefined
  if (value.options !== undefined) {
    if (!Array.isArray(value.options) || value.options.length === 0 || value.options.length > MAX_OPTIONS) {
      return { ok: false, error: `options must be a non-empty array of at most ${MAX_OPTIONS} strings.` }
    }
    options = []
    for (const option of value.options) {
      if (typeof option !== 'string' || !option.trim() || option.length > MAX_OPTION_CHARS) {
        return { ok: false, error: `Every option must be a non-empty string of at most ${MAX_OPTION_CHARS} characters.` }
      }
      if (options.includes(option.trim())) return { ok: false, error: 'options must be unique.' }
      options.push(option.trim())
    }
  }

  if (value.schema !== undefined && (!isRecord(value.schema) || Object.keys(value.schema).length === 0)) {
    return { ok: false, error: 'schema must be a non-empty JSON Schema object.' }
  }
  if (options && value.schema !== undefined) {
    return { ok: false, error: 'Provide either options or schema, not both.' }
  }
  if (value.schema !== undefined && JSON.stringify(value.schema).length > MAX_SCHEMA_CHARS) {
    return { ok: false, error: `schema exceeds ${MAX_SCHEMA_CHARS.toLocaleString('en-US')} characters.` }
  }
  if (value.schema !== undefined) {
    const unsupported = findUnsupportedSchemaKeywords(value.schema)
    if (unsupported.length > 0) {
      return {
        ok: false,
        error: `schema uses unsupported keywords: ${unsupported.join(', ')}. Supported: ${[...SUPPORTED_SCHEMA_KEYWORDS].filter((keyword) => !keyword.startsWith('$') && !['title', 'description', 'default', 'examples', 'deprecated', 'readOnly', 'writeOnly'].includes(keyword)).join(', ')}.`,
      }
    }
  }

  if (value.instructions !== undefined && typeof value.instructions !== 'string') {
    return { ok: false, error: 'instructions must be a string.' }
  }
  if (typeof value.instructions === 'string' && value.instructions.length > 4_000) {
    return { ok: false, error: 'instructions exceeds 4,000 characters.' }
  }

  const maxTokens = value.max_tokens === undefined ? 512 : value.max_tokens
  if (typeof maxTokens !== 'number' || !Number.isInteger(maxTokens) || maxTokens <= 0 || maxTokens > 4_096) {
    return { ok: false, error: 'max_tokens must be an integer between 1 and 4096.' }
  }
  const temperature = value.temperature === undefined ? 0 : value.temperature
  if (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    return { ok: false, error: 'temperature must be a number between 0 and 2.' }
  }

  return {
    ok: true,
    request: {
      model,
      input,
      ...(options ? { options } : {}),
      ...(value.schema !== undefined ? { schema: value.schema } : {}),
      ...(typeof value.instructions === 'string' ? { instructions: value.instructions } : {}),
      max_tokens: maxTokens,
      temperature,
    },
  }
}

/** The chat messages sent to the pool model for a decision request. */
export function buildDecisionMessages(request: DecisionRequest): ChatMessage[] {
  const rules = [
    'You are a decision model. Respond with exactly one JSON value and nothing else: no markdown, no prose.',
    request.options
      ? `The value must be a JSON object with a "decision" key set to exactly one of: ${request.options.map((option) => JSON.stringify(option)).join(', ')}. Optional keys: "confidence" (number from 0 to 1) and "reasoning" (short string).`
      : request.schema
        ? 'The JSON value must conform to the JSON Schema the caller provided.'
        : 'The value must be a JSON object with a "decision" key with your answer. Optional keys: "confidence" (number from 0 to 1) and "reasoning" (short string).',
    ...(request.instructions ? [`Caller instructions: ${request.instructions}`] : []),
    ...(request.schema ? [`JSON Schema:\n${JSON.stringify(request.schema)}`] : []),
  ]
  return [
    { role: 'system', content: rules.join('\n') },
    { role: 'user', content: request.input },
  ]
}

/** Strips a markdown code fence some models wrap around JSON. */
function unfence(text: string): string {
  const trimmed = text.trim()
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
  return match ? match[1] : trimmed
}

function boundedRaw(text: string): string {
  return text.length > MAX_RAW_CHARS ? `${text.slice(0, MAX_RAW_CHARS - 1)}…` : text
}

/**
 * Validates the model's text answer against the request contract.
 * `raw` is bounded and contains only the model output, never the prompt.
 */
export function parseDecisionOutput(content: string, request: DecisionRequest): DecisionOutcome {
  const text = unfence(content)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, message: 'The model did not return valid JSON.', raw: boundedRaw(text) }
  }

  if (request.schema) {
    // Any JSON root is valid: the caller's schema decides the allowed type.
    const error = validateJsonSchema(parsed, request.schema)
    if (error) return { ok: false, message: error, raw: boundedRaw(text) }
    return { ok: true, decision: parsed }
  }

  if (!isRecord(parsed) || !Object.hasOwn(parsed, 'decision') || parsed.decision === null || parsed.decision === undefined) {
    return { ok: false, message: 'The model output has no decision.', raw: boundedRaw(text) }
  }

  let decision = parsed.decision
  if (request.options) {
    if (typeof decision !== 'string') {
      return { ok: false, message: 'The decision must be a string.', raw: boundedRaw(text) }
    }
    const match = request.options.find((option) => option.toLowerCase() === decision.toString().trim().toLowerCase())
    if (!match) {
      return {
        ok: false,
        message: `The decision is not one of the options: ${JSON.stringify(decision)}.`,
        raw: boundedRaw(text),
      }
    }
    decision = match
  }

  const confidence = typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence) && parsed.confidence >= 0 && parsed.confidence <= 1
    ? parsed.confidence
    : undefined
  const reasoning = typeof parsed.reasoning === 'string' && parsed.reasoning.trim()
    ? parsed.reasoning.trim().slice(0, MAX_RAW_CHARS)
    : undefined

  return {
    ok: true,
    decision,
    ...(confidence !== undefined ? { confidence } : {}),
    ...(reasoning !== undefined ? { reasoning } : {}),
  }
}

function typeMatches(value: unknown, type: string): boolean {
  switch (type) {
    case 'object': return isRecord(value)
    case 'array': return Array.isArray(value)
    case 'string': return typeof value === 'string'
    case 'number': return typeof value === 'number' && Number.isFinite(value)
    case 'integer': return typeof value === 'number' && Number.isInteger(value)
    case 'boolean': return typeof value === 'boolean'
    case 'null': return value === null
    default: return true
  }
}

/** Deep JSON equality; key order never changes whether two values match. */
function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, index) => jsonEqual(item, b[index]))
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a)
    if (keys.length !== Object.keys(b).length) return false
    return keys.every((key) => Object.hasOwn(b, key) && jsonEqual(a[key], b[key]))
  }
  return false
}

/**
 * Minimal JSON Schema validator for decision output: type, enum, properties,
 * required, additionalProperties, items, min/max, and string/array lengths.
 * `parseDecisionRequest` rejects schemas outside that subset before a model is
 * called, so this never silently ignores a caller keyword.
 */
export function validateJsonSchema(value: unknown, schema: unknown, path = '$', depth = 0): string | null {
  if (!isRecord(schema)) return `${path} uses a non-object schema.`
  // The schema is caller-supplied; bound the recursion so a pathological
  // nesting cannot exhaust the isolate's stack.
  if (depth > 64) return `${path} is nested too deeply.`

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (!types.some((type) => typeof type === 'string' && typeMatches(value, type))) {
      return `${path} must be of type ${types.join(' | ')}.`
    }
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => jsonEqual(item, value))) {
    return `${path} must be one of the allowed values.`
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) return `${path} must be >= ${schema.minimum}.`
    if (typeof schema.maximum === 'number' && value > schema.maximum) return `${path} must be <= ${schema.maximum}.`
  }
  if (typeof value === 'string') {
    const length = Array.from(value).length
    if (typeof schema.minLength === 'number' && length < schema.minLength) return `${path} is shorter than ${schema.minLength}.`
    if (typeof schema.maxLength === 'number' && length > schema.maxLength) return `${path} is longer than ${schema.maxLength}.`
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) return `${path} needs at least ${schema.minItems} items.`
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) return `${path} allows at most ${schema.maxItems} items.`
    if (schema.items !== undefined) {
      for (let index = 0; index < value.length; index += 1) {
        const error = validateJsonSchema(value[index], schema.items, `${path}[${index}]`, depth + 1)
        if (error) return error
      }
    }
  }
  if (isRecord(value)) {
    // `required` is independent of `properties`: a schema may require a key it
    // does not describe.
    for (const key of Array.isArray(schema.required) ? schema.required : []) {
      if (typeof key === 'string' && !Object.hasOwn(value, key)) return `${path}.${key} is required.`
    }
    const properties = isRecord(schema.properties) ? schema.properties : null
    if (properties) {
      for (const [key, child] of Object.entries(properties)) {
        if (!Object.hasOwn(value, key)) continue
        const error = validateJsonSchema(value[key], child, `${path}.${key}`, depth + 1)
        if (error) return error
      }
    }
    if (schema.additionalProperties === false) {
      const allowed = new Set(properties ? Object.keys(properties) : [])
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) return `${path}.${key} is not allowed.`
      }
    }
  }
  return null
}
