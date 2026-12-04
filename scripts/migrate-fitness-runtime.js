#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { readFileSync, rmSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MIGRATION_FILE = path.join(ROOT, 'migrations', '015_fitness_runtime.sql')

// These are columns added after the original standalone Fitness tables were
// created. Every new metric is nullable; existing profiles are marked as past
// onboarding separately to preserve the old standalone migration's behavior.
export const FITNESS_COMPAT_COLUMNS = {
  fitness_logs: [
    ['scan_data', 'TEXT'],
    ['protein_g', 'REAL'],
    ['carbs_g', 'REAL'],
    ['fat_g', 'REAL'],
  ],
  fitness_profiles: [
    ['onboarding_complete', 'INTEGER NOT NULL DEFAULT 0'],
    ['calorie_target', 'INTEGER'],
    ['protein_target_g', 'REAL'],
    ['carbs_target_g', 'REAL'],
    ['fat_target_g', 'REAL'],
    ['fiber_target_g', 'REAL'],
    ['water_target_ml', 'INTEGER'],
    ['exercise_target_min', 'INTEGER'],
    ['freellm_key_hash', 'TEXT'],
    ['freellm_key_updated_at', 'INTEGER'],
    ['goal_type', "TEXT CHECK (goal_type IS NULL OR goal_type IN ('lose', 'maintain', 'gain'))"],
    ['sex', "TEXT CHECK (sex IS NULL OR sex IN ('female', 'male'))"],
    ['birth_year', 'INTEGER'],
    ['height_cm', 'REAL'],
    ['weight_kg', 'REAL'],
    [
      'activity_level',
      "TEXT CHECK (activity_level IS NULL OR activity_level IN ('sedentary', 'light', 'moderate', 'active', 'athlete'))",
    ],
    ['staple_roti_count', 'INTEGER'],
    ['staple_rice_cups', 'REAL'],
    ['staple_other_g', 'INTEGER'],
    ['staple_other_label', 'TEXT'],
  ],
  fitness_session_fences: [
    ['deletion_id', 'TEXT'],
    ['deletion_expires_at', 'INTEGER'],
  ],
}

export const FITNESS_REQUIRED_COLUMNS = {
  fitness_logs: [
    'id',
    'user_id',
    'type',
    'recorded_at',
    'activity',
    'duration_min',
    'calories',
    'water_ml',
    'sets',
    'reps',
    'weight',
    'hours',
    'quality',
    'label',
    'value',
    'note',
    'created_at',
    'updated_at',
  ],
  fitness_profiles: ['user_id', 'timezone', 'timezone_source', 'created_at', 'updated_at'],
}

const STANDALONE_GOAL_COLUMNS = [
  'id',
  'user_id',
  'type',
  'target',
  'current',
  'period',
  'updated_at',
  'created_at',
]

function quoteIdentifier(identifier) {
  return `"${identifier.replaceAll('"', '""')}"`
}

export function buildCompatibilityStatements(schema) {
  const statements = []
  for (const [table, columns] of Object.entries(FITNESS_COMPAT_COLUMNS)) {
    const tableColumns = schema[table]
    if (!Array.isArray(tableColumns) || tableColumns.length === 0) continue
    const existing = new Set(tableColumns)
    for (const [name, definition] of columns) {
      if (!existing.has(name)) {
        statements.push(`ALTER TABLE ${quoteIdentifier(table)} ADD COLUMN ${quoteIdentifier(name)} ${definition}`)
      }
    }
  }
  return statements
}

export function buildMigrationFileContents(schema, migration) {
  const statements = buildCompatibilityStatements(schema)
  const profileCompletion = buildLegacyProfileCompletionStatement(schema)
  if (profileCompletion) statements.push(profileCompletion)
  statements.push(migration)
  const goalBackfill = buildGoalBackfillStatement(schema.fitness_goals_info ?? [])
  if (goalBackfill) statements.push(goalBackfill)
  statements.push(...buildGoalCompatibilityTriggers(schema))
  // Migration files and trigger bodies can already end in semicolons. Add a
  // separator only where a statement lacks one; D1 rejects empty statements.
  return statements
    .map((statement) => statement.trim())
    .filter(Boolean)
    .map((statement) => statement.endsWith(';') ? statement : `${statement};`)
    .join('\n')
}

export function buildGoalCompatibilityTriggers(schema) {
  const goalColumns = schema.fitness_goals_info ?? []
  const userIdType = goalColumns.find((column) => column.name === 'user_id')?.type?.toUpperCase()
  if (!canBackfillStandaloneGoals(goalColumns)
      || userIdType !== 'TEXT'
      || schema.fitness_goals_has_unique_id !== true) return []

  const syncColumns = `
    type = excluded.type,
    target = excluded.target,
    current = excluded.current,
    period = excluded.period,
    updated_at = excluded.updated_at,
    created_at = excluded.created_at`
  const runtimeFromLegacy = `
    INSERT INTO fitness_user_goals
      (id, user_id, type, target, current, period, updated_at, created_at)
    VALUES (CAST(NEW.id AS TEXT), CAST(NEW.user_id AS TEXT), NEW.type, NEW.target, NEW.current, NEW.period, NEW.updated_at, NEW.created_at)
    ON CONFLICT(id) DO UPDATE SET ${syncColumns}
    WHERE fitness_user_goals.user_id = excluded.user_id
      AND (fitness_user_goals.type IS NOT excluded.type
        OR fitness_user_goals.target IS NOT excluded.target
        OR fitness_user_goals.current IS NOT excluded.current
        OR fitness_user_goals.period IS NOT excluded.period
        OR fitness_user_goals.updated_at IS NOT excluded.updated_at
        OR fitness_user_goals.created_at IS NOT excluded.created_at);`

  // The old Pages version keeps writing fitness_goals during and after deploy;
  // the new Worker keeps writing fitness_user_goals. Bidirectional triggers
  // preserve both rollout visibility and a practical code rollback path.
  return [
    `CREATE TRIGGER IF NOT EXISTS fitness_goals_runtime_insert
      AFTER INSERT ON fitness_goals BEGIN ${runtimeFromLegacy} END`,
    `CREATE TRIGGER IF NOT EXISTS fitness_goals_runtime_update
      AFTER UPDATE ON fitness_goals BEGIN ${runtimeFromLegacy} END`,
    `CREATE TRIGGER IF NOT EXISTS fitness_goals_runtime_delete
      AFTER DELETE ON fitness_goals BEGIN
        DELETE FROM fitness_user_goals
        WHERE id = CAST(OLD.id AS TEXT) AND user_id = CAST(OLD.user_id AS TEXT);
      END`,
    `CREATE TRIGGER IF NOT EXISTS fitness_user_goals_legacy_insert
      AFTER INSERT ON fitness_user_goals BEGIN
        INSERT INTO fitness_goals
          (id, user_id, type, target, current, period, updated_at, created_at)
        VALUES (NEW.id, NEW.user_id, NEW.type, NEW.target, NEW.current, NEW.period, NEW.updated_at, NEW.created_at)
        ON CONFLICT(id) DO UPDATE SET ${syncColumns}
        WHERE fitness_goals.user_id = excluded.user_id
          AND (fitness_goals.type IS NOT excluded.type
            OR fitness_goals.target IS NOT excluded.target
            OR fitness_goals.current IS NOT excluded.current
            OR fitness_goals.period IS NOT excluded.period
            OR fitness_goals.updated_at IS NOT excluded.updated_at
            OR fitness_goals.created_at IS NOT excluded.created_at);
      END`,
    `CREATE TRIGGER IF NOT EXISTS fitness_user_goals_legacy_update
      AFTER UPDATE ON fitness_user_goals BEGIN
        INSERT INTO fitness_goals
          (id, user_id, type, target, current, period, updated_at, created_at)
        VALUES (NEW.id, NEW.user_id, NEW.type, NEW.target, NEW.current, NEW.period, NEW.updated_at, NEW.created_at)
        ON CONFLICT(id) DO UPDATE SET ${syncColumns}
        WHERE fitness_goals.user_id = excluded.user_id
          AND (fitness_goals.type IS NOT excluded.type
            OR fitness_goals.target IS NOT excluded.target
            OR fitness_goals.current IS NOT excluded.current
            OR fitness_goals.period IS NOT excluded.period
            OR fitness_goals.updated_at IS NOT excluded.updated_at
            OR fitness_goals.created_at IS NOT excluded.created_at);
      END`,
    `CREATE TRIGGER IF NOT EXISTS fitness_user_goals_legacy_delete
      AFTER DELETE ON fitness_user_goals BEGIN
        DELETE FROM fitness_goals WHERE id = OLD.id AND user_id = OLD.user_id;
      END`,
  ]
}

export function canBackfillStandaloneGoals(columns) {
  if (columns.length > 0 && typeof columns[0] === 'object') {
    const definitions = new Map(columns.map((column) => [column.name, String(column.type).toUpperCase()]))
    const expectedTypes = {
      id: 'TEXT',
      user_id: 'TEXT',
      type: 'TEXT',
      target: 'INTEGER',
      current: 'INTEGER',
      period: 'TEXT',
      updated_at: 'INTEGER',
      created_at: 'INTEGER',
    }
    return Object.entries(expectedTypes).every(([name, type]) => definitions.get(name) === type)
  }
  const existing = new Set(columns)
  return STANDALONE_GOAL_COLUMNS.every((column) => existing.has(column))
}

export function buildGoalBackfillStatement(columns) {
  if (!canBackfillStandaloneGoals(columns)) return null
  return `INSERT OR IGNORE INTO fitness_user_goals
    (id, user_id, type, target, current, period, updated_at, created_at)
    SELECT id, user_id, type, target, current, period, updated_at, created_at
    FROM fitness_goals
    WHERE user_id IN (SELECT id FROM freellm_users)`
}

export function buildLegacyProfileCompletionStatement(schema) {
  const columns = schema.fitness_profiles
  // The standalone Fitness profile table predates the Worker runtime goals
  // table, and all of its profiles were already onboarded. The goals table is
  // part of this migration transaction, so its absence also lets retries
  // repair a profile column left behind by an older, non-atomic attempt.
  return Array.isArray(columns) && columns.length > 0 && !hasTable(schema, 'fitness_user_goals')
    ? 'UPDATE fitness_profiles SET onboarding_complete = 1'
    : null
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

export function buildLogDuplicateCheckSql() {
  return `SELECT user_id, recorded_at, type, COUNT(*) AS count
    FROM fitness_logs
    WHERE activity IS NOT 'Welcome to fitness.hasit.in'
    GROUP BY user_id, recorded_at, type
    HAVING COUNT(*) > 1`
}

export function buildFitnessTokenDuplicateCheckSql() {
  return `SELECT t.user_id, COUNT(*) AS count
    FROM freellm_api_tokens AS t
    WHERE lower(trim(t.label, ' ' || char(9) || char(10) || char(11) || char(12) || char(13))) = 'fitness'
      AND EXISTS (
        SELECT 1 FROM fitness_profiles AS p
        WHERE p.user_id = t.user_id AND p.freellm_key_hash IS NOT NULL
      )
    GROUP BY t.user_id
    HAVING SUM(CASE WHEN EXISTS (
      SELECT 1 FROM fitness_profiles AS p
      WHERE p.user_id = t.user_id
        AND p.freellm_key_hash IS NOT NULL
        AND p.freellm_key_updated_at = t.created_at
    ) THEN 1 ELSE 0 END) > 1`
}

export function buildFitnessPersonalLabelCollisionCheckSql() {
  return `WITH candidates AS (
      SELECT id, user_id
      FROM freellm_api_tokens AS t
      WHERE lower(trim(t.label, ' ' || char(9) || char(10) || char(11) || char(12) || char(13))) = 'fitness'
        AND NOT EXISTS (
          SELECT 1 FROM fitness_profiles AS p
          WHERE p.user_id = t.user_id
            AND p.freellm_key_hash IS NOT NULL
            AND p.freellm_key_updated_at = t.created_at
        )
    )
    SELECT user_id FROM candidates GROUP BY user_id HAVING COUNT(*) > 1
    UNION
    SELECT candidates.user_id
    FROM candidates JOIN freellm_api_tokens AS existing
      ON existing.user_id = candidates.user_id
     AND existing.label = 'Fitness (personal)'
     AND existing.id != candidates.id`
}

export function hasUserLabelUniqueIndex(indexes) {
  return indexes.some((index) => {
    if (Number(index.unique) !== 1) return false
    const columns = (index.columns ?? []).map(String).sort()
    return columns.length === 2 && columns[0] === 'label' && columns[1] === 'user_id'
  })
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

function hasTable(schema, table) {
  const columns = schema[table]
  return Array.isArray(columns) && columns.length > 0
}

function readSchema(target) {
  const schema = {}
  for (const table of ['fitness_logs', 'fitness_profiles', 'fitness_goals', 'fitness_user_goals', 'fitness_session_revocations', 'fitness_session_fences', 'freellm_api_tokens']) {
    const rows = queryRows(`SELECT name, type FROM pragma_table_info('${table}') ORDER BY cid`, target)
    schema[table] = rows.length > 0 ? rows.map((row) => String(row.name)) : null
    if (table === 'fitness_goals') {
      schema.fitness_goals_info = rows.map((row) => ({ name: String(row.name), type: String(row.type) }))
    }
  }
  const tokenIndexes = queryRows(
    `SELECT name, "unique" AS is_unique FROM pragma_index_list('freellm_api_tokens') WHERE "unique" = 1`,
    target,
  )
  schema.fitness_api_token_user_label_unique = tokenIndexes.some((index) => {
    const indexName = String(index.name).replaceAll("'", "''")
    const columns = queryRows(`SELECT name FROM pragma_index_info('${indexName}') ORDER BY seqno`, target)
      .map((column) => String(column.name)).sort()
    return hasUserLabelUniqueIndex([{ unique: index.is_unique, columns }])
  })
  const goalIndexes = queryRows(
    `SELECT name FROM pragma_index_list('fitness_goals') WHERE "unique" = 1`,
    target,
  )
  schema.fitness_goals_has_unique_id = goalIndexes.some((index) => {
    const indexName = String(index.name).replaceAll("'", "''")
    const columns = queryRows(`SELECT name FROM pragma_index_info('${indexName}') ORDER BY seqno`, target)
      .map((column) => String(column.name))
    return columns.length === 1 && columns[0] === 'id'
  })
  return schema
}

export function assertRequiredColumns(schema) {
  for (const [table, required] of Object.entries(FITNESS_REQUIRED_COLUMNS)) {
    if (!hasTable(schema, table)) continue
    const existing = new Set(schema[table])
    const missing = required.filter((column) => !existing.has(column))
    if (missing.length > 0) {
      throw new Error(
        `Existing ${table} is not a recognized Fitness schema; missing required columns: ${missing.join(', ')}`,
      )
    }
  }
}

function assertNoDuplicates(schema, target) {
  if (hasTable(schema, 'fitness_logs')) {
    const duplicateLogs = queryRows(buildLogDuplicateCheckSql(), target)
    if (duplicateLogs.length > 0) {
      throw new Error('fitness_logs contains duplicate user/day/type rows; resolve them before the migration')
    }
  }

  const profileColumns = new Set(schema.fitness_profiles ?? [])
  const canIdentifyManagedFitnessTokens =
    hasTable(schema, 'fitness_profiles') &&
    profileColumns.has('freellm_key_hash') &&
    profileColumns.has('freellm_key_updated_at')
  if (canIdentifyManagedFitnessTokens) {
    const duplicateFitnessTokens = queryRows(buildFitnessTokenDuplicateCheckSql(), target)
    if (duplicateFitnessTokens.length > 0) {
      throw new Error('freellm_api_tokens contains multiple provisioned Fitness tokens for a user; resolve them before the migration')
    }
    if (schema.fitness_api_token_user_label_unique) {
      const personalLabelCollisions = queryRows(buildFitnessPersonalLabelCollisionCheckSql(), target)
      if (personalLabelCollisions.length > 0) {
        throw new Error('freellm_api_tokens contains Fitness personal labels that would collide during normalization; rename one token per affected user before the migration')
      }
    }
  }

  // The unique badge index is also part of the runtime contract. Refuse to
  // hide duplicate awards rather than deleting user history automatically.
  const badgeColumns = queryRows("SELECT name FROM pragma_table_info('user_badges')", target).map((row) => row.name)
  if (badgeColumns.includes('user_id') && badgeColumns.includes('badge_code')) {
    const duplicateBadges = queryRows(
      `SELECT user_id, badge_code, COUNT(*) AS count
       FROM user_badges GROUP BY user_id, badge_code HAVING COUNT(*) > 1`,
      target,
    )
    if (duplicateBadges.length > 0) {
      throw new Error('user_badges contains duplicate user/badge rows; resolve them before the migration')
    }
  }

  // The root goal table is an unrelated Fitness history table and may belong
  // to integer core_users ids. Mirror goals only for text IDs that belong to
  // the shared FreeLLM/Fitness account table to avoid affinity coercion or FK
  // failures for unrelated legacy rows.
  const goalColumns = schema.fitness_goals_info ?? []
  const goalUserIdType = goalColumns.find((column) => column.name === 'user_id')?.type?.toUpperCase()
  if (canBackfillStandaloneGoals(goalColumns)
      && goalUserIdType === 'TEXT'
      && schema.fitness_goals_has_unique_id === true) {
    const incompatibleGoals = queryRows(
      `SELECT g.id FROM fitness_goals AS g
       LEFT JOIN freellm_users AS u ON u.id = CAST(g.user_id AS TEXT)
       WHERE u.id IS NULL LIMIT 1`,
      target,
    )
    if (incompatibleGoals.length > 0) {
      throw new Error('fitness_goals contains users without matching freellm_users rows; resolve them before enabling runtime goal compatibility')
    }
  } else if (canBackfillStandaloneGoals(goalColumns)
      && goalUserIdType === 'TEXT'
      && hasTable(schema, 'fitness_goals')) {
    throw new Error('fitness_goals must have a unique id key before enabling runtime goal compatibility; add or repair the id uniqueness constraint first')
  }
}

function main() {
  const target = process.argv.includes('--remote') ? '--remote' : '--local'
  const schema = readSchema(target)
  assertRequiredColumns(schema)
  assertNoDuplicates(schema, target)
  const migration = buildMigrationFileContents(schema, readFileSync(MIGRATION_FILE, 'utf8'))
  const migrationDir = mkdtempSync(path.join(tmpdir(), 'fitness-runtime-migration-'))
  const migrationFile = path.join(migrationDir, 'migration.sql')
  // Wrangler's D1 file-import endpoint provides the transaction and explicitly
  // rejects transaction-control statements in the SQL uploaded to it.
  writeFileSync(migrationFile, migration)
  try {
  runWrangler(['d1', 'execute', 'hasit-in', target, '--file', migrationFile])
  } finally {
    rmSync(migrationDir, { recursive: true, force: true })
  }

  readSchema(target)
  console.log(`Fitness runtime migration and compatibility checks applied to ${target === '--remote' ? 'remote' : 'local'} D1.`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
