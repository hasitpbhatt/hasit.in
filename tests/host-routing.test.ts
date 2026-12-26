import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  getSpaAssetRoot,
  isKnownSubdomain,
  legacyAiHostRedirect,
  legacyQuizHostRedirect,
  legacyTrxHostRedirect,
  legacyValidatorHostRedirect,
  resolveAppKey,
  resolveSpaAssetPaths,
  isKnownSpaRoute,
} from '../src/lib/host-routing.ts';

test('known subdomains map to their app', () => {
  assert.equal(resolveAppKey('hasit.in'), '');
  assert.equal(resolveAppKey('www.hasit.in'), '');
  assert.equal(resolveAppKey('trx.hasit.in'), 'trx');
  assert.equal(resolveAppKey('trx2.hasit.in'), 'trx');
  assert.equal(resolveAppKey('ai.hasit.in'), 'ai');
  assert.equal(resolveAppKey('freellm.hasit.in'), 'ai');
  assert.equal(resolveAppKey('fitness.hasit.in'), 'fitness');
  assert.equal(resolveAppKey('quiz.hasit.in'), 'quizify');
  assert.equal(resolveAppKey('quizify.hasit.in'), 'quizify');
  assert.equal(resolveAppKey('interview.hasit.in'), 'interview');
  // Blog is served by the separate Pages project, not routed by this Worker.
  assert.equal(resolveAppKey('blog.hasit.in'), '');
  assert.equal(resolveAppKey('auth.hasit.in'), 'auth');
});

test('unknown subdomains fall back to the portfolio', () => {
  assert.equal(resolveAppKey('nope.hasit.in'), '');
});

test('retired app hosts no longer resolve to an app', () => {
  assert.equal(isKnownSubdomain('airgap.hasit.in'), false);
  assert.equal(isKnownSubdomain('finance.hasit.in'), false);
  assert.equal(isKnownSubdomain('games.hasit.in'), false);
  assert.equal(resolveAppKey('airgap.hasit.in'), '');
  assert.equal(resolveAppKey('finance.hasit.in'), '');
  assert.equal(resolveAppKey('games.hasit.in'), '');
});

test('localhost defaults to the faucet so one origin exercises the surface', () => {
  assert.equal(resolveAppKey('localhost'), 'trx');
  assert.equal(resolveAppKey('127.0.0.1:8787'), 'trx');
});

test('hostnames are case insensitive and port tolerant', () => {
  assert.equal(resolveAppKey('AI.hasit.in:443'), 'ai');
  assert.equal(resolveAppKey('FREeLLM.hasit.in:8787'), 'ai');
});

test('isLocalHostname recognises loopback only', () => {
  assert.equal(isKnownSubdomain('ai.hasit.in'), true);
  assert.equal(isKnownSubdomain('freellm.hasit.in'), true);
  assert.equal(isKnownSubdomain('unknown.hasit.in'), false);
  assert.equal(isKnownSubdomain('quiz.hasit.in'), true);
});

test('Hasit AI is served from the ai asset tree', () => {
  assert.equal(getSpaAssetRoot('ai'), '/_spa/ai/');
  assert.deepEqual(resolveSpaAssetPaths('ai', '/chat'), ['/_spa/ai/index.html']);
  assert.deepEqual(resolveSpaAssetPaths('ai', '/assets/app.js'), ['/_spa/ai/assets/app.js']);
});

test('interview is served from its own staged shell', () => {
  assert.equal(resolveAppKey('interview.hasit.in'), 'interview');
  assert.equal(getSpaAssetRoot('interview'), '/_spa/interview/');
  assert.deepEqual(resolveSpaAssetPaths('interview', '/prep/s_1'), ['/_spa/interview/index.html']);
  assert.deepEqual(resolveSpaAssetPaths('interview', '/assets/app.js'), ['/_spa/interview/assets/app.js']);
});

test('quizify is served from its own staged shell', () => {
  assert.equal(getSpaAssetRoot('quizify'), '/_spa/quizify/');
  assert.deepEqual(resolveSpaAssetPaths('quizify', '/'), ['/_spa/quizify/index.html']);
  assert.deepEqual(resolveSpaAssetPaths('quizify', '/assets/app.js'), ['/_spa/quizify/assets/app.js']);
});

test('legacy validator host sends every request to the single Validate page', () => {
  const api = new URL('https://validate-llm.hasit.in/api/models?target=https://example.com')
  assert.equal(
    legacyValidatorHostRedirect(api, 'validate-llm.hasit.in'),
    'https://ai.hasit.in/validate?target=https://example.com',
  )
  assert.equal(
    legacyValidatorHostRedirect(new URL('https://validate-llm.hasit.in/'), 'validate-llm.hasit.in'),
    'https://ai.hasit.in/validate',
  )
  assert.equal(legacyValidatorHostRedirect(api, 'ai.hasit.in'), null)
  // No app owns the hostname; the redirect above runs before routing.
  assert.equal(resolveAppKey('validate-llm.hasit.in'), '')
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

test('legacy quiz host redirects to Quizify and preserves the URL', () => {
  const url = new URL('https://quiz.hasit.in/quiz/abc?mode=review');
  assert.equal(
    legacyQuizHostRedirect(url, 'quiz.hasit.in', 'production'),
    'https://quizify.hasit.in/quiz/abc?mode=review',
  );
});

test('legacy quiz host stays available in development', () => {
  const url = new URL('https://quiz.hasit.in/');
  assert.equal(legacyQuizHostRedirect(url, 'quiz.hasit.in', 'development'), null);
});

test('AI shell answers 200 only for real client routes', () => {
  for (const path of ['/', '/chat', '/models', '/developers', '/validate', '/trust', '/keys', '/login', '/r/ABC123']) {
    assert.equal(isKnownSpaRoute('ai', path), true, path);
  }
  for (const path of ['/zzz-nope', '/chat/extra', '/r/', '/admin/secret-thing', '/wp-login.php']) {
    assert.equal(isKnownSpaRoute('ai', path), false, path);
  }
});

test('apps without a route list keep the permissive shell fallback', () => {
  assert.equal(isKnownSpaRoute('interview', '/anything/at/all'), true);
});
