import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_TOOL_ARGUMENT_CHARS,
  MAX_TOOL_CALLS_PER_MESSAGE,
  MAX_TOOL_DESCRIPTION_CHARS,
  MAX_TOOL_SCHEMA_CHARS,
  MAX_TOOLS,
  MAX_TOOLS_PAYLOAD_CHARS,
  addToolCapability,
  finalizeToolCalls,
  finishReasonForToolCalls,
  hasToolDefinitions,
  mergeToolCallDelta,
  messagesUseTools,
  normalizeUpstreamToolCalls,
  parseParallelToolCalls,
  parseToolCalls,
  parseToolChoice,
  parseTools,
  validateNativeToolCalls,
  type ToolCall,
  type ToolDefinition,
} from '../functions/lib/tools'

function validTool(name = 'get_current_time', extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'function',
    function: {
      name,
      description: 'Get the current time.',
      parameters: { type: 'object', properties: { timezone: { type: 'string' } } },
      ...extra,
    },
  }
}

test('parseTools: valid function tools pass through with bounded fields', () => {
  const result = parseTools([validTool(), validTool('get_current_page', { parameters: { type: 'object', properties: {} } })])
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.tools.length, 2)
  assert.equal(result.tools[0].type, 'function')
  assert.equal(result.tools[0].function.name, 'get_current_time')
  assert.deepEqual(result.tools[0].function.parameters, {
    type: 'object',
    properties: { timezone: { type: 'string' } },
  })
})

test('parseTools: undefined and empty arrays mean no tools', () => {
  assert.deepEqual(parseTools(undefined), { ok: true, tools: [] })
  assert.deepEqual(parseTools([]), { ok: true, tools: [] })
})

test('parseTools: omitted parameters and description normalize to an empty object schema', () => {
  const result = parseTools([
    { type: 'function', function: { name: 'no_args', description: undefined, parameters: undefined, strict: true } },
  ])
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.deepEqual(result.tools[0], {
    type: 'function',
    function: { name: 'no_args', parameters: { type: 'object', properties: {} }, strict: true },
  })
})

test('parseTools: null, non-arrays, and too many tools are rejected', () => {
  assert.equal(parseTools(null).ok, false)
  assert.equal(parseTools('lookup').ok, false)
  assert.equal(parseTools({}).ok, false)
  const tooMany = Array.from({ length: MAX_TOOLS + 1 }, (_, index) => validTool(`tool_${index}`))
  const result = parseTools(tooMany)
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.error, new RegExp(`at most ${MAX_TOOLS}`))
})

// Regression: clients routinely send far more than 16 tools (MCP/agent tool
// lists), and OpenAI's Chat Completions limit is 128 per request. The gateway
// must not reject those with "400 tools may contain at most 16 definitions."
test('parseTools: up to 128 tool definitions are accepted', () => {
  for (const count of [17, 32, 128]) {
    const tools = Array.from({ length: count }, (_, index) => validTool(`tool_${index}`))
    const result = parseTools(tools)
    assert.equal(result.ok, true, `${count} tools should be accepted`)
    if (result.ok) assert.equal(result.tools.length, count)
  }
  const rejected = parseTools(Array.from({ length: 129 }, (_, index) => validTool(`tool_${index}`)))
  assert.equal(rejected.ok, false)
  if (!rejected.ok) assert.match(rejected.error, /at most 128 definitions/)
})

// Regression: clients that omit `type` on an otherwise unambiguous nested
// function tool were rejected, and built-in server tools (web_search,
// code_interpreter, custom, ...) produced a generic error that did not say
// which type arrived at tools[4].
test('parseTools: missing type on a nested function tool is tolerated; explicit non-function types name the received type', () => {
  const missing = parseTools([{
    function: { name: 'lookup', description: 'Look up.', parameters: { type: 'object', properties: {} } },
  }])
  assert.equal(missing.ok, true, 'nested function shape without type should be accepted')
  if (missing.ok) assert.equal(missing.tools[0].type, 'function')

  const shapeless = parseTools([{ name: 'lookup' }])
  assert.equal(shapeless.ok, false)
  if (!shapeless.ok) assert.match(shapeless.error, /tools\[0\]\.type is required/)

  const mixed = [
    ...Array.from({ length: 4 }, (_, index) => validTool(`tool_${index}`)),
    { type: 'web_search_preview' },
  ]
  const result = parseTools(mixed)
  assert.equal(result.ok, false)
  if (!result.ok) {
    assert.match(result.error, /tools\[4\]\.type "web_search_preview" is not supported; only function tools/)
  }
})

test('parseTools: letters, digits, underscores, and hyphens are valid in names', () => {
  for (const name of ['get_current_time', 'get-time-2', 'lookup2']) {
    assert.equal(parseTools([validTool(name)]).ok, true, `${name} should be valid`)
  }
})

test('parseTools: duplicate names are rejected', () => {
  const result = parseTools([validTool('lookup'), validTool('lookup')])
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.error, /tools\[1\]\.function\.name "lookup" is duplicated/)
})

test('parseTools: invalid names, types, and parameters are rejected with the tool index', () => {
  const badNames = ['', 'has space', 'has/slash', 'x'.repeat(65), 'naïve']
  for (const name of badNames) {
    const result = parseTools([validTool(name)])
    assert.equal(result.ok, false, `expected name ${JSON.stringify(name)} to be rejected`)
    if (!result.ok) assert.match(result.error, /tools\[0\]\.function\.name/)
  }
  const badType = parseTools([{ type: 'code_interpreter', function: { name: 'x' } }])
  assert.equal(badType.ok, false)
  if (!badType.ok) assert.match(badType.error, /tools\[0\]\.type/)
  const badParameters = parseTools([
    { type: 'function', function: { name: 'lookup', parameters: '{"type":"object"}' } },
  ])
  assert.equal(badParameters.ok, false)
  if (!badParameters.ok) assert.match(badParameters.error, /tools\[0\]\.function\.parameters/)
  const arrayParameters = parseTools([{ type: 'function', function: { name: 'lookup', parameters: [] } }])
  assert.equal(arrayParameters.ok, false)
  const badStrict = parseTools([validTool('lookup', { strict: 'yes' })])
  assert.equal(badStrict.ok, false)
  if (!badStrict.ok) assert.match(badStrict.error, /strict/)
})

test('parseTools: oversized descriptions, schemas, and total payload are rejected', () => {
  const longDescription = parseTools([validTool('lookup', { description: 'x'.repeat(MAX_TOOL_DESCRIPTION_CHARS + 1) })])
  assert.equal(longDescription.ok, false)
  if (!longDescription.ok) assert.match(longDescription.error, /description exceeds/)

  const bigSchema = parseTools([
    validTool('lookup', {
      parameters: { type: 'object', description: 'x'.repeat(MAX_TOOL_SCHEMA_CHARS) },
    }),
  ])
  assert.equal(bigSchema.ok, false)
  if (!bigSchema.ok) assert.match(bigSchema.error, /parameters exceeds/)

  const perTool = MAX_TOOLS_PAYLOAD_CHARS / MAX_TOOLS
  const many = Array.from({ length: MAX_TOOLS }, (_, index) =>
    validTool(`tool_${index}`, {
      description: 'd'.repeat(Math.floor(perTool)),
    }),
  )
  const total = parseTools(many)
  assert.equal(total.ok, false)
  if (!total.ok) assert.match(total.error, /exceeds/)
})

test('parseToolChoice: keyword choices and named choices are validated against tools', () => {
  const tools = parseTools([validTool('lookup')])
  assert.equal(tools.ok, true)
  if (!tools.ok) return
  assert.deepEqual(parseToolChoice(undefined, tools.tools), { ok: true, toolChoice: undefined })
  for (const choice of ['none', 'auto', 'required'] as const) {
    assert.deepEqual(parseToolChoice(choice, tools.tools), { ok: true, toolChoice: choice })
  }
  assert.deepEqual(parseToolChoice({ type: 'function', function: { name: 'lookup' } }, tools.tools), {
    ok: true,
    toolChoice: { type: 'function', function: { name: 'lookup' } },
  })
})

test('parseToolChoice: unknown names, missing tools, and malformed choices are rejected', () => {
  const tools = parseTools([validTool('lookup')])
  assert.equal(tools.ok, true)
  if (!tools.ok) return
  const unknown = parseToolChoice({ type: 'function', function: { name: 'missing' } }, tools.tools)
  assert.equal(unknown.ok, false)
  if (!unknown.ok) assert.match(unknown.error, /not in tools/)
  assert.equal(parseToolChoice('auto', []).ok, false)
  assert.equal(parseToolChoice('required', []).ok, false)
  assert.equal(parseToolChoice({ type: 'function' }, tools.tools).ok, false)
  assert.equal(parseToolChoice(null, tools.tools).ok, false)
  assert.equal(parseToolChoice(42, tools.tools).ok, false)
  // tool_choice: "none" is allowed without tools.
  assert.deepEqual(parseToolChoice('none', []), { ok: true, toolChoice: 'none' })
})

test('parseParallelToolCalls: booleans only', () => {
  assert.deepEqual(parseParallelToolCalls(undefined), { ok: true, parallelToolCalls: undefined })
  assert.deepEqual(parseParallelToolCalls(true), { ok: true, parallelToolCalls: true })
  assert.deepEqual(parseParallelToolCalls(false), { ok: true, parallelToolCalls: false })
  assert.equal(parseParallelToolCalls('yes').ok, false)
  assert.equal(parseParallelToolCalls(null).ok, false)
})

test('parseToolCalls: valid calls are normalized and bounded', () => {
  const result = parseToolCalls([
    { id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"q":"x"}' } },
    { id: 'call_2', type: 'function', function: { name: 'get_time', arguments: '{}' } },
  ], 'messages[0].tool_calls')
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.toolCalls.length, 2)
  assert.deepEqual(result.toolCalls[0], {
    id: 'call_1',
    type: 'function',
    function: { name: 'lookup', arguments: '{"q":"x"}' },
  })
})

test('parseToolCalls: invalid ids, duplicates, names, types, and arguments are rejected', () => {
  const base = { id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{}' } }
  assert.equal(parseToolCalls([], 'calls').ok, false)
  assert.equal(parseToolCalls(null, 'calls').ok, false)
  assert.equal(parseToolCalls([{ ...base, id: '' }], 'calls').ok, false)
  assert.equal(parseToolCalls([{ ...base, id: 'bad id' }], 'calls').ok, false)
  assert.equal(parseToolCalls([base, { ...base }], 'calls').ok, false)
  assert.equal(parseToolCalls([{ ...base, type: 'other' }], 'calls').ok, false)
  assert.equal(parseToolCalls([{ ...base, function: { name: 'bad name', arguments: '{}' } }], 'calls').ok, false)
  assert.equal(parseToolCalls([{ ...base, function: { name: 'lookup', arguments: {} } }], 'calls').ok, false)
  const huge = parseToolCalls(
    [{ ...base, function: { name: 'lookup', arguments: 'x'.repeat(MAX_TOOL_ARGUMENT_CHARS + 1) } }],
    'calls',
  )
  assert.equal(huge.ok, false)
  if (!huge.ok) assert.match(huge.error, /arguments exceeds/)
  const tooMany = Array.from({ length: MAX_TOOL_CALLS_PER_MESSAGE + 1 }, (_, index) => ({
    ...base,
    id: `call_${index}`,
  }))
  assert.equal(parseToolCalls(tooMany, 'calls').ok, false)
})

test('validateNativeToolCalls: enforces offered tools, JSON arguments, schema, and parallel choice', () => {
  const tools = parseTools([validTool('lookup')])
  assert.equal(tools.ok, true)
  if (!tools.ok) return
  const valid = validateNativeToolCalls([
    { id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"timezone":"UTC"}' } },
  ], tools.tools, 'required', false)
  assert.equal(valid.ok, true)

  const unknown = validateNativeToolCalls([
    { id: 'call_1', type: 'function', function: { name: 'missing', arguments: '{}' } },
  ], tools.tools)
  assert.equal(unknown.ok, false)

  const badJson = validateNativeToolCalls([
    { id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{' } },
  ], tools.tools)
  assert.equal(badJson.ok, false)

  const badSchema = validateNativeToolCalls([
    { id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"timezone":12}' } },
  ], tools.tools)
  assert.equal(badSchema.ok, false)

  const serialViolation = validateNativeToolCalls([
    { id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{}' } },
    { id: 'call_2', type: 'function', function: { name: 'lookup', arguments: '{}' } },
  ], tools.tools, 'auto', false)
  assert.equal(serialViolation.ok, false)
})

test('capability helpers: tools or tool history add the tools requirement once', () => {
  const tools = parseTools([validTool()])
  assert.equal(tools.ok, true)
  if (!tools.ok) return
  assert.equal(hasToolDefinitions(tools.tools), true)
  assert.equal(hasToolDefinitions([]), false)
  assert.equal(messagesUseTools([{ role: 'user' }]), false)
  assert.equal(messagesUseTools([{ role: 'tool' }]), true)
  assert.equal(messagesUseTools([{ role: 'assistant', tool_calls: [{ id: 'call_1' }] }]), true)

  const fromTools = addToolCapability([], tools.tools)
  assert.deepEqual(fromTools, ['tools'])
  const fromHistory = addToolCapability(['vision'], [], [{ role: 'tool' }])
  assert.deepEqual(fromHistory, ['vision', 'tools'])
  const noTools = addToolCapability(['vision'], [], [{ role: 'user' }])
  assert.deepEqual(noTools, ['vision'])
})

test('mergeToolCallDelta + finalizeToolCalls: fragmented streamed calls merge by index', () => {
  const accumulated: ToolCall[] = []
  mergeToolCallDelta(accumulated, [
    { index: 0, id: 'call_a', type: 'function', function: { name: 'get_', arguments: '' } },
  ])
  mergeToolCallDelta(accumulated, [
    { index: 0, function: { name: 'time', arguments: '{"time' } },
  ])
  mergeToolCallDelta(accumulated, [
    { index: 0, function: { arguments: 'zone":"UTC"}' } },
  ])
  mergeToolCallDelta(accumulated, [
    { index: 1, id: 'call_b', type: 'function', function: { name: 'get_current_page' } },
  ])

  const finalized = finalizeToolCalls(accumulated)
  const expectedFirst: ToolCall = {
    id: 'call_a',
    type: 'function',
    function: { name: 'get_time', arguments: '{"timezone":"UTC"}' },
  }
  assert.deepEqual(finalized[0], expectedFirst)
  // Second call had no arguments fragment at all: finalized to "{}".
  assert.deepEqual(finalized[1], {
    id: 'call_b',
    type: 'function',
    function: { name: 'get_current_page', arguments: '{}' },
  })
})

test('finalizeToolCalls: drops nameless calls and synthesizes missing ids', () => {
  const finalized = finalizeToolCalls([
    undefined,
    { id: '', type: 'function', function: { name: 'lookup', arguments: '' } },
    { id: 'call_2', type: 'function', function: { name: '', arguments: '{}' } },
  ], 'toolu_msg')
  assert.deepEqual(finalized, [
    { id: 'toolu_msg_0', type: 'function', function: { name: 'lookup', arguments: '{}' } },
  ])
})

test('normalizeUpstreamToolCalls: complete message.tool_calls arrays are normalized safely', () => {
  const calls = normalizeUpstreamToolCalls([
    { id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"a":1}' } },
    { type: 'function', function: { name: 'no_args' } },
    { id: 'call_bad' },
    'not-an-object',
  ], 'call')
  assert.deepEqual(calls, [
    { id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"a":1}' } },
    { id: 'call_2', type: 'function', function: { name: 'no_args', arguments: '{}' } },
  ])
  assert.deepEqual(normalizeUpstreamToolCalls(undefined), [])
})

test('tool definitions type is usable by callers', () => {
  const definition: ToolDefinition = {
    type: 'function',
    function: { name: 'lookup', parameters: { type: 'object' } },
  }
  assert.equal(definition.function.name, 'lookup')
})

test('finishReasonForToolCalls normalizes stop/missing reasons but keeps truncation and filters', () => {
  assert.equal(finishReasonForToolCalls('stop', true), 'tool_calls')
  assert.equal(finishReasonForToolCalls(undefined, true), 'tool_calls')
  assert.equal(finishReasonForToolCalls(null, true), 'tool_calls')
  assert.equal(finishReasonForToolCalls('tool_calls', true), 'tool_calls')
  assert.equal(finishReasonForToolCalls('length', true), 'length')
  assert.equal(finishReasonForToolCalls('content_filter', true), 'content_filter')
  assert.equal(finishReasonForToolCalls('stop', false), 'stop')
  assert.equal(finishReasonForToolCalls(undefined, false), 'stop')
  assert.equal(finishReasonForToolCalls('length', false), 'length')
})

test('the gateway tool module never executes tools or makes network calls', () => {
  const source = require('fs').readFileSync('./functions/lib/tools.ts', 'utf8')
  assert.equal(/\beval\s*\(/.test(source), false)
  assert.equal(/new\s+Function\s*\(/.test(source), false)
  assert.equal(/\bfetch\s*\(/.test(source), false)
})
