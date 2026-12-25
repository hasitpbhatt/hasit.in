import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseChatResponseFormat,
  parseResponsesRequest,
  toResponseObject,
} from '../apps/ai/functions/lib/responses-compat.ts';
import {
  canRetryResponsesReservationAfterFailure,
  inspectResponsesReservation,
  isResponsesPreSettlementErrorStatus,
} from '../apps/ai/functions/lib/responses-idempotency.ts';

test('Responses idempotency releases reservations for errors known to precede billing', () => {
  for (const status of [400, 401, 402, 403, 404, 413, 429]) {
    assert.equal(isResponsesPreSettlementErrorStatus(status), true, `${status} is retry-safe`);
  }
  for (const status of [409, 500, 502]) {
    assert.equal(isResponsesPreSettlementErrorStatus(status), false, `${status} needs settlement lookup`);
  }
});

test('Responses idempotency releases a 5xx reservation only when settlement lookup is conclusive', () => {
  assert.equal(canRetryResponsesReservationAfterFailure(500, null, true), true);
  assert.equal(canRetryResponsesReservationAfterFailure(500, { status: 'failed' }, true), true);
  assert.equal(canRetryResponsesReservationAfterFailure(500, { status: 'completed' }, true), false);
  assert.equal(canRetryResponsesReservationAfterFailure(500, { status: 'aborted' }, true), false);
  assert.equal(canRetryResponsesReservationAfterFailure(500, null, false), false);
});

test('Responses idempotency insert races distinguish replays, conflicts, and pending work', () => {
  assert.equal(inspectResponsesReservation(null, 'hash-1'), 'missing');
  assert.equal(inspectResponsesReservation({
    request_hash: 'hash-1', status: 'complete', response_json: '{"id":"resp_1"}',
  }, 'hash-1'), 'replay');
  assert.equal(inspectResponsesReservation({
    request_hash: 'hash-1', status: 'pending', response_json: null,
  }, 'hash-1'), 'in_progress');
  assert.equal(inspectResponsesReservation({
    request_hash: 'hash-1', status: 'pending', response_json: null,
  }, 'different-hash'), 'conflict');
});

test('Responses string input becomes a user chat message', () => {
  const result = parseResponsesRequest({ model: 'study-fast', input: 'Explain mitosis' });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.request.messages.length, 1);
  assert.deepEqual(result.request.messages[0], { role: 'user', content: 'Explain mitosis' });
});

test('Responses instructions, developer role, and output token limit map to chat fields', () => {
  const result = parseResponsesRequest({
    model: 'study-fast',
    instructions: 'Use concise language.',
    input: [{ role: 'developer', content: [{ type: 'input_text', text: 'Use bullets.' }] }, { role: 'user', content: 'Explain' }],
    max_output_tokens: 300,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.request.max_tokens, 300);
  assert.deepEqual(result.request.messages.slice(0, 3), [
    { role: 'system', content: 'Use concise language.' },
    { role: 'system', content: [{ type: 'text', text: 'Use bullets.' }] },
    { role: 'user', content: 'Explain' },
  ]);
});

test('Responses accepts a developer message at index 3 and rejects tool roles explicitly', () => {
  const result = parseResponsesRequest({
    model: 'study-fast',
    input: [
      { role: 'system', content: 'rules' },
      { role: 'user', content: 'question' },
      { role: 'assistant', content: 'answer' },
      { role: 'developer', content: 'newer instructions' },
    ],
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.request.messages.map((message) => message.role), ['system', 'user', 'assistant', 'system']);
  assert.equal(result.request.messages[3].content, 'newer instructions');

  const toolRoleWithoutId = parseResponsesRequest({
    model: 'study-fast',
    input: [
      { role: 'user', content: 'hello' },
      { role: 'tool', content: 'tool output' },
    ],
  });
  assert.equal(toolRoleWithoutId.ok, false);
  if (!toolRoleWithoutId.ok) {
    assert.match(toolRoleWithoutId.error, /tool_call_id/);
  }
});

test('Responses tools and function_call items map to canonical chat tools', () => {
  const result = parseResponsesRequest({
    model: 'study-fast',
    input: [
      { role: 'user', content: 'what time is it?' },
      {
        type: 'function_call',
        call_id: 'call_1',
        name: 'get_current_time',
        arguments: '{"timezone":"UTC"}',
      },
      {
        type: 'function_call_output',
        call_id: 'call_1',
        output: '{"iso":"2026-01-01T00:00:00.000Z"}',
      },
    ],
    tools: [
      {
        type: 'function',
        name: 'get_current_time',
        description: 'Get the current time.',
        parameters: { type: 'object', properties: { timezone: { type: 'string' } } },
      },
    ],
    tool_choice: { type: 'function', name: 'get_current_time' },
    parallel_tool_calls: false,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.request.tools, [
    {
      type: 'function',
      function: {
        name: 'get_current_time',
        description: 'Get the current time.',
        parameters: { type: 'object', properties: { timezone: { type: 'string' } } },
      },
    },
  ]);
  assert.deepEqual(result.request.tool_choice, {
    type: 'function',
    function: { name: 'get_current_time' },
  });
  assert.equal(result.request.parallel_tool_calls, false);
  assert.equal(result.request.messages.length, 3);
  assert.deepEqual(result.request.messages[1], {
    role: 'assistant',
    content: '',
    tool_calls: [
      {
        id: 'call_1',
        type: 'function',
        function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' },
      },
    ],
  });
  assert.deepEqual(result.request.messages[2], {
    role: 'tool',
    content: '{"iso":"2026-01-01T00:00:00.000Z"}',
    tool_call_id: 'call_1',
  });
});

test('Responses accepts assistant output_text parts in tool follow-up input', () => {
  const result = parseResponsesRequest({
    model: 'study-fast',
    input: [
      { role: 'user', content: 'what time is it?' },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'Let me check.' }],
      },
      {
        type: 'function_call',
        call_id: 'call_1',
        name: 'get_current_time',
        arguments: '{"timezone":"UTC"}',
      },
      {
        type: 'function_call_output',
        call_id: 'call_1',
        output: [{ type: 'output_text', text: '{"iso":"2026-01-01T00:00:00.000Z"}' }],
      },
    ],
    tools: [{ type: 'function', name: 'get_current_time', parameters: { type: 'object' } }],
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.request.messages.map((message) => message.role), [
    'user',
    'assistant',
    'assistant',
    'tool',
  ]);
  assert.deepEqual(result.request.messages[1], {
    role: 'assistant',
    content: [{ type: 'text', text: 'Let me check.' }],
  });
  assert.deepEqual(result.request.messages[3], {
    role: 'tool',
    content: [{ type: 'text', text: '{"iso":"2026-01-01T00:00:00.000Z"}' }],
    tool_call_id: 'call_1',
  });
});

test('Responses output maps tool calls to function_call items', () => {
  const result = toResponseObject({
    id: 'chatcmpl-tools',
    model: 'study-fast',
    choices: [{
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'get_current_time', arguments: '{"timezone":"UTC"}' },
          },
        ],
      },
      finish_reason: 'tool_calls',
    }],
  }, { instructions: null, textFormat: null });
  assert.equal(result?.output_text, '');
  const output = result?.output as Array<Record<string, unknown>>;
  assert.equal(output.length, 1);
  assert.equal(output[0].type, 'function_call');
  assert.equal(output[0].call_id, 'call_1');
  assert.equal(output[0].name, 'get_current_time');
  assert.equal(output[0].arguments, '{"timezone":"UTC"}');
});

test('Responses output echoes tools and defaults tool_choice to auto when tools are present', () => {
  const tools = [{
    type: 'function' as const,
    function: { name: 'lookup', parameters: { type: 'object' } },
  }];
  const completion = {
    id: 'chatcmpl-echo',
    model: 'study-fast',
    choices: [{ message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' }],
  };
  const defaulted = toResponseObject(completion, { instructions: null, textFormat: null, tools });
  assert.deepEqual(defaulted?.tools, tools);
  assert.equal(defaulted?.tool_choice, 'auto');
  assert.equal(defaulted?.parallel_tool_calls, true, 'OpenAI defaults parallel tool calls to true when tools are present');

  const named = toResponseObject(completion, {
    instructions: null,
    textFormat: null,
    tools,
    toolChoice: { type: 'function', function: { name: 'lookup' } },
  });
  assert.deepEqual(named?.tool_choice, { type: 'function', function: { name: 'lookup' } });

  const serial = toResponseObject(completion, {
    instructions: null,
    textFormat: null,
    tools,
    parallelToolCalls: false,
  });
  assert.equal(serial?.parallel_tool_calls, false);
});

test('Responses output marks a truncated function_call incomplete', () => {
  const result = toResponseObject({
    id: 'chatcmpl-truncated-tools',
    model: 'study-fast',
    choices: [{
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"q":' } },
        ],
      },
      finish_reason: 'length',
    }],
  }, { instructions: null, textFormat: null });
  assert.equal(result?.status, 'incomplete');
  const output = result?.output as Array<Record<string, unknown>>;
  assert.equal(output[0].type, 'function_call');
  assert.equal(output[0].status, 'incomplete');
});

test('Responses structured output maps json_object and json_schema safely', () => {
  assert.deepEqual(parseChatResponseFormat({ type: 'json_object' }), { type: 'json_object' });
  assert.deepEqual(
    parseChatResponseFormat({
      type: 'json_schema',
      json_schema: { name: 'quiz', strict: true, schema: { type: 'object' } },
    }),
    { type: 'json_schema', json_schema: { name: 'quiz', strict: true, schema: { type: 'object' } } },
  );
});

test('Responses json_schema format maps to Chat Completions upstream shape', () => {
  const result = parseResponsesRequest({
    model: 'study-fast',
    input: 'Create a quiz',
    text: {
      format: {
        type: 'json_schema',
        name: 'quiz',
        strict: true,
        schema: { type: 'object', properties: { question: { type: 'string' } } },
      },
    },
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.request.response_format, {
    type: 'json_schema',
    json_schema: {
      name: 'quiz',
      strict: true,
      schema: { type: 'object', properties: { question: { type: 'string' } } },
    },
  });
  assert.deepEqual(result.textFormat, {
    type: 'json_schema',
    name: 'quiz',
    strict: true,
    schema: { type: 'object', properties: { question: { type: 'string' } } },
  });
});

test('Responses parser rejects unsupported stateful, streaming, tools, and malformed format requests', () => {
  for (const body of [
    { model: 'study-fast', input: 'hello', stream: true },
    { model: 'study-fast', input: 'hello', stream: 'true' },
    { model: 'study-fast', input: 'hello', store: 'false' },
    { model: 'study-fast', input: 'hello', background: false },
    { model: 'study-fast', input: 'hello', tools: null },
    { model: 'study-fast', input: 'hello', store: 'false' },
    { model: 'study-fast', input: 'hello', previous_response_id: 'resp_123' },
    { model: 'study-fast', input: 'hello', tools: [{ type: 'function' }] },
    { model: 'study-fast', input: 'hello', text: { format: { type: 'json_schema', json_schema: {} } } },
  ]) {
    assert.equal(parseResponsesRequest(body).ok, false);
  }
});

test('Responses output includes OpenAI response shape and token usage without prompt contents', () => {
  const result = toResponseObject({
    id: 'chatcmpl-abc123',
    object: 'chat.completion',
    created: 1_700_000_000,
    model: 'study-fast',
    choices: [{ message: { role: 'assistant', content: '{"ok":true}' } }],
    usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 },
  }, { instructions: null, textFormat: { type: 'json_object' } });

  assert.equal(result?.id, 'resp_abc123');
  assert.equal(result?.object, 'response');
  assert.equal(result?.output_text, '{"ok":true}');
  assert.deepEqual(result?.usage, {
    input_tokens: 12,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: 5,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: 17,
  });
  assert.equal(JSON.stringify(result).includes('prompt contents'), false);
});

test('Responses output marks a max-token-truncated answer incomplete', () => {
  const result = toResponseObject({
    id: 'chatcmpl-truncated',
    model: 'study-fast',
    choices: [{ message: { content: 'Partial answer' }, finish_reason: 'length' }],
  }, { instructions: null, textFormat: null, temperature: 0.2, top_p: 0.8 });

  assert.equal(result?.status, 'incomplete');
  assert.deepEqual(result?.incomplete_details, { reason: 'max_output_tokens' });
  assert.equal(result?.temperature, 0.2);
  assert.equal(result?.top_p, 0.8);
});

test('Responses usage is null rather than falsely reporting zero when the provider omits metering', () => {
  const result = toResponseObject({
    id: 'chatcmpl-no-usage',
    model: 'study-fast',
    choices: [{ message: { content: 'Answer' }, finish_reason: 'stop' }],
  }, { instructions: null, textFormat: null });

  assert.equal(result?.usage, null);
});
