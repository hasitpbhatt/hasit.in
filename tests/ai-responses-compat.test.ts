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

  const toolResult = parseResponsesRequest({
    model: 'study-fast',
    input: [
      { role: 'user', content: 'hello' },
      { role: 'tool', content: 'tool output' },
    ],
  });
  assert.equal(toolResult.ok, false);
  if (!toolResult.ok) {
    assert.match(toolResult.error, /input\[1\]\.role/);
    assert.match(toolResult.error, /does not support tools or function calling/);
  }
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
