import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const chat = read('./src/pages/Chat.tsx')

test('tool-round failures distinguish already-billed steps from nothing charged', () => {
  assert.ok(chat.includes('anySettled'), 'tracks whether an earlier tool round settled')
  assert.ok(chat.includes('earlier tool steps were billed separately') || chat.includes('earlier tool steps were billed'), 'copy explains partial billing')
  assert.ok(chat.includes('setBanner({ kind: \'err\', text: `${result.error ?? \'Chat failed.\'} Nothing was charged.` })') === false, 'no unconditional nothing-charged claim')
})

test('Stop warns about the flat rate, handles tool cancellation, and refreshes balance', () => {
  assert.ok(chat.includes('Stream stopped') && chat.includes('charges may apply'), 'abort banner discloses the paid outcome')
  assert.match(chat, /result\.error === 'aborted'[\s\S]*?await refresh\(\)/, 'aborted path refreshes balance')
  assert.ok(chat.includes('Stream stopped during tool execution'), 'stopping a tool loop is explained')
})

test('Send explains why it is disabled and the catalog failure has a retry', () => {
  assert.match(chat, /aria-describedby=\{[^}]*'send-block-reason'[^}]*\}/, 'Send points at its visible reason')
  assert.ok(chat.includes('id="send-block-reason"'), 'reason is rendered visibly')
  assert.ok(chat.includes("label: 'Retry'"), 'catalog error offers retry')
  assert.ok(chat.includes('catalogState'), 'catalog loading/error/empty state is tracked')
})

test('Chat has a New chat action and a safe failed-draft recovery', () => {
  assert.ok(chat.includes('New chat'), 'visible New chat control')
  assert.ok(chat.includes('function startNewChat'), 'New chat has an explicit reset handler')
  assert.ok(chat.includes('failedTurnIds'), 'failed turn is tracked for cleanup')
  assert.ok(!chat.includes('failedDraft && !retryAvailable'), 'restore is not hidden when the error banner is dismissed')
})

test('Browser tools default off, explain their data access, and the desktop Enter hint starts at 768px', () => {
  assert.ok(chat.includes('loadChatPersisted().toolsEnabled ?? false'), 'tools default off for new users')
  assert.ok(chat.includes('Browser tools can read the time and this page'), 'tool explanation is visible, not only a title')
  assert.ok(chat.includes('hidden shrink-0 px-4 pb-3 text-xs text-muted min-[768px]:block'), 'Enter hint uses the same 768px breakpoint as submit behavior')
})

test('Assistant status and tool activity have a dedicated screen-reader announcement region', () => {
  assert.ok(chat.includes('aria-live="polite"'), 'live status exists')
  assert.ok(chat.includes('liveStatus'), 'streaming/tool milestones are announced')
  assert.ok(chat.includes('Assistant finished.'), 'completion is announced')
})
