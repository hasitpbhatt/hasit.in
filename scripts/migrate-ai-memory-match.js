#!/usr/bin/env node
// Idempotent migration for the server-owned Memory Match round state.
//
// `ALTER TABLE ... ADD COLUMN` is not re-runnable in SQLite/D1, so the deploy
// workflow checks pragma_table_info first and only adds the columns that are
// actually missing. The schema intent matches migrations/019_ai_memory_match_state.sql.

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const MEMORY_COLUMNS = [
  ['memory_first_index', 'INTEGER'],
  ['memory_matched_mask', 'INTEGER NOT NULL DEFAULT 0'],
]

export function buildMemoryStatements(existingColumns) {
  const existing = new Set(existingColumns.map(String))
  return MEMORY_COLUMNS
    .filter(([name]) => !existing.has(name))
    .map(([name, definition]) => `ALTER TABLE freellm_game_rounds ADD COLUMN ${name} ${definition}`)
}

export function parseWranglerRows(output) {
  const start = output.indexOf('{')
  const end = output.lastIndexOf('}')
  if (start < 0 || end < start) throw new Error('Wrangler returned no JSON query result')
  const payload = JSON.parse(output.slice(start, end + 1))
  if (Array.isArray(payload)) {
    return payload.flatMap((result) => (Array.isArray(result?.results) ? result.results : []))
  }
  if (Array.isArray(payload.results)) return payload.results
  if (Array.isArray(payload.result)) {
    return payload.result.flatMap((result) => (Array.isArray(result?.results) ? result.results : []))
  }
  return []
}

function runWrangler(args) {
  const result = spawnSync('npx', ['--no-install', 'wrangler', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.status !== 0) {
    throw new Error(`Wrangler command failed (${result.status}):\n${result.stderr || result.stdout}`)
  }
  return result.stdout
}

function queryRows(sql, target) {
  const output = runWrangler(['d1', 'execute', 'hasit-in', target, '--command', sql, '--json'])
  try {
    return parseWranglerRows(output)
  } catch (error) {
    throw new Error(`Wrangler returned invalid JSON for query: ${sql}`, { cause: error })
  }
}

function main() {
  const target = process.argv.includes('--remote') ? '--remote' : '--local'
  const rows = queryRows(
    "SELECT name FROM pragma_table_info('freellm_game_rounds') ORDER BY cid",
    target,
  )
  const statements = buildMemoryStatements(rows.map((row) => row.name))
  if (statements.length === 0) {
    console.log(`Memory Match schema already applied on ${target === '--remote' ? 'remote' : 'local'} D1.`)
    return
  }
  runWrangler(['d1', 'execute', 'hasit-in', target, '--command', statements.join('; ')])
  console.log(`Applied Memory Match schema to ${target === '--remote' ? 'remote' : 'local'} D1.`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
