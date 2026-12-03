import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tokenCreationRateLimited } from '../functions/lib/api-token-rate-limit.ts'

test('API token rate limit checks existing token creation timestamps in D1', async () => {
  let query = ''
  let parameters: unknown[] = []
  const db = {
    prepare(sql: string) {
      query = sql
      return {
        bind(...values: unknown[]) {
          parameters = values
          return { async first() { return { count: 4 } } }
        },
      }
    },
  } as unknown as D1Database

  assert.equal(await tokenCreationRateLimited(db, 'user-1', 10_000_000), false)
  assert.match(query, /FROM freellm_api_tokens/)
  assert.deepEqual(parameters, ['user-1', 6_400_000])
})

test('API token rate limit blocks the sixth successful token within an hour', async () => {
  const db = {
    prepare() {
      return { bind() { return { async first() { return { count: 5 } } } } }
    },
  } as unknown as D1Database

  assert.equal(await tokenCreationRateLimited(db, 'user-1', 10_000_000), true)
})
