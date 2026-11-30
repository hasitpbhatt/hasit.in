import { test } from 'node:test';
import assert from 'node:assert/strict';

import { trustedReturnUrl } from '../src/lib/auth/return-url.ts';

test('freellm auth returns to canonical login page', () => {
  assert.equal(trustedReturnUrl(undefined, 'freellm'), 'https://ai.hasit.in/login');
});

test('relative return path is preserved as next on canonical login', () => {
  assert.equal(
    trustedReturnUrl('/dashboard', 'freellm'),
    'https://ai.hasit.in/login?next=%2Fdashboard',
  );
});

test('canonical login return keeps its next path', () => {
  assert.equal(
    trustedReturnUrl('https://ai.hasit.in/login?next=%2Fchat', 'freellm'),
    'https://ai.hasit.in/login?next=%2Fchat',
  );
});

test('untrusted return origins fall back to canonical login', () => {
  assert.equal(
    trustedReturnUrl('https://evil.example/login', 'freellm'),
    'https://ai.hasit.in/login',
  );
});
