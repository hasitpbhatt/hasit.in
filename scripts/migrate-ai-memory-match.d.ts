export const MEMORY_COLUMNS: Array<[string, string]>
export function buildMemoryStatements(existingColumns: Array<string | unknown>): string[]
export function parseWranglerRows(output: string): Array<Record<string, unknown>>
