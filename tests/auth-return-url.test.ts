import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ALLOWED_ORIGINS, isAppOrigin, isValidApp, trustedReturnUrl } from '../src/lib/auth/return-url.ts';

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

test('Study is a supported auth app with its own trusted return origin', () => {
  assert.equal(isValidApp('study'), true);
  assert.equal(ALLOWED_ORIGINS.has('https://study.hasit.in'), true);
  assert.equal(
    trustedReturnUrl('https://study.hasit.in/auth/callback?from=lesson', 'study'),
    'https://study.hasit.in/auth/callback?from=lesson',
  );
});

test('Study auth does not trust another app or an unrelated origin', () => {
  assert.equal(
    trustedReturnUrl('https://ai.hasit.in/auth/callback', 'study'),
    'https://study.hasit.in',
  );
  assert.equal(
    trustedReturnUrl('https://evil.example/auth/callback', 'study'),
    'https://study.hasit.in',
  );
});

test('Study origin is not authorized to use another app auth endpoint', () => {
  assert.equal(isAppOrigin('https://study.hasit.in', 'study'), true);
  assert.equal(isAppOrigin('https://study.hasit.in', 'trx'), false);
  assert.equal(isAppOrigin('https://study.hasit.in', 'freellm'), false);
  assert.equal(isAppOrigin('https://freellm.hasit.in', 'freellm'), true);
  assert.equal(isAppOrigin('https://trx2.hasit.in', 'trx'), true);
  assert.equal(isAppOrigin(undefined, 'study'), true);
  assert.equal(isAppOrigin(undefined, 'unregistered-app'), false);
});

test('Interview is a supported Google auth app with its own origin', () => {
  assert.equal(isValidApp('interview'), true);
  assert.equal(ALLOWED_ORIGINS.has('https://interview.hasit.in'), true);
  assert.equal(isAppOrigin('https://interview.hasit.in', 'interview'), true);
  assert.equal(isAppOrigin('https://interview.hasit.in', 'freellm'), false);
  assert.equal(
    trustedReturnUrl('https://interview.hasit.in/login', 'interview'),
    'https://interview.hasit.in/login',
  );
  assert.equal(
    trustedReturnUrl('https://evil.example/login', 'interview'),
    'https://interview.hasit.in',
  );
});
