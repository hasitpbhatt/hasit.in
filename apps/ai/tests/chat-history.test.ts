import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LEGACY_FAILED_DRAFT_KEY,
  chatHistoryKey,
  clearFailedDraft,
  failedDraftKey,
  loadChatMessages,
  loadFailedDraft,
  restoreableChatMessages,
  saveChatMessages,
  saveFailedDraft,
} from '../src/lib/chat-history'

function fakeStorage() {
  const values = new Map<string, string>()
  return {
    values,
    getItem(key: string) { return values.get(key) ?? null },
    setItem(key: string, value: string) { values.set(key, value) },
    removeItem(key: string) { values.delete(key) },
  }
}

test('chat history round-trips per user and clears when empty', () => {
  const storage = fakeStorage()
  const messages = [
    { id: 'u1', role: 'user', content: 'hello' },
    { id: 'a1', role: 'assistant', content: 'hi' },
  ]
  saveChatMessages(storage, 'user-a', messages)
  assert.equal(storage.getItem(chatHistoryKey('user-a')) !== null, true)
  assert.deepEqual(loadChatMessages(storage, 'user-a'), messages)
  assert.deepEqual(loadChatMessages(storage, 'user-b'), [])

  saveChatMessages(storage, 'user-a', [])
  assert.equal(storage.getItem(chatHistoryKey('user-a')), null)
})

test('corrupt or non-array storage returns an empty conversation safely', () => {
  const storage = fakeStorage()
  storage.setItem(chatHistoryKey('user-a'), '{broken')
  assert.deepEqual(loadChatMessages(storage, 'user-a'), [])
  storage.setItem(chatHistoryKey('user-a'), '{"not":"an array"}')
  assert.deepEqual(loadChatMessages(storage, 'user-a'), [])
})

test('restoreable messages clear streaming flags and drop empty streaming placeholders', () => {
  const restored = restoreableChatMessages([
    { id: 'u1', role: 'user', content: 'q', streaming: false },
    { id: 'a1', role: 'assistant', content: '', streaming: true },
    { id: 'a2', role: 'assistant', content: 'answer', streaming: true },
    { id: 'a3', role: 'assistant', content: '', error: 'failed' },
    { id: 't1', role: 'tool', content: 'result' },
  ])
  assert.deepEqual(restored.map((m) => m.id), ['u1', 'a2', 'a3', 't1'])
  assert.equal(restored.every((m) => !m.streaming), true)
})

test('Chat restores and saves the signed-in user conversation', () => {
  const read = (p: string) => require('fs').readFileSync(p, 'utf8')
  const chat = read('./src/pages/Chat.tsx')
  assert.ok(chat.includes('loadChatMessages'))
  assert.ok(chat.includes('saveChatMessages'))
  assert.ok(chat.includes('clearChatMessages'))
  assert.ok(chat.includes('restoreableChatMessages'))
  assert.ok(chat.includes('hydratedKey'), 'saving waits for hydration so an empty initial render cannot erase history')
})

test('failed drafts are isolated per user and legacy global drafts are removed without leaking', () => {
  const storage = fakeStorage()
  storage.setItem(LEGACY_FAILED_DRAFT_KEY, 'secret prompt from old account')

  assert.equal(loadFailedDraft(storage, 'user-a'), '')
  assert.equal(storage.getItem(LEGACY_FAILED_DRAFT_KEY), null, 'legacy global draft must be removed')

  saveFailedDraft(storage, 'user-a', 'account A prompt')
  assert.equal(storage.getItem(failedDraftKey('user-a')), 'account A prompt')
  assert.equal(loadFailedDraft(storage, 'user-b'), '')

  saveFailedDraft(storage, 'user-b', 'account B prompt')
  assert.equal(loadFailedDraft(storage, 'user-a'), 'account A prompt')
  assert.equal(loadFailedDraft(storage, 'user-b'), 'account B prompt')

  clearFailedDraft(storage, 'user-a')
  assert.equal(loadFailedDraft(storage, 'user-a'), '')
  assert.equal(loadFailedDraft(storage, 'user-b'), 'account B prompt')
})

test('Chat and AuthProvider use per-account failed draft helpers instead of a global key', () => {
  const read = (p: string) => require('fs').readFileSync(p, 'utf8')
  const chat = read('./src/pages/Chat.tsx')
  const auth = read('./src/lib/auth.tsx')
  assert.ok(!chat.includes('FAILED_DRAFT_KEY'), 'no global FAILED_DRAFT_KEY remains in Chat.tsx')
  assert.ok(chat.includes('loadFailedDraft'))
  assert.ok(chat.includes('saveFailedDraft'))
  assert.ok(chat.includes('clearFailedDraft'))
  assert.ok(auth.includes('clearFailedDraft'), 'logout clears the user failed draft')
  assert.ok(auth.includes('clearLegacyFailedDraft'), 'logout clears any legacy global draft')
})
