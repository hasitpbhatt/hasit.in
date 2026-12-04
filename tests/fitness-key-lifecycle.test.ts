import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      if (specifier.startsWith('.') && !/\.[cm]?[jt]sx?$/.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context)
      }
      throw error
    }
  },
})

const { createFitnessApp } = await import('../apps/fitness/functions/app.ts')
const { createSession } = await import('../apps/fitness/functions/lib/session.ts')

type SqlValue = string | number | null

function createD1(db: DatabaseSync, options: { failLeaseCleanup?: boolean } = {}) {
  const profileReadPauses: Array<{ enter: () => void; gate: Promise<void> }> = []
  const statementPauses: Array<{ sqlIncludes: string; enter: () => void; gate: Promise<void> }> = []

  function prepare(sql: string) {
    let values: SqlValue[] = []
    const statement = {
      bind(...bindings: SqlValue[]) {
        values = bindings
        return statement
      },
      async first<T>() {
        const result = (db.prepare(sql).get(...values) as T | undefined) ?? null
        if (profileReadPauses.length && sql.includes('SELECT freellm_key_hash FROM fitness_profiles WHERE user_id = ?')) {
          const pause = profileReadPauses.shift()!
          pause.enter()
          await pause.gate
        }
        return result
      },
      async all<T>() {
        return { results: db.prepare(sql).all(...values) as T[] }
      },
      async run() {
        if (options.failLeaseCleanup && sql.startsWith('DELETE FROM fitness_session_request_leases WHERE id = ?')) {
          throw new Error('simulated request lease cleanup failure')
        }
        const pauseIndex = statementPauses.findIndex((pause) => sql.includes(pause.sqlIncludes))
        if (pauseIndex !== -1) {
          const [pause] = statementPauses.splice(pauseIndex, 1)
          pause.enter()
          await pause.gate
        }
        const result = db.prepare(sql).run(...values)
        return { success: true, meta: { changes: result.changes } }
      },
      execute() {
        return db.prepare(sql).run(...values)
      },
    }
    return statement
  }

  return {
    DB: {
      prepare,
      async batch(statements: Array<ReturnType<typeof prepare>>) {
        db.exec('BEGIN')
        try {
          const results = statements.map((statement) => {
            const result = statement.execute() as { changes?: number }
            return { meta: { changes: result.changes ?? 0 } }
          })
          db.exec('COMMIT')
          return results
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
      async exec(sql: string) {
        db.exec(sql)
      },
    },
    pauseProfileReads(count: number) {
      const pauses = Array.from({ length: count }, () => {
        let unblock!: () => void
        const gate = new Promise<void>((resolve) => { unblock = resolve })
        let reach!: () => void
        const entered = new Promise<void>((resolve) => { reach = resolve })
        profileReadPauses.push({ enter: reach, gate })
        return { entered, unblock }
      })
      return pauses
    },
    pauseStatement(sqlIncludes: string) {
      let unblock!: () => void
      const gate = new Promise<void>((resolve) => { unblock = resolve })
      let reach!: () => void
      const entered = new Promise<void>((resolve) => { reach = resolve })
      statementPauses.push({ sqlIncludes, enter: reach, gate })
      return { entered, unblock }
    },
  }
}

function createKv(onDelete?: (key: string) => Promise<void>) {
  const values = new Map<string, string>()
  return {
    async get(key: string) { return values.get(key) ?? null },
    async put(key: string, value: string) { values.set(key, value) },
    async delete(key: string) {
      await onDelete?.(key)
      values.delete(key)
    },
  }
}

test('request lease cleanup failure does not replace a successful mutation response', async () => {
  const db = new DatabaseSync(':memory:')
  const migration = readFileSync(new URL('../migrations/015_fitness_runtime.sql', import.meta.url), 'utf8')
  db.exec(`
    CREATE TABLE freellm_users (
      id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE freellm_api_tokens (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL,
      token_prefix TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      last_used_at INTEGER, created_at INTEGER NOT NULL, connection_id TEXT
    );
    INSERT INTO freellm_users VALUES ('member-lease-cleanup', 1, 1);
  `)
  db.exec(migration)

  const d1 = createD1(db, { failLeaseCleanup: true })
  const kv = createKv()
  const env = {
    ...d1,
    fitness_sessions: kv,
    ENVIRONMENT: 'test',
    PUBLIC_ORIGIN: 'https://fitness.hasit.in',
    FITNESS_DATA_KEY: 'test-key-encryption-passphrase',
  }
  const session = await createSession(kv as never, 'member-lease-cleanup', d1.DB as never)

  try {
    const response = await createFitnessApp().request('/api/fitness/goals', {
      method: 'POST',
      headers: {
        cookie: session.cookie.split(';', 1)[0],
        'content-type': 'application/json',
      },
      body: JSON.stringify({ type: 'workout', target: 3, period: 'week' }),
    }, env as never)

    assert.equal(response.status, 200)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM fitness_user_goals WHERE user_id = 'member-lease-cleanup'").get()?.count, 1)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM fitness_session_request_leases WHERE user_id = 'member-lease-cleanup'").get()?.count, 1)
  } finally {
    db.close()
  }
})

test('Fitness deletion blocks a stale in-flight key request but a fresh session can provision again', async () => {
  const db = new DatabaseSync(':memory:')
  const migration = readFileSync(new URL('../migrations/015_fitness_runtime.sql', import.meta.url), 'utf8')
  db.exec(`
    CREATE TABLE freellm_users (
      id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE freellm_api_tokens (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL,
      token_prefix TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      last_used_at INTEGER, created_at INTEGER NOT NULL, connection_id TEXT
    );
    INSERT INTO freellm_users VALUES ('member-1', 1, 1);
  `)
  db.exec(migration)

  const d1 = createD1(db)
  const kv = createKv()
  const env = {
    ...d1,
    fitness_sessions: kv,
    ENVIRONMENT: 'test',
    PUBLIC_ORIGIN: 'https://fitness.hasit.in',
    FITNESS_DATA_KEY: 'test-key-encryption-passphrase',
  }
  const app = createFitnessApp()
  const oldSession = await createSession(kv as never, 'member-1', d1.DB as never)
  const oldCookie = oldSession.cookie.split(';', 1)[0]
  const otherOldSession = await createSession(kv as never, 'member-1', d1.DB as never)

  try {
    const pauses = d1.pauseProfileReads(2)
    const staleRequests = [oldCookie, otherOldSession.cookie.split(';', 1)[0]].map((cookie) => app.request('/api/fitness/freellm-key', {
      method: 'PUT',
      headers: { cookie },
    }, env as never))
    await Promise.all(pauses.map((pause) => pause.entered))

    const deletion = await app.request('/api/fitness/data/delete', {
      method: 'POST',
      headers: { cookie: oldCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ confirmation: 'DELETE MY FITNESS DATA' }),
    }, env as never)
    assert.equal(deletion.status, 200)

    const freshSession = await createSession(kv as never, 'member-1', d1.DB as never)
    const freshResponse = await app.request('/api/fitness/freellm-key', {
      method: 'PUT',
      headers: { cookie: freshSession.cookie.split(';', 1)[0] },
    }, env as never)
    assert.equal(freshResponse.status, 200)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM freellm_api_tokens WHERE user_id = 'member-1' AND label = 'fitness'").get()?.count, 1)
    assert.equal(db.prepare("SELECT freellm_key_hash FROM fitness_profiles WHERE user_id = 'member-1'").get()?.freellm_key_hash != null, true)

    pauses.forEach((pause) => pause.unblock())
    const staleResponses = await Promise.all(staleRequests)
    assert.deepEqual(staleResponses.map((response) => response.status), [503, 503], 'in-flight stale sessions must not finish provisioning after deletion')
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM freellm_api_tokens WHERE user_id = 'member-1' AND label = 'fitness'").get()?.count, 1)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM fitness_profiles WHERE user_id = 'member-1'").get()?.count, 1)

    const stillStaleResponse = await app.request('/api/fitness/freellm-key', {
      method: 'PUT',
      headers: { cookie: otherOldSession.cookie.split(';', 1)[0] },
    }, env as never)
    assert.equal(stillStaleResponse.status, 503, 're-authentication must not revalidate sessions issued before deletion')

    const staleWriteResponse = await app.request('/api/fitness/goals', {
      method: 'POST',
      headers: { cookie: otherOldSession.cookie.split(';', 1)[0], 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'workout', target: 30, period: 'day' }),
    }, env as never)
    assert.equal(staleWriteResponse.status, 401, 'revoked sessions must not recreate other Fitness records either')
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM fitness_user_goals WHERE user_id = 'member-1'").get()?.count, 0)

    const currentProfile = await app.request('/api/fitness/profile?tz=UTC', {
      headers: { cookie: freshSession.cookie.split(';', 1)[0] },
    }, env as never)
    assert.equal(currentProfile.status, 200, 'fresh sessions remain usable after deletion')

    const staleProfile = await app.request('/api/fitness/profile?tz=UTC', {
      headers: { cookie: otherOldSession.cookie.split(';', 1)[0] },
    }, env as never)
    assert.equal(staleProfile.status, 401, 'the profile route must reject stale sessions too')
  } finally {
    db.close()
  }
})

test('Fitness deletion fences an in-flight write at the database mutation', async () => {
  const db = new DatabaseSync(':memory:')
  const migration = readFileSync(new URL('../migrations/015_fitness_runtime.sql', import.meta.url), 'utf8')
  db.exec(`
    CREATE TABLE freellm_users (
      id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE freellm_api_tokens (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL,
      token_prefix TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      last_used_at INTEGER, created_at INTEGER NOT NULL, connection_id TEXT
    );
    INSERT INTO freellm_users VALUES ('member-race', 1, 1);
  `)
  db.exec(migration)

  const d1 = createD1(db)
  const kv = createKv()
  const env = {
    ...d1,
    fitness_sessions: kv,
    ENVIRONMENT: 'test',
    PUBLIC_ORIGIN: 'https://fitness.hasit.in',
    FITNESS_DATA_KEY: 'test-key-encryption-passphrase',
  }
  const app = createFitnessApp()
  const session = await createSession(kv as never, 'member-race', d1.DB as never)
  const cookie = session.cookie.split(';', 1)[0]
  const pausedWrite = d1.pauseStatement('INSERT INTO fitness_user_goals')

  try {
    const staleWrite = app.request('/api/fitness/goals', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'workout', target: 30, period: 'day' }),
    }, env as never)
    await pausedWrite.entered

    const deletion = app.request('/api/fitness/data/delete', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ confirmation: 'DELETE MY FITNESS DATA' }),
    }, env as never)

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const fence = db.prepare("SELECT deleting FROM fitness_session_fences WHERE user_id = 'member-race'").get() as { deleting?: number } | undefined
      if (fence?.deleting === 1) break
      await new Promise((resolve) => setImmediate(resolve))
    }
    assert.equal(db.prepare("SELECT deleting FROM fitness_session_fences WHERE user_id = 'member-race'").get()?.deleting, 1)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM fitness_session_request_leases WHERE user_id = 'member-race'").get()?.count, 1)

    pausedWrite.unblock()
    const [response, deletionResponse] = await Promise.all([staleWrite, deletion])
    assert.equal(response.status, 200, 'an admitted write completes before deletion drains it')
    assert.equal(deletionResponse.status, 200)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM fitness_user_goals WHERE user_id = 'member-race'").get()?.count, 0)
  } finally {
    db.close()
  }
})

test('a fresh deletion request can recover a deletion fence abandoned after its lease expires', async () => {
  const db = new DatabaseSync(':memory:')
  const migration = readFileSync(new URL('../migrations/015_fitness_runtime.sql', import.meta.url), 'utf8')
  db.exec(`
    CREATE TABLE freellm_users (
      id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE freellm_api_tokens (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL,
      token_prefix TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      last_used_at INTEGER, created_at INTEGER NOT NULL, connection_id TEXT
    );
    INSERT INTO freellm_users VALUES ('member-recover', 1, 1);
  `)
  db.exec(migration)
    db.prepare(`
      INSERT INTO fitness_session_fences
        (user_id, generation, deleting, deleting_at, deletion_id, deletion_expires_at)
      VALUES ('member-recover', NULL, 1, 1, 'abandoned-delete', 0)
    `).run()

  const d1 = createD1(db)
  const kv = createKv()
  const env = {
    ...d1,
    fitness_sessions: kv,
    ENVIRONMENT: 'test',
    PUBLIC_ORIGIN: 'https://fitness.hasit.in',
    FITNESS_DATA_KEY: 'test-key-encryption-passphrase',
  }
  const app = createFitnessApp()
  const session = await createSession(kv as never, 'member-recover', d1.DB as never)

  try {
    const response = await app.request('/api/fitness/data/delete', {
      method: 'POST',
      headers: { cookie: session.cookie.split(';', 1)[0], 'content-type': 'application/json' },
      body: JSON.stringify({ confirmation: 'DELETE MY FITNESS DATA' }),
    }, env as never)

    assert.equal(response.status, 200)
    const fence = db.prepare("SELECT deleting, deletion_id, deletion_expires_at FROM fitness_session_fences WHERE user_id = 'member-recover'").get() as { deleting: number; deletion_id: string | null; deletion_expires_at: number | null }
    assert.equal(fence.deleting, 0)
    assert.equal(fence.deletion_id, null)
    assert.equal(fence.deletion_expires_at, null)
  } finally {
    db.close()
  }
})

test('failed KV cleanup after deletion still succeeds without clearing a newer deletion fence', async () => {
  const db = new DatabaseSync(':memory:')
  const migration = readFileSync(new URL('../migrations/015_fitness_runtime.sql', import.meta.url), 'utf8')
  db.exec(`
    CREATE TABLE freellm_users (
      id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE freellm_api_tokens (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL,
      token_prefix TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      last_used_at INTEGER, created_at INTEGER NOT NULL, connection_id TEXT
    );
    INSERT INTO freellm_users VALUES ('member-overlap', 1, 1);
  `)
  db.exec(migration)

  let releaseDelete!: () => void
  const deleteGate = new Promise<void>((resolve) => { releaseDelete = resolve })
  let signalDeleteEntered!: () => void
  const deleteEntered = new Promise<void>((resolve) => { signalDeleteEntered = resolve })
  let shouldBlockDelete = true
  const kv = createKv(async () => {
    if (!shouldBlockDelete) return
    shouldBlockDelete = false
    signalDeleteEntered()
    await deleteGate
    throw new Error('simulated KV failure after D1 deletion commit')
  })
  const d1 = createD1(db)
  const env = {
    ...d1,
    fitness_sessions: kv,
    ENVIRONMENT: 'test',
    PUBLIC_ORIGIN: 'https://fitness.hasit.in',
    FITNESS_DATA_KEY: 'test-key-encryption-passphrase',
  }
  const app = createFitnessApp()
  const oldSession = await createSession(kv as never, 'member-overlap', d1.DB as never)
  const oldCookie = oldSession.cookie.split(';', 1)[0]

  try {
    const oldDeletion = app.request('/api/fitness/data/delete', {
      method: 'POST',
      headers: { cookie: oldCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ confirmation: 'DELETE MY FITNESS DATA' }),
    }, env as never)
    await deleteEntered

    const freshSession = await createSession(kv as never, 'member-overlap', d1.DB as never)
    const freshCookie = freshSession.cookie.split(';', 1)[0]
    const blockerId = 'held-request-lease'
    db.prepare(`INSERT INTO fitness_session_request_leases (id, user_id, generation, expires_at)
      VALUES (?, 'member-overlap', ?, ?)`)
      .run(blockerId, null, Date.now() + 60_000)

    const newerDeletion = app.request('/api/fitness/data/delete', {
      method: 'POST',
      headers: { cookie: freshCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ confirmation: 'DELETE MY FITNESS DATA' }),
    }, env as never)

    let newerDeletionId: string | null = null
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const fence = db.prepare("SELECT deletion_id FROM fitness_session_fences WHERE user_id = 'member-overlap' AND deleting = 1").get() as { deletion_id: string | null } | undefined
      if (fence?.deletion_id) {
        newerDeletionId = fence.deletion_id
        break
      }
      await new Promise((resolve) => setImmediate(resolve))
    }
    assert.ok(newerDeletionId, 'new deletion should acquire an expired/cleared fence')

    releaseDelete()
    const oldResponse = await oldDeletion
    assert.equal(oldResponse.status, 200)
    assert.match(oldResponse.headers.get('set-cookie') ?? '', /Max-Age=0/)
    const fenceAfterOldFailure = db.prepare("SELECT deleting, deletion_id FROM fitness_session_fences WHERE user_id = 'member-overlap'").get() as { deleting: number; deletion_id: string | null }
    assert.equal(fenceAfterOldFailure.deleting, 1)
    assert.equal(fenceAfterOldFailure.deletion_id, newerDeletionId)

    db.prepare('DELETE FROM fitness_session_request_leases WHERE id = ?').run(blockerId)
    const newerResponse = await newerDeletion
    assert.equal(newerResponse.status, 200)
  } finally {
    releaseDelete()
    db.close()
  }
})
