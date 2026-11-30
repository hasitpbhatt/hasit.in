import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  isKnownSubdomain,
  legacyAiHostRedirect,
  legacyTrxHostRedirect,
  resolveAppKey,
} from '../src/lib/host-routing.ts';

test('known subdomains map to their app', () => {
  assert.equal(resolveAppKey('hasit.in'), '');
  assert.equal(resolveAppKey('www.hasit.in'), '');
  assert.equal(resolveAppKey('trx.hasit.in'), 'trx');
  assert.equal(resolveAppKey('trx2.hasit.in'), 'trx');
  assert.equal(resolveAppKey('ai.hasit.in'), 'freellm');
  assert.equal(resolveAppKey('freellm.hasit.in'), 'freellm');
  assert.equal(resolveAppKey('fitness.hasit.in'), 'fitness');
  assert.equal(resolveAppKey('blog.hasit.in'), 'blog');
  assert.equal(resolveAppKey('auth.hasit.in'), 'auth');
});

test('unknown subdomains fall back to the portfolio', () => {
  assert.equal(resolveAppKey('nope.hasit.in'), '');
});

test('localhost defaults to the faucet so one origin exercises the surface', () => {
  assert.equal(resolveAppKey('localhost'), 'trx');
  assert.equal(resolveAppKey('127.0.0.1:8787'), 'trx');
});

test('hostnames are case insensitive and port tolerant', () => {
  assert.equal(resolveAppKey('AI.hasit.in:443'), 'freellm');
  assert.equal(resolveAppKey('FREeLLM.hasit.in:8787'), 'freellm');
});

test('isLocalHostname recognises loopback only', () => {
  assert.equal(isKnownSubdomain('ai.hasit.in'), true);
  assert.equal(isKnownSubdomain('freellm.hasit.in'), true);
  assert.equal(isKnownSubdomain('unknown.hasit.in'), false);
});

test('legacy freellm host redirects to canonical AI host in production', () => {
  const url = new URL('https://freellm.hasit.in/chat?model=x');
  assert.equal(
    legacyAiHostRedirect(url, 'freellm.hasit.in', 'production'),
    'https://ai.hasit.in/chat?model=x',
  );
});

test('legacy host stays live in development', () => {
  const url = new URL('https://freellm.hasit.in/chat');
  assert.equal(legacyAiHostRedirect(url, 'freellm.hasit.in', 'development'), null);
});

test('canonical AI host never redirects', () => {
  const url = new URL('https://ai.hasit.in/chat');
  assert.equal(legacyAiHostRedirect(url, 'ai.hasit.in', 'production'), null);
});

test('temporary TRX host redirects to the canonical host and preserves the URL', () => {
  const url = new URL('https://trx2.hasit.in/claim?address=abc');
  assert.equal(
    legacyTrxHostRedirect(url, 'trx2.hasit.in', 'production'),
    'https://trx.hasit.in/claim?address=abc',
  );
});

test('temporary TRX host stays available in development', () => {
  const url = new URL('https://trx2.hasit.in/claim');
  assert.equal(legacyTrxHostRedirect(url, 'trx2.hasit.in', 'development'), null);
});

test('canonical TRX host never redirects', () => {
  const url = new URL('https://trx.hasit.in/claim');
  assert.equal(legacyTrxHostRedirect(url, 'trx.hasit.in', 'production'), null);
});
