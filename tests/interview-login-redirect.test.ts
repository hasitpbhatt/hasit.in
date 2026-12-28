import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  PENDING_NEXT_KEY,
  consumePendingNextPath,
  loginHref,
  savePendingNextPath,
  validateNextPath,
} from '../apps/interview/lib/login-redirect.ts';

function fakeStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

test('validateNextPath keeps safe relative routes and rejects open redirects or login loops', () => {
  assert.equal(validateNextPath('/prep/abc123'), '/prep/abc123');
  assert.equal(validateNextPath('/cheatsheet/s1?tab=key#section'), '/cheatsheet/s1?tab=key#section');
  assert.equal(validateNextPath('/debrief/s1'), '/debrief/s1');

  for (const unsafe of [
    '',
    null,
    undefined,
    'https://evil.com/prep',
    '//evil.com/prep',
    '/\\evil.com/prep',
    'prep/abc',
    '/login',
    '/login?next=/prep',
    '/login/callback',
    '/prep\r\nSet-Cookie: bad',
  ]) {
    assert.equal(validateNextPath(unsafe), '/prep', `expected "${String(unsafe)}" to fall back to /prep`);
  }
});

test('loginHref and pending storage preserve the interrupted route across OAuth round-trip', () => {
  assert.equal(loginHref('/prep/abc', '?round=2', '#notes'), '/login?next=%2Fprep%2Fabc%3Fround%3D2%23notes');

  const storage = fakeStorage();
  savePendingNextPath(storage, '/cheatsheet/xyz');
  assert.equal(storage.getItem(PENDING_NEXT_KEY), '/cheatsheet/xyz');

  // Consuming clears storage and returns the saved path.
  assert.equal(consumePendingNextPath(storage), '/cheatsheet/xyz');
  assert.equal(storage.getItem(PENDING_NEXT_KEY), null);
  assert.equal(consumePendingNextPath(storage), '/prep');

  // Unsafe values are never persisted.
  savePendingNextPath(storage, '//evil.com');
  assert.equal(storage.getItem(PENDING_NEXT_KEY), null);

  // Explicit valid query param wins over stored value while still clearing storage.
  savePendingNextPath(storage, '/debrief/old');
  assert.equal(consumePendingNextPath(storage, '/prep/new'), '/prep/new');
  assert.equal(storage.getItem(PENDING_NEXT_KEY), null);
});

test('Interview RequireAuth and Login wire return-path preservation', () => {
  const app = readFileSync(path.resolve(import.meta.dirname, '../apps/interview/src/App.tsx'), 'utf8');
  const login = readFileSync(path.resolve(import.meta.dirname, '../apps/interview/src/pages/Login.tsx'), 'utf8');
  assert.match(app, /loginHref\(location\.pathname,\s*location\.search,\s*location\.hash\)/);
  assert.match(login, /savePendingNextPath\(sessionStorage,\s*nextParam\)/);
  assert.match(login, /window\.location\.replace\(consumePendingNextPath\(sessionStorage,\s*nextParam\)\)/);
});
