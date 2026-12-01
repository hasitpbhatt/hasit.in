import { test } from 'node:test';
import assert from 'node:assert/strict';

import { quizifyApp } from '../src/apps/quizify/index.ts';
import type { Env } from '../src/env.ts';

const env = { MISTRAL_API_KEY: undefined } as Env;

test('Quizify chat validates payloads locally before upstream use', async () => {
  const response = await quizifyApp.request('/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'not-allowed', messages: [] }),
  }, env);
  assert.equal(response.status, 400);
  assert.match((await response.json() as { error: string }).error, /not in the server allowlist/);
});

test('Quizify chat reports missing Worker Mistral secret locally', async () => {
  const response = await quizifyApp.request('/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'mistral-small-latest', messages: [] }),
  }, env);
  assert.equal(response.status, 502);
});

test('Quizify source fetch validates required URL locally', async () => {
  const response = await quizifyApp.request('/api/fetch', {}, env);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'Missing url query param' });
});

test('Quizify TTS reports missing secret without touching Pages', async () => {
  const response = await quizifyApp.request('/api/tts', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'hello' }),
  }, env);
  assert.equal(response.status, 502);
});

test('Quizify agents handler is no longer a Pages placeholder', async () => {
  const response = await quizifyApp.request('/api/agents', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inputs: [] }),
  }, env);
  assert.equal(response.status, 502);
  assert.match((await response.json() as { error: string }).error, /Mistral key configured/);
});

test('Quizify book summary validates title locally', async () => {
  const response = await quizifyApp.request('/api/book-summary', {}, env);
  assert.equal(response.status, 400);
  assert.equal(await response.text(), 'Missing title parameter');
});

test('Quizify STT validates audio and secret locally', async () => {
  const response = await quizifyApp.request('/api/stt', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
  }, env);
  assert.equal(response.status, 502);
});

test('Quizify voice feedback validates secret locally', async () => {
  const response = await quizifyApp.request('/api/voice-feedback', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conceptTitle: 'x' }),
  }, env);
  assert.equal(response.status, 502);
});
