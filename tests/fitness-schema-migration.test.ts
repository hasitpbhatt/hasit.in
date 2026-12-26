import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import {
  buildCompatibilityStatements,
  buildMigrationFileContents,
  buildLegacyProfileCompletionStatement,
  buildGoalBackfillStatement,
  canBackfillStandaloneGoals,
  assertRequiredColumns,
  FITNESS_COMPAT_COLUMNS,
  FITNESS_REQUIRED_COLUMNS,
  parseWranglerRows,
  buildLogDuplicateCheckSql,
  buildFitnessTokenDuplicateCheckSql,
  buildFitnessPersonalLabelCollisionCheckSql,
  hasUserLabelUniqueIndex,
} from '../scripts/migrate-fitness-runtime.js'

const migrationRunnerSource = readFileSync(new URL('../scripts/migrate-fitness-runtime.js', import.meta.url), 'utf8')

const migration = readFileSync(new URL('../migrations/015_fitness_runtime.sql', import.meta.url), 'utf8')
const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8')

const FITNESS_TABLES = [
  'fitness_logs',
  'fitness_user_goals',
  'daily_streaks',
  'daily_checkins',
  'user_badges',
  'fitness_badges',
  'fitness_profiles',
  'fitness_session_revocations',
  'fitness_session_fences',
  'fitness_session_request_leases',
  'fitness_session_request_leases',
  'fitness_scan_usage',
  'fitness_scan_ledger',
  'fitness_habits',
  'fitness_measurements',
  'fitness_foods',
  'fitness_notifications',
  'fitness_notification_views',
  'fitness_coach_usage',
  'fitness_entitlements',
  'fitness_events',
  'fitness_preferences',
  'fitness_preference_updates',
  'fitness_body_profile',
  'fitness_leaderboard_preferences',
  'fitness_rate_limits',
  'fitness_reward_ledger',
  'fitness_reward_balances',
  'fitness_reward_config',
]
const SHARED_AUTH_TABLES = [
  'freellm_users',
  'freellm_auth_identities',
  'freellm_referrals',
  'freellm_api_tokens',
  'freellm_email_blocks',
]

test('direct Fitness runtime migration declares every table used by the Worker app', () => {
  for (const table of FITNESS_TABLES) {
    assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`), table)
  }
  for (const column of [
    'scan_data',
    'protein_g',
    'carbs_g',
    'fat_g',
    'onboarding_complete',
    'freellm_key_hash',
    'goal_type',
    'fiber_target_g',
    'staple_roti_count',
    'staple_rice_cups',
    'staple_other_g',
    'staple_other_label',
  ]) {
    assert.match(migration, new RegExp(`\\b${column}\\b`), column)
  }
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS idx_fitness_logs_user_date_type/)
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS idx_freellm_api_tokens_fitness_user/)
  assert.doesNotMatch(migration, /(?:DROP|ALTER)\s+(?:TABLE|INDEX).*fitness_goals/i)
})

test('direct Fitness runtime migration preserves unrelated root goals and can be replayed', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE freellm_users (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE freellm_api_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        label TEXT NOT NULL,
        token_prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        last_used_at INTEGER,
        created_at INTEGER NOT NULL,
        connection_id TEXT
      );
      CREATE TABLE fitness_profiles (
        user_id TEXT PRIMARY KEY,
        freellm_key_hash TEXT,
        freellm_key_updated_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE fitness_goals (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL,
        metric TEXT NOT NULL,
        target REAL NOT NULL,
        period_start INTEGER NOT NULL,
        period_end INTEGER NOT NULL,
        created_at INTEGER
      );
      INSERT INTO fitness_goals VALUES (7, 1, 'weekly_runs', 3, 0, 10, 5);
    `)

    db.prepare('INSERT INTO freellm_users (id, created_at, updated_at) VALUES (?, ?, ?)')
      .run('legacy-personal-user', 1, 1)
    db.prepare("INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, created_at) VALUES (?, ?, 'fitness', ?, ?, ?)")
      .run('legacy-personal-token', 'legacy-personal-user', 'fl_old…1234', 'legacy-hash', 1)
    db.prepare("INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, created_at) VALUES (?, ?, 'fitness', ?, ?, ?)")
      .run('legacy-personal-token-2', 'legacy-personal-user', 'fl_old…5678', 'legacy-hash-2', 2)
    db.prepare('INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('legacy-whitespace-token', 'legacy-personal-user', '\tFitness\n', 'fl_old…9012', 'legacy-hash-3', 3)
    db.prepare('INSERT INTO freellm_users (id, created_at, updated_at) VALUES (?, ?, ?)')
      .run('managed-fitness-user', 1, 1)
    db.prepare('INSERT INTO fitness_profiles (user_id, freellm_key_hash, freellm_key_updated_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run('managed-fitness-user', 'encrypted-managed-token', 3, 1, 3)
    db.prepare('INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('existing-managed-fitness-token', 'managed-fitness-user', '\tFitness\n', 'fl_man…6789', 'managed-hash', 3)

    db.exec(migration)
    db.exec(migration)

    const legacyPersonalToken = db.prepare('SELECT label, token_hash FROM freellm_api_tokens WHERE id = ?')
      .get('legacy-personal-token') as { label: string; token_hash: string }
    assert.equal(legacyPersonalToken.label, 'Fitness (personal)')
    assert.equal(legacyPersonalToken.token_hash, 'legacy-hash', 'existing personal API token remains valid')
    const secondLegacyToken = db.prepare('SELECT label, token_hash FROM freellm_api_tokens WHERE id = ?')
      .get('legacy-personal-token-2') as { label: string; token_hash: string }
    assert.equal(secondLegacyToken.label, 'Fitness (personal)')
    assert.equal(secondLegacyToken.token_hash, 'legacy-hash-2', 'all existing personal tokens remain valid')
    const whitespaceLegacyToken = db.prepare('SELECT label, token_hash FROM freellm_api_tokens WHERE id = ?')
      .get('legacy-whitespace-token') as { label: string; token_hash: string }
    assert.equal(whitespaceLegacyToken.label, 'Fitness (personal)', 'tabs and newlines around the reserved label are normalized')
    assert.equal(whitespaceLegacyToken.token_hash, 'legacy-hash-3')
    const existingManagedToken = db.prepare('SELECT label, token_hash FROM freellm_api_tokens WHERE id = ?')
      .get('existing-managed-fitness-token') as { label: string; token_hash: string }
    assert.equal(existingManagedToken.label, 'fitness', 'already-provisioned Fitness token keeps its managed label')
    assert.equal(existingManagedToken.token_hash, 'managed-hash')

    db.prepare("INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, created_at) VALUES (?, ?, 'fitness', ?, ?, ?)")
      .run('new-managed-fitness-token', 'legacy-personal-user', 'fl_new…5678', 'new-managed-hash', 3)

    db.prepare('INSERT INTO freellm_users (id, created_at, updated_at) VALUES (?, ?, ?)').run('user-1', 1, 1)
    db.prepare("INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, created_at) VALUES (?, ?, 'fitness', 'fl_one', 'hash-one', 1)")
      .run('token-1', 'user-1')
    assert.doesNotThrow(() => db.prepare("INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, created_at) VALUES (?, ?, 'other', 'fl_two', 'hash-two', 2)")
      .run('token-2', 'user-1'))
    assert.throws(() => db.prepare("INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, created_at) VALUES (?, ?, 'fitness', 'fl_three', 'hash-three', 3)")
      .run('token-3', 'user-1'), /UNIQUE constraint failed/)

    assert.deepEqual({ ...db.prepare('SELECT * FROM fitness_goals').get() }, {
      id: 7,
      user_id: 1,
      metric: 'weekly_runs',
      target: 3,
      period_start: 0,
      period_end: 10,
      created_at: 5,
    })
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'fitness_user_goals'").get()?.name, 'fitness_user_goals')
  } finally {
    db.close()
  }
})

test('migration upgrades existing Fitness tables and does not copy unrelated root goal rows', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE freellm_users (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE freellm_api_tokens (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL,
        token_prefix TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
        last_used_at INTEGER, created_at INTEGER NOT NULL, connection_id TEXT
      );
      CREATE TABLE fitness_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        type TEXT NOT NULL,
        recorded_at TEXT NOT NULL,
        activity TEXT,
        duration_min INTEGER,
        calories INTEGER,
        water_ml INTEGER,
        sets INTEGER,
        reps INTEGER,
        weight REAL,
        hours REAL,
        quality INTEGER,
        label TEXT,
        value TEXT,
        note TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE fitness_profiles (
        user_id TEXT PRIMARY KEY,
        timezone TEXT,
        timezone_source TEXT NOT NULL DEFAULT 'auto',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE fitness_goals (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL,
        metric TEXT NOT NULL,
        target REAL NOT NULL,
        period_start INTEGER NOT NULL,
        period_end INTEGER NOT NULL,
        created_at INTEGER
      );
    `)
    const rootSchema = {
      fitness_logs: [
        'id', 'user_id', 'type', 'recorded_at', 'activity', 'duration_min', 'calories', 'water_ml',
        'sets', 'reps', 'weight', 'hours', 'quality', 'label', 'value', 'note', 'created_at', 'updated_at',
      ],
      fitness_profiles: ['user_id', 'timezone', 'timezone_source', 'created_at', 'updated_at'],
      fitness_goals_info: [
        { name: 'id', type: 'INTEGER' },
        { name: 'user_id', type: 'INTEGER' },
        { name: 'metric', type: 'TEXT' },
        { name: 'target', type: 'REAL' },
        { name: 'period_start', type: 'INTEGER' },
        { name: 'period_end', type: 'INTEGER' },
        { name: 'created_at', type: 'INTEGER' },
      ],
    }
    assert.doesNotThrow(() => assertRequiredColumns(rootSchema))
    for (const statement of buildCompatibilityStatements(rootSchema)) db.exec(`${statement};`)
    const profileCompletion = buildLegacyProfileCompletionStatement(rootSchema)
    if (profileCompletion) db.exec(`${profileCompletion};`)
    db.exec(migration)
    const legacyColumns = db.prepare("SELECT name, type FROM pragma_table_info('fitness_goals') ORDER BY cid").all()
      .map((row) => ({ name: String(row.name), type: String(row.type) }))
    const rootGoalBackfill = buildGoalBackfillStatement(legacyColumns)
    if (rootGoalBackfill) db.exec(rootGoalBackfill)

    assert.deepEqual(db.prepare("SELECT name FROM pragma_table_info('fitness_logs')").all().map((row) => row.name), [
      'id', 'user_id', 'type', 'recorded_at', 'activity', 'duration_min', 'calories', 'water_ml',
      'sets', 'reps', 'weight', 'hours', 'quality', 'label', 'value', 'note', 'created_at', 'updated_at',
      'scan_data', 'protein_g', 'carbs_g', 'fat_g',
    ])
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM fitness_user_goals').get()?.count, 0)
    assert.equal(db.prepare("SELECT name FROM pragma_table_info('fitness_goals') WHERE name = 'period_start'").get()?.name, 'period_start')
  } finally {
    db.close()
  }
})

test('migration compatibility upgrade preserves standalone fitness data and goal rows', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE freellm_users (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO freellm_users VALUES ('user-1', 1, 2);
      CREATE TABLE freellm_api_tokens (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL,
        token_prefix TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
        last_used_at INTEGER, created_at INTEGER NOT NULL, connection_id TEXT
      );
      CREATE TABLE fitness_logs (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL,
        recorded_at TEXT NOT NULL, activity TEXT, duration_min INTEGER,
        calories INTEGER, water_ml INTEGER, sets INTEGER, reps INTEGER,
        weight REAL, hours REAL, quality INTEGER, label TEXT, value TEXT,
        note TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      INSERT INTO fitness_logs VALUES (
        'log-1', 'user-1', 'nutrition', '2026-12-03', 'lunch', NULL,
        500, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'my note', 10, 11
      );
      CREATE TABLE fitness_profiles (
        user_id TEXT PRIMARY KEY, timezone TEXT, timezone_source TEXT NOT NULL DEFAULT 'auto',
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      INSERT INTO fitness_profiles VALUES ('user-1', 'Asia/Kolkata', 'user', 10, 11);
      CREATE TABLE fitness_goals (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL,
        target INTEGER NOT NULL, current INTEGER NOT NULL DEFAULT 0,
        period TEXT NOT NULL DEFAULT 'day', updated_at INTEGER NOT NULL, created_at INTEGER NOT NULL
      );
      INSERT INTO fitness_goals VALUES ('goal-1', 'user-1', 'nutrition', 1800, 0, 'day', 11, 10);
    `)

    const schema = {
      fitness_logs: ['id', 'user_id', 'type', 'recorded_at', 'activity', 'duration_min', 'calories', 'water_ml', 'sets', 'reps', 'weight', 'hours', 'quality', 'label', 'value', 'note', 'created_at', 'updated_at'],
      fitness_profiles: ['user_id', 'timezone', 'timezone_source', 'created_at', 'updated_at'],
    }
    for (const statement of buildCompatibilityStatements(schema)) db.exec(`${statement};`)
    db.exec('UPDATE fitness_profiles SET onboarding_complete = 1;')
    db.exec(migration)

    const goalBackfill = buildGoalBackfillStatement([
      { name: 'id', type: 'TEXT' },
      { name: 'user_id', type: 'TEXT' },
      { name: 'type', type: 'TEXT' },
      { name: 'target', type: 'INTEGER' },
      { name: 'current', type: 'INTEGER' },
      { name: 'period', type: 'TEXT' },
      { name: 'updated_at', type: 'INTEGER' },
      { name: 'created_at', type: 'INTEGER' },
    ])
    assert.ok(goalBackfill)
    db.exec(`${goalBackfill};`)

    assert.equal(db.prepare('SELECT note FROM fitness_logs WHERE id = ?').get('log-1')?.note, 'my note')
    assert.equal(db.prepare('SELECT timezone FROM fitness_profiles WHERE user_id = ?').get('user-1')?.timezone, 'Asia/Kolkata')
    assert.equal(db.prepare('SELECT onboarding_complete FROM fitness_profiles WHERE user_id = ?').get('user-1')?.onboarding_complete, 1)
    assert.equal(db.prepare('SELECT id FROM fitness_user_goals WHERE id = ?').get('goal-1')?.id, 'goal-1')
  } finally {
    db.close()
  }
})

test('goal compatibility triggers mirror writes both ways through the old/new Worker rollout window', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE freellm_users (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      INSERT INTO freellm_users VALUES ('rollout-user', 1, 1);
      INSERT INTO freellm_users VALUES ('other-user', 1, 1);
      CREATE TABLE freellm_api_tokens (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL,
        token_prefix TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
        last_used_at INTEGER, created_at INTEGER NOT NULL
      );
      CREATE TABLE fitness_user_goals (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL,
        target INTEGER NOT NULL, current INTEGER NOT NULL DEFAULT 0,
        period TEXT NOT NULL DEFAULT 'day', updated_at INTEGER NOT NULL, created_at INTEGER NOT NULL
      );
      INSERT INTO fitness_user_goals VALUES ('shared-id', 'other-user', 'workout', 8, 0, 'week', 8, 7);
      CREATE TABLE fitness_goals (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL,
        target INTEGER NOT NULL, current INTEGER NOT NULL DEFAULT 0,
        period TEXT NOT NULL DEFAULT 'day', updated_at INTEGER NOT NULL, created_at INTEGER NOT NULL
      );
      INSERT INTO fitness_goals VALUES ('before', 'rollout-user', 'workout', 3, 0, 'day', 2, 1);
      INSERT INTO fitness_goals VALUES ('shared-id', 'rollout-user', 'workout', 2, 0, 'day', 8, 7);
    `)
    const schema = {
      fitness_goals_info: [
      { name: 'id', type: 'TEXT' }, { name: 'user_id', type: 'TEXT' },
        { name: 'type', type: 'TEXT' }, { name: 'target', type: 'INTEGER' },
        { name: 'current', type: 'INTEGER' }, { name: 'period', type: 'TEXT' },
        { name: 'updated_at', type: 'INTEGER' }, { name: 'created_at', type: 'INTEGER' },
      ],
      fitness_goals_has_unique_id: true,
    }
    db.exec(buildMigrationFileContents(schema, migration))

    // Old version writes the legacy table after migration: the new runtime view sees it.
    db.prepare('INSERT INTO fitness_goals VALUES (?, ?, ?, ?, 0, ?, ?, ?)')
      .run('during-window', 'rollout-user', 'nutrition', 1900, 'day', 4, 3)
    assert.equal(db.prepare('SELECT target FROM fitness_user_goals WHERE id = ?').get('during-window')?.target, 1900)

    // New version writes runtime goals; a rollback to the old version sees them.
    db.prepare(`INSERT INTO fitness_user_goals
      (id, user_id, type, target, current, period, updated_at, created_at)
      VALUES (?, ?, ?, ?, 0, ?, ?, ?)`)
      .run('new-version', 'rollout-user', 'workout', 5, 'week', 6, 5)
    assert.equal(db.prepare('SELECT target FROM fitness_goals WHERE id = ?').get('new-version')?.target, 5)

    // Updates and deletes also stay consistent without recursive trigger loops.
    db.prepare('UPDATE fitness_goals SET target = ?, updated_at = ? WHERE id = ?').run(2100, 7, 'during-window')
    assert.equal(db.prepare('SELECT target FROM fitness_user_goals WHERE id = ?').get('during-window')?.target, 2100)
    db.prepare('DELETE FROM fitness_user_goals WHERE id = ?').run('new-version')
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM fitness_goals WHERE id = ?').get('new-version')?.count, 0)

    // A legacy ID collision must not let one user's delete erase another
    // user's runtime goal when the compatibility trigger encounters it.
    db.prepare('DELETE FROM fitness_goals WHERE id = ? AND user_id = ?').run('shared-id', 'rollout-user')
    assert.equal(
      db.prepare('SELECT user_id FROM fitness_user_goals WHERE id = ?').get('shared-id')?.user_id,
      'other-user',
    )
  } finally {
    db.close()
  }
})

test('migration reports personal Fitness-label normalization collisions before changing rows', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE freellm_api_tokens (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL,
        token_prefix TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
        last_used_at INTEGER, created_at INTEGER NOT NULL,
        UNIQUE (user_id, label)
      );
      CREATE TABLE fitness_profiles (user_id TEXT, freellm_key_hash TEXT, freellm_key_updated_at INTEGER);
      INSERT INTO freellm_api_tokens VALUES
        ('legacy', 'user-1', 'fitness', 'a', 'hash-a', NULL, 1),
        ('already-renamed', 'user-1', 'Fitness (personal)', 'b', 'hash-b', NULL, 2);
    `)
    const collisions = db.prepare(buildFitnessPersonalLabelCollisionCheckSql()).all()
    assert.equal(collisions.length, 1)
    assert.equal(collisions[0]?.user_id, 'user-1')
    assert.throws(
      () => db.exec(`UPDATE freellm_api_tokens
        SET label = 'Fitness (personal)'
        WHERE lower(trim(label, ' ' || char(9) || char(10) || char(11) || char(12) || char(13))) = 'fitness'
          AND label <> 'Fitness (personal)'`),
      /UNIQUE constraint failed/,
      'the preflight must stop the full migration before this colliding rename is attempted',
    )
    assert.equal(db.prepare("SELECT label FROM freellm_api_tokens WHERE id = 'legacy'").get()?.label, 'fitness')
  } finally {
    db.close()
  }
})

test('token-label collision preflight only applies when the live schema enforces that uniqueness', () => {
  assert.equal(hasUserLabelUniqueIndex([{ unique: 1, columns: ['user_id', 'label'] }]), true)
  assert.equal(hasUserLabelUniqueIndex([{ unique: 1, columns: ['user_id', 'created_at'] }]), false)
  assert.equal(hasUserLabelUniqueIndex([{ unique: 0, columns: ['user_id', 'label'] }]), false)
})

test('compatibility upgrade only alters known tables and only backfills the standalone goal shape', () => {
  assert.deepEqual(Object.keys(FITNESS_REQUIRED_COLUMNS).sort(), ['fitness_logs', 'fitness_profiles'])
  assert.equal(buildCompatibilityStatements({}).length, 0)
  assert.equal(buildCompatibilityStatements({ fitness_profiles: ['id'] }).length, FITNESS_COMPAT_COLUMNS.fitness_profiles.length)
  const onboardingColumn = FITNESS_COMPAT_COLUMNS.fitness_profiles.find(([name]) => name === 'onboarding_complete')
  assert.match(onboardingColumn?.[1] ?? '', /DEFAULT 0/)
  assert.equal(buildLegacyProfileCompletionStatement({ fitness_profiles: ['user_id', 'onboarding_complete'] }), 'UPDATE fitness_profiles SET onboarding_complete = 1')
  assert.equal(buildLegacyProfileCompletionStatement({
    fitness_profiles: ['user_id', 'onboarding_complete'],
    fitness_user_goals: ['id'],
  }), null)
  assert.equal(canBackfillStandaloneGoals(['id', 'user_id', 'metric', 'target', 'period_start', 'period_end', 'created_at']), false)
  assert.equal(canBackfillStandaloneGoals([
    { name: 'id', type: 'INTEGER' },
    { name: 'user_id', type: 'INTEGER' },
    { name: 'type', type: 'TEXT' },
    { name: 'target', type: 'REAL' },
    { name: 'period_start', type: 'INTEGER' },
    { name: 'period_end', type: 'INTEGER' },
    { name: 'created_at', type: 'INTEGER' },
  ]), false)
  assert.equal(buildGoalBackfillStatement(['id', 'user_id', 'metric', 'target', 'period_start', 'period_end', 'created_at']), null)
})

test('legacy profile completion and runtime schema apply atomically so retries cannot reset onboarding', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE freellm_users (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE freellm_api_tokens (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL,
        token_prefix TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
        last_used_at INTEGER, created_at INTEGER NOT NULL, connection_id TEXT
      );
      CREATE TABLE fitness_goals (
        id TEXT PRIMARY KEY, user_id TEXT, type TEXT, target INTEGER, current INTEGER,
        period TEXT, updated_at INTEGER, created_at INTEGER
      );
      CREATE TABLE fitness_profiles (
        user_id TEXT PRIMARY KEY,
        timezone TEXT,
        timezone_source TEXT NOT NULL DEFAULT 'auto',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO fitness_profiles VALUES ('legacy-user', 'UTC', 'auto', 1, 2);
    `)
    const schema = {
      fitness_profiles: ['user_id', 'timezone', 'timezone_source', 'created_at', 'updated_at'],
      fitness_goals_info: [
        { name: 'id', type: 'TEXT' },
        { name: 'user_id', type: 'TEXT' },
        { name: 'type', type: 'TEXT' },
        { name: 'target', type: 'INTEGER' },
        { name: 'current', type: 'INTEGER' },
        { name: 'period', type: 'TEXT' },
        { name: 'updated_at', type: 'INTEGER' },
        { name: 'created_at', type: 'INTEGER' },
      ],
    }
    const migrationSql = buildMigrationFileContents(
      schema,
      `${migration}\nCREATE TABLE migration_applied (id INTEGER)`,
    )

    assert.throws(() => {
      try {
        db.exec(`BEGIN;\n${migrationSql}\nTHIS IS INVALID;\nCOMMIT;`)
      } catch (error) {
        db.exec('ROLLBACK;')
        throw error
      }
    })
    assert.equal(
      db.prepare("SELECT name FROM pragma_table_info('fitness_profiles') WHERE name = 'onboarding_complete'").get()?.name,
      undefined,
    )

    db.exec(`BEGIN;\n${migrationSql}\nCOMMIT;`)
    assert.equal(
      db.prepare('SELECT onboarding_complete FROM fitness_profiles WHERE user_id = ?').get('legacy-user')?.onboarding_complete,
      1,
    )
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'fitness_user_goals'").get()?.name, 'fitness_user_goals')
  } finally {
    db.close()
  }
})

test('migration runner relies on Wrangler file-import transaction and submits no explicit controls', () => {
  const writeMigration = migrationRunnerSource.match(/writeFileSync\(migrationFile, ([^\n]+)\)/)?.[1]
  assert.ok(writeMigration, 'migration runner should write the generated migration SQL')
  assert.match(writeMigration, /^migration$/)
  assert.doesNotMatch(writeMigration, /BEGIN|COMMIT|ROLLBACK/)
})

test('generated migration file does not include empty statements at statement boundaries', () => {
  const schema = {
    fitness_logs: null,
    fitness_profiles: null,
    fitness_goals: null,
    fitness_user_goals: null,
    fitness_session_revocations: null,
    fitness_session_fences: null,
    freellm_api_tokens: ['id', 'user_id', 'label'],
  }
  const generated = buildMigrationFileContents(schema, migration)

  assert.doesNotMatch(generated, /;\s*;/)
  assert.equal(generated.endsWith(';'), true)
})

test('Wrangler D1 JSON rows are parsed correctly for single and batch result shapes', () => {
  assert.deepEqual(parseWranglerRows(JSON.stringify([{ results: [{ name: 'id' }], success: true }])), [{ name: 'id' }])
  assert.deepEqual(parseWranglerRows(JSON.stringify({ results: [{ name: 'id' }], success: true })), [{ name: 'id' }])
})

test('legacy duplicate log check ignores welcome rows just like the partial unique index', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE fitness_logs (
        user_id TEXT, recorded_at TEXT, type TEXT, activity TEXT
      );
      INSERT INTO fitness_logs VALUES
        ('u1', '2026-12-03', 'custom', 'Welcome to fitness.hasit.in'),
        ('u1', '2026-12-03', 'custom', 'Welcome to fitness.hasit.in');
    `)
    assert.equal(db.prepare(buildLogDuplicateCheckSql()).all().length, 0)
    db.exec("INSERT INTO fitness_logs VALUES ('u1', '2026-12-03', 'custom', 'real activity')")
    assert.equal(db.prepare(buildLogDuplicateCheckSql()).all().length, 0)
    db.exec("INSERT INTO fitness_logs VALUES ('u1', '2026-12-03', 'custom', 'second real activity')")
    assert.equal(db.prepare(buildLogDuplicateCheckSql()).all().length, 1)
  } finally {
    db.close()
  }
})

test('Fitness API token preflight only rejects duplicate rows preserved as managed tokens', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE freellm_api_tokens (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL,
        token_hash TEXT NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE TABLE fitness_profiles (
        user_id TEXT PRIMARY KEY, freellm_key_hash TEXT, freellm_key_updated_at INTEGER
      );
      INSERT INTO freellm_api_tokens VALUES
        ('legacy-1', 'u1', 'fitness', 'legacy-hash-1', 1),
        ('legacy-2', 'u1', 'fitness', 'legacy-hash-2', 2),
        ('managed-1', 'u2', 'fitness', 'managed-hash-1', 3),
        ('managed-2', 'u2', '\tFitness\n', 'managed-hash-2', 3);
      INSERT INTO fitness_profiles VALUES ('u2', 'encrypted-managed-key', 3);
    `)

    const managedDuplicates = db.prepare(buildFitnessTokenDuplicateCheckSql()).all() as Array<{ user_id: string; count: number }>
    assert.equal(managedDuplicates.length, 1)
    assert.equal(managedDuplicates[0].user_id, 'u2')
    assert.equal(managedDuplicates[0].count, 2)
    db.exec("DELETE FROM freellm_api_tokens WHERE id = 'managed-2'")
    assert.equal(db.prepare(buildFitnessTokenDuplicateCheckSql()).all().length, 0)
  } finally {
    db.close()
  }
})

test('deploy schema gate checks the direct Fitness runtime tables', () => {
  for (const table of FITNESS_TABLES) {
    assert.match(workflow, new RegExp(`\\(SELECT 1 FROM ${table} LIMIT 0\\)`), table)
  }
  for (const table of SHARED_AUTH_TABLES) {
    assert.match(workflow, new RegExp(`\\(SELECT 1 FROM ${table} LIMIT 0\\)`), table)
  }
  assert.match(workflow, /--command[\s\S]*?"SELECT[\s\S]*?fitness_reward_config LIMIT 0\)/)
  assert.match(workflow, /\(SELECT 1 FROM freellm_responses_cache LIMIT 0\)/)
  assert.match(workflow, /INDEXED BY idx_freellm_api_tokens_fitness_user/)
  assert.match(workflow, /SELECT connection_id FROM freellm_api_tokens LIMIT 0/)
  assert.match(workflow, /SELECT deletion_id FROM fitness_session_fences LIMIT 0/)
  assert.match(workflow, /SELECT deletion_expires_at FROM fitness_session_fences LIMIT 0/)
  for (const column of [
    'scan_data',
    'protein_g',
    'carbs_g',
    'fat_g',
    'freellm_key_hash',
    'onboarding_complete',
    'calorie_target',
    'protein_target_g',
    'carbs_target_g',
    'fat_target_g',
    'fiber_target_g',
    'water_target_ml',
    'exercise_target_min',
    'freellm_key_updated_at',
    'goal_type',
    'sex',
    'birth_year',
    'height_cm',
    'weight_kg',
    'activity_level',
    'staple_roti_count',
    'staple_rice_cups',
    'staple_other_g',
    'staple_other_label',
  ]) {
    const table = ['scan_data', 'protein_g', 'carbs_g', 'fat_g'].includes(column)
      ? 'fitness_logs'
      : 'fitness_profiles'
    assert.match(workflow, new RegExp(`\\(SELECT ${column} FROM ${table} LIMIT 0\\)`), column)
  }
  assert.doesNotMatch(workflow, /LIMIT 0;\s*\(SELECT/)
})

test('deploy schema gate is valid as one read-only SQLite statement', () => {
  const command = workflow.match(/--command\s+"([\s\S]*?)"/)?.[1]
  assert.ok(command, 'deploy workflow must contain one quoted SQL command')

  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE freellm_users (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE freellm_auth_identities (id TEXT);
      CREATE TABLE freellm_referrals (id TEXT);
      CREATE TABLE freellm_api_tokens (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL,
        token_prefix TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
        last_used_at INTEGER, created_at INTEGER NOT NULL, connection_id TEXT
      );
      CREATE TABLE freellm_email_blocks (id TEXT);
      CREATE TABLE freellm_responses_cache (id TEXT);
      CREATE TABLE freellm_provider_attempts (id TEXT);
      CREATE TABLE freellm_usage_events (id TEXT);
      CREATE TABLE freellm_usage_attribution (request_id TEXT, token_id TEXT, surface TEXT);
      CREATE TABLE freellm_bonus_buckets (id TEXT);
      CREATE TABLE freellm_game_rounds (id TEXT, memory_first_index INTEGER, memory_matched_mask INTEGER NOT NULL DEFAULT 0);
    `)
    db.exec(`CREATE TABLE fitness_session_fences (
      user_id TEXT PRIMARY KEY, generation TEXT, deleting INTEGER NOT NULL DEFAULT 0,
      deleting_at INTEGER, deletion_id TEXT, deletion_expires_at INTEGER
    )`)
    db.exec(migration)
    assert.doesNotThrow(() => db.prepare(command).get())
  } finally {
    db.close()
  }
})

test('manual runtime migration inspects existing schema before mutation and is gated before deploy', () => {
  const inspectAt = migrationRunnerSource.indexOf('const schema = readSchema(target)')
  const migrateAt = migrationRunnerSource.indexOf("runWrangler(['d1', 'execute', 'hasit-in', target, '--file', migrationFile])")
  assert.ok(inspectAt >= 0 && migrateAt > inspectAt)
  assert.match(workflow, /node scripts\/migrate-fitness-runtime\.js --remote[\s\S]*?run_migrations/)
  assert.match(workflow, /deploy:\s*\n\s*needs:\s*migrate/)
  assert.match(workflow, /migrate:[\s\S]*?concurrency:[\s\S]*?group:\s*hasit-in-d1-schema-migrations/)
})
