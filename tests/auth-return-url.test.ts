import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ALLOWED_ORIGINS, trustedReturnUrl } from '../src/lib/auth/return-url.ts';

test('FreeLLM relative return paths go through the AI login route', () => {
  assert.equal(
    trustedReturnUrl('/dashboard', 'freellm'),
    'https://ai.hasit.in/login?next=%2Fdashboard',
  );
});

test('FreeLLM fallback uses the login route that exchanges callback codes', () => {
  assert.equal(trustedReturnUrl(undefined, 'freellm'), 'https://ai.hasit.in/login');
});

test('the canonical AI login return URL is accepted', () => {
  assert.equal(
    trustedReturnUrl('https://ai.hasit.in/login?next=%2Fchat', 'freellm'),
    'https://ai.hasit.in/login?next=%2Fchat',
  );
  assert.equal(ALLOWED_ORIGINS.has('https://ai.hasit.in'), true);
});

test('untrusted FreeLLM return origins fall back to the AI login route', () => {
  assert.equal(
    trustedReturnUrl('https://evil.example/login', 'freellm'),
    'https://ai.hasit.in/login',
  );
});
