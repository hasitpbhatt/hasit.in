import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  isKnownSubdomain,
  isPagesProxyApp,
  getSpaAssetRoot,
  resolveSpaAssetPaths,
  legacyAiHostRedirect,
  legacyQuizHostRedirect,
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
  assert.equal(resolveAppKey('quiz.hasit.in'), 'quizify');
  assert.equal(resolveAppKey('quizify.hasit.in'), 'quizify');
  assert.equal(resolveAppKey('airgap.hasit.in'), 'airgap');
  assert.equal(resolveAppKey('validate-llm.hasit.in'), 'validator');
  assert.equal(resolveAppKey('interview.hasit.in'), 'interview');
  assert.equal(resolveAppKey('finance.hasit.in'), 'finance');
  assert.equal(resolveAppKey('games.hasit.in'), 'games');
  assert.equal(resolveAppKey('aiapi.hasit.in'), 'aiapi');
  assert.equal(resolveAppKey('devcheap.click'), 'devcheap');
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
  assert.equal(isKnownSubdomain('quiz.hasit.in'), true);
  assert.equal(isKnownSubdomain('devcheap.click'), true);
});

test('Pages app routes are identified for header and asset handling', () => {
  assert.equal(isPagesProxyApp('fitness'), false);
  assert.equal(isPagesProxyApp('quizify'), true);
  assert.equal(isPagesProxyApp('finance'), true);
  assert.equal(isPagesProxyApp('devcheap'), false);
  assert.equal(isPagesProxyApp('aiapi'), false);
  assert.equal(isPagesProxyApp('trx'), false);
});

test('fitness serves its local SPA shell and static files', () => {
  assert.equal(getSpaAssetRoot('fitness'), '/_spa/fitness/');
  assert.deepEqual(resolveSpaAssetPaths('fitness', '/dashboard'), ['/_spa/fitness/index.html']);
  assert.deepEqual(resolveSpaAssetPaths('fitness', '/assets/app.js'), ['/_spa/fitness/assets/app.js']);
  assert.deepEqual(resolveSpaAssetPaths('fitness', '/sw.js'), ['/_spa/fitness/sw.js']);
  assert.equal(isPagesProxyApp('fitness'), false);
});

test('DevCheap resolves local shell and static asset paths', () => {
  assert.equal(getSpaAssetRoot('devcheap'), '/_spa/devcheap/');
  assert.deepEqual(resolveSpaAssetPaths('devcheap', '/deals/openai/'), ['/_spa/devcheap/deals/openai/index.html']);
  assert.deepEqual(resolveSpaAssetPaths('devcheap', '/css/main.css'), ['/_spa/devcheap/css/main.css']);
});

test('migrated public apps resolve local asset bundles while API paths fall through', () => {
  assert.deepEqual(resolveSpaAssetPaths('quizify', '/'), ['/_spa/quizify/index.html']);
  assert.deepEqual(resolveSpaAssetPaths('quizify', '/assets/app.js'), ['/_spa/quizify/assets/app.js']);
  assert.deepEqual(resolveSpaAssetPaths('quizify', '/api/chat'), []);
  assert.deepEqual(resolveSpaAssetPaths('airgap', '/'), ['/_spa/airgap/index.html']);
  assert.deepEqual(resolveSpaAssetPaths('airgap', '/js/tools.js'), ['/_spa/airgap/js/tools.js']);
  assert.deepEqual(resolveSpaAssetPaths('validator', '/'), ['/_spa/validator/index.html']);
  assert.deepEqual(resolveSpaAssetPaths('validator', '/api/models'), []);
  assert.deepEqual(resolveSpaAssetPaths('finance', '/'), ['/_spa/finance/index.html']);
  assert.deepEqual(resolveSpaAssetPaths('finance', '/assets/app.js'), ['/_spa/finance/assets/app.js']);
  assert.deepEqual(resolveSpaAssetPaths('finance', '/api/overview'), []);
  assert.deepEqual(resolveSpaAssetPaths('games', '/'), ['/_spa/games/index.html']);
  assert.deepEqual(resolveSpaAssetPaths('games', '/api/score'), []);
  assert.deepEqual(resolveSpaAssetPaths('interview', '/'), []);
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
