import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { isGatewayApp } from '../apps/ai/functions/lib/gateway-auth.ts';
import { aiGatewayCors } from '../src/apps/ai/cors.ts';
import { GATEWAY_CORS_OPTIONS, gatewayCorsOrigin } from '../apps/ai/functions/lib/gateway-cors.ts';

test('the shared AI gateway accepts Hasit AI, Study and Quizify app identities', () => {
  assert.equal(isGatewayApp('quizify'), true);
  assert.equal(isGatewayApp('freellm'), true);
  assert.equal(isGatewayApp('study'), true);
  assert.equal(isGatewayApp('trx'), false);
  assert.equal(isGatewayApp('fitness'), false);
  assert.equal(isGatewayApp(''), false);
});

test('the AI gateway allows credential-free bearer calls from its own browser apps only', () => {
  assert.equal(gatewayCorsOrigin('https://study.hasit.in'), 'https://study.hasit.in');
  assert.equal(gatewayCorsOrigin('https://ai.hasit.in'), 'https://ai.hasit.in');
  assert.equal(gatewayCorsOrigin('https://freellm.hasit.in'), 'https://freellm.hasit.in');
  assert.equal(gatewayCorsOrigin('https://trx.hasit.in'), null);
  assert.equal(gatewayCorsOrigin('https://evil.example'), null);
});

test('AI gateway CORS rejects alternate schemes and untrusted study subdomains', () => {
  assert.equal(gatewayCorsOrigin('http://study.hasit.in'), null);
  assert.equal(gatewayCorsOrigin('https://sub.study.hasit.in'), null);
  assert.equal(gatewayCorsOrigin('https://study.hasit.in.evil.example'), null);
  assert.equal(gatewayCorsOrigin('null'), null);
});

test('AI gateway CORS middleware answers Study preflight and withholds untrusted origins', async () => {
  const app = new Hono();
  app.use('/v1/*', cors(GATEWAY_CORS_OPTIONS));
  app.post('/v1/responses', (c) => c.json({ ok: true }));

  const preflight = await app.request('/v1/responses', {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://study.hasit.in',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type,idempotency-key',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://study.hasit.in');
  assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /authorization/i);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /idempotency-key/i);

  const untrusted = await app.request('/v1/responses', {
    method: 'POST',
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(untrusted.headers.get('Access-Control-Allow-Origin'), null);
});

test('outer Worker CORS allows Study preflight before the mounted gateway runs', async () => {
  const outerWorker = new Hono();
  outerWorker.use('/v1/*', aiGatewayCors);
  outerWorker.all('/v1/*', (c) => c.json({ innerGatewayReached: true }));

  const preflight = await outerWorker.request('https://ai.hasit.in/v1/responses', {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://study.hasit.in',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type,idempotency-key',
    },
  });

  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://study.hasit.in');
  assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /idempotency-key/i);
  assert.equal(preflight.headers.get('Access-Control-Allow-Credentials'), null);
});
