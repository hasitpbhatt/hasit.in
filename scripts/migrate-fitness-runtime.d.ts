export type FitnessSchema = Record<string, unknown>

export const FITNESS_COMPAT_COLUMNS: Record<string, Array<[string, string]>>
export const FITNESS_REQUIRED_COLUMNS: Record<string, string[]>

export function buildCompatibilityStatements(schema: FitnessSchema): string[]
export function buildMigrationFileContents(schema: FitnessSchema, migration: string): string
export function canBackfillStandaloneGoals(columns: Array<string | { name: string; type: string } | Record<string, unknown>>): boolean
export function buildGoalBackfillStatement(columns: Array<string | { name: string; type: string } | Record<string, unknown>>): string | null
export function buildLegacyProfileCompletionStatement(schema: FitnessSchema): string | null
export function parseWranglerRows(output: string): Array<Record<string, unknown>>
export function assertRequiredColumns(schema: FitnessSchema): void
export function buildLogDuplicateCheckSql(): string
export function buildFitnessTokenDuplicateCheckSql(): string
export function buildFitnessPersonalLabelCollisionCheckSql(): string
export function hasUserLabelUniqueIndex(indexes: Array<{ unique: unknown; columns: unknown[] }>): boolean
