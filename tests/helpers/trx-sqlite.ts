import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { D1Database } from '@cloudflare/workers-types'

type SqlValue = string | number | null

/** A small D1-compatible adapter for route tests using real SQLite SQL. */
export function asTrxD1(db: DatabaseSync): D1Database {
  function prepare(sql: string) {
    let values: SqlValue[] = []
    const statement = {
      bind(...bindings: SqlValue[]) {
        values = bindings
        return statement
      },
      async first<T>() {
        return (db.prepare(sql).get(...values as never[]) as T | undefined) ?? null
      },
      async all<T>() {
        return { results: db.prepare(sql).all(...values as never[]) as T[] }
      },
      async run() {
        const result = db.prepare(sql).run(...values as never[])
        return { success: true, meta: { changes: Number(result.changes) } }
      },
      execute() {
        return db.prepare(sql).run(...values as never[])
      },
    }
    return statement
  }

  return {
    prepare,
    async batch(statements: Array<{ execute(): unknown }>) {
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
  } as unknown as D1Database
}

export function ensureTrxHpTestSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS hasit_hp_wallets (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      balance_hp INTEGER NOT NULL DEFAULT 0,
      operation_guard TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS hasit_hp_ledger (
      id TEXT PRIMARY KEY,
      wallet_id TEXT NOT NULL,
      delta INTEGER NOT NULL,
      reason TEXT NOT NULL,
      ref TEXT,
      meta TEXT,
      applied_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_hp_ledger_ref
      ON hasit_hp_ledger(ref) WHERE ref IS NOT NULL;
  `)
}

export function createTrxTestDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  for (const file of ['010_trx_faucet.sql', '011_trx_streaks.sql', '022_trx_private_referrals.sql']) {
    db.exec(readFileSync(new URL(`../../migrations/${file}`, import.meta.url), 'utf8'))
  }
  ensureTrxHpTestSchema(db)
  return db
}
