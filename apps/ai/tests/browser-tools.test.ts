import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_CLIENT_TOOL_OUTPUT_CHARS,
  executeClientTool,
  getClientToolDefinitions,
  parseToolArguments,
  runClientToolCalls,
} from '../src/lib/tools'

test('client tool definitions are OpenAI function tools with JSON Schema parameters', () => {
  const definitions = getClientToolDefinitions()
  assert.deepEqual(definitions.map((tool) => tool.function.name).sort(), ['get_current_page', 'get_current_time'])
  for (const tool of definitions) {
    assert.equal(tool.type, 'function')
    assert.equal(typeof tool.function.description, 'string')
    assert.equal(tool.function.parameters.type, 'object')
    assert.equal('$schema' in tool.function.parameters, false, 'the $schema annotation is stripped')
  }
  const timeTool = definitions.find((tool) => tool.function.name === 'get_current_time')
  const properties = timeTool?.function.parameters.properties as Record<string, unknown>
  assert.deepEqual(Object.keys(properties), ['timezone'])
})

test('parseToolArguments accepts objects, empty input, and rejects invalid JSON or non-objects', () => {
  assert.deepEqual(parseToolArguments(''), { ok: true, value: {} })
  assert.deepEqual(parseToolArguments('{"timezone":"UTC"}'), { ok: true, value: { timezone: 'UTC' } })
  assert.deepEqual(parseToolArguments('{"a":1}'), { ok: true, value: { a: 1 } })
  const invalidJson = parseToolArguments('{"timezone":')
  assert.equal(invalidJson.ok, false)
  if (invalidJson.ok === false) assert.match(invalidJson.error, /not valid JSON/)
  const array = parseToolArguments('[1,2]')
  assert.equal(array.ok, false)
  if (array.ok === false) assert.match(array.error, /JSON object/)
  const string = parseToolArguments('"UTC"')
  assert.equal(string.ok, false)
})

test('get_current_time executes with a valid IANA timezone', async () => {
  const result = await executeClientTool('get_current_time', '{"timezone":"UTC"}')
  assert.equal(result.ok, true)
  const payload = JSON.parse(result.output) as { iso: string; timezone: string; formatted: string }
  assert.equal(payload.timezone, 'UTC')
  assert.equal(Number.isNaN(Date.parse(payload.iso)), false)
  assert.equal(typeof payload.formatted, 'string')
  assert.ok(payload.formatted.length > 0)
})

test('get_current_time defaults to the environment timezone', async () => {
  const result = await executeClientTool('get_current_time', '{}')
  assert.equal(result.ok, true)
  const payload = JSON.parse(result.output) as { timezone: string }
  assert.equal(typeof payload.timezone, 'string')
  assert.ok(payload.timezone.length > 0)
})

test('get_current_time rejects unknown timezones and invalid argument shapes', async () => {
  const unknown = await executeClientTool('get_current_time', '{"timezone":"Mars/Olympus"}')
  assert.equal(unknown.ok, false)
  assert.match(unknown.output, /Unknown timezone/)

  const wrongType = await executeClientTool('get_current_time', '{"timezone":42}')
  assert.equal(wrongType.ok, false)
  assert.match(wrongType.output, /Invalid arguments/)
  assert.match(wrongType.output, /timezone/)

  const tooLong = await executeClientTool('get_current_time', JSON.stringify({ timezone: 'x'.repeat(65) }))
  assert.equal(tooLong.ok, false)
  assert.match(tooLong.output, /Invalid arguments/)
})

test('get_current_page works in a browserless test environment', async () => {
  const result = await executeClientTool('get_current_page', '{}')
  assert.equal(result.ok, true)
  assert.deepEqual(JSON.parse(result.output), { origin: '', pathname: '', title: '' })
})

test('unknown tools and malformed arguments return structured errors instead of throwing', async () => {
  const unknown = await executeClientTool('does_not_exist', '{}')
  assert.equal(unknown.ok, false)
  assert.match(unknown.output, /Unknown tool/)

  const badJson = await executeClientTool('get_current_time', '{')
  assert.equal(badJson.ok, false)
  assert.match(badJson.output, /not valid JSON/)

  const nonObject = await executeClientTool('get_current_time', '[]')
  assert.equal(nonObject.ok, false)
  assert.match(nonObject.output, /JSON object/)
})

test('client tool output is capped so it cannot bloat the next model turn', () => {
  assert.ok(MAX_CLIENT_TOOL_OUTPUT_CHARS > 0)
  assert.ok(MAX_CLIENT_TOOL_OUTPUT_CHARS <= 64_000)
})

test('the browser tool module never evaluates dynamic code', () => {
  const source = require('fs').readFileSync('./src/lib/tools.ts', 'utf8')
  assert.equal(/\beval\s*\(/.test(source), false)
  assert.equal(/new\s+Function\s*\(/.test(source), false)
  assert.equal(/fetch\s*\(/.test(source), false)
  assert.equal(/localStorage/.test(source), false)
  assert.equal(/document\.cookie/.test(source), false)
})

test('runClientToolCalls executes calls in order and reports each result', async () => {
  const seen: string[] = []
  const results = await runClientToolCalls(
    [
      { id: 'call_1', function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' } },
      { id: 'call_2', function: { name: 'get_current_time', arguments: '{"timezone":"Mars/Olympus"}' } },
      { id: 'call_3', function: { name: 'get_current_page', arguments: '{}' } },
    ],
    {
      onResult: (result) => seen.push(`${result.id}:${result.status}`),
    },
  )
  assert.deepEqual(seen, ['call_1:done', 'call_2:error', 'call_3:done'])
  assert.deepEqual(results.map((result) => result.id), ['call_1', 'call_2', 'call_3'])
  assert.deepEqual(results.map((result) => result.status), ['done', 'error', 'done'])
  assert.equal(results[0].name, 'get_current_time')
  assert.equal(results[0].arguments, '{"timezone":"UTC"}')
  assert.equal(JSON.parse(results[0].output).timezone, 'UTC')
  assert.match(results[1].output, /Unknown timezone/)
  assert.deepEqual(JSON.parse(results[2].output), { origin: '', pathname: '', title: '' })
})

test('runClientToolCalls stops before the next call when shouldStop turns true', async () => {
  let executed = 0
  const results = await runClientToolCalls(
    [
      { id: 'call_1', function: { name: 'get_current_time', arguments: '{}' } },
      { id: 'call_2', function: { name: 'get_current_time', arguments: '{}' } },
      { id: 'call_3', function: { name: 'get_current_time', arguments: '{}' } },
    ],
    {
      shouldStop: () => executed >= 1,
      onResult: () => { executed += 1 },
    },
  )
  assert.deepEqual(results.map((result) => result.id), ['call_1'])
  assert.equal(executed, 1)
})
