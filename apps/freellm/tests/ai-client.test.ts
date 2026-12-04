import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { D1Database } from '@cloudflare/workers-types'
import type { Bindings } from '../functions/lib/types'
import type { Env } from '../../../src/env'
import { sha256Hex } from '../functions/lib/crypto'
import {
  aiChat,
  aiModels,
  clearAiModelsCache,
  parseJsonContent,
  resolveAiModel,
  DEFAULT_AI_MODEL,
} from '../../../src/lib/ai/client'
import { createTestDb, seedUser } from './helpers/db'

let db: D1Database
let dispose: () => Promise<void>
let env: Env

const TOKEN = 'fl_feedfacefeedfacefeedfacefeedface'
const USER_ID = 'user_test'

before(async () => {
  const created = await createTestDb()
  db = created.db
  dispose = created.dispose

  // The app's legacy migrations predate the worker-side state table.
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS freellm_runtime_state (
         key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at_ms INTEGER
       )`,
    )
    .run()

  await seedUser(db, { balanceCredits: 1_000_000 })
  await db
    .prepare(
      `INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, last_used_at, created_at)
       VALUES ('tok_ai_client', ?, 'quizify', 'fl_feed…', ?, NULL, ?)`,
    )
    .bind(USER_ID, await sha256Hex(TOKEN), Date.now())
    .run()

  env = {
    DB: db,
    ENVIRONMENT: 'test',
    ENCRYPTION_KEY: 'test-encryption-key',
    JWT_PRIVATE_KEY: '',
    JWT_PUBLIC_KEY: '',
    AI_APP_MODEL: DEFAULT_AI_MODEL,
  } as unknown as Env
})

after(async () => {
  if (dispose) await dispose()
})

test('aiChat refuses to run without an app token', async () => {
  const result = await aiChat(env, undefined, {
    key: undefined,
    messages: [{ role: 'user', content: 'hi' }],
  })
  assert.equal(result.ok, false)
  if (result.ok) return
  assert.equal(result.code, 'not_configured')
  assert.equal(result.status, 503)
})

test('aiChat reaches the /v1 router with an fl_ token and maps its errors', async () => {
  const result = await aiChat(env, undefined, {
    key: TOKEN,
    model: 'alias-that-does-not-exist',
    messages: [{ role: 'user', content: 'hi' }],
  })
  assert.equal(result.ok, false)
  if (result.ok) return
  // Auth and body parsing passed; only the model lookup failed.
  assert.equal(result.code, 'model_not_found')
  assert.equal(result.status, 404)
})

test('aiModels reads the live catalogue through the same path', async () => {
  clearAiModelsCache()
  const models = await aiModels(env, undefined)
  assert.ok(Array.isArray(models))
  if (!Array.isArray(models)) return
  assert.ok(models.some((model) => model.id === 'test-model'))
})

test('aiModels caches the catalogue between requests', async () => {
  const first = await aiModels(env, undefined)
  assert.ok(Array.isArray(first))
  // A second call must not go back to the database: drop the table and ask again.
  await db.prepare('DROP TABLE freellm_runtime_state').run()
  const second = await aiModels(env, undefined)
  assert.ok(Array.isArray(second))
  assert.equal(second.length, (first as unknown[]).length)
})

test('parseJsonContent accepts plain JSON and a fenced block', () => {
  assert.deepEqual(parseJsonContent('{"a":1}'), { a: 1 })
  assert.deepEqual(parseJsonContent('```json\n{"a":1}\n```'), { a: 1 })
  assert.equal(parseJsonContent('not json'), null)
})

test('resolveAiModel pins the configured alias and falls back to the default', () => {
  assert.equal(resolveAiModel({ AI_APP_MODEL: 'deepseek-v4-1-flash' }), 'deepseek-v4-1-flash')
  assert.equal(resolveAiModel({ AI_APP_MODEL: undefined }), DEFAULT_AI_MODEL)
  assert.equal(resolveAiModel({ AI_APP_MODEL: '  ' }), DEFAULT_AI_MODEL)
})
