import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

/**
 * One rule: application code never talks to a model vendor directly.
 *
 * Every first-party call goes through `src/lib/ai/client.ts`, which dispatches
 * to the in-process `ai.hasit.in/v1` gateway. The gateway's own provider layer
 * (`apps/freellm/functions/`) is the only place allowed to hold a provider
 * endpoint or a provider key.
 */

const root = path.resolve(import.meta.dirname, '..')

/** Gateway implementation, generated types, and the provider directory UI. */
const ALLOWED_PREFIXES = [
  'apps/freellm/functions/',
  'apps/freellm/src/data/',
  'apps/freellm/worker-configuration.d.ts',
]

const SCAN_ROOTS = ['src', 'apps']

const FORBIDDEN = [
  /MISTRAL_API_KEY/,
  /GEMINI_API_KEY/,
  /OPENAI_API_KEY/,
  /ANTHROPIC_API_KEY/,
  /https:\/\/api\.openai\.com/,
  /https:\/\/api\.anthropic\.com/,
  /https:\/\/generativelanguage\.googleapis\.com/,
  /https:\/\/api\.mistral\.ai/,
  /https:\/\/api\.groq\.com/,
  /https:\/\/api\.deepseek\.com/,
]

const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'build-test') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'tests' || entry.name === '__tests__') continue
      out.push(...walk(full))
    } else if (SOURCE_FILE.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

test('no application code calls a model vendor directly', () => {
  const offenders: string[] = []

  for (const rootName of SCAN_ROOTS) {
    for (const file of walk(path.join(root, rootName))) {
      const relative = path.relative(root, file).split(path.sep).join('/')
      if (ALLOWED_PREFIXES.some((prefix) => relative.startsWith(prefix))) continue
      const source = readFileSync(file, 'utf8')
      for (const pattern of FORBIDDEN) {
        if (pattern.test(source)) {
          offenders.push(`${relative} matches ${pattern}`)
          break
        }
      }
    }
  }

  assert.deepEqual(offenders, [], `direct provider access found:\n${offenders.join('\n')}`)
})

test('the shared client is the only chat-completions caller outside the gateway', () => {
  const callers: string[] = []
  // The gateway UI documents the wire path; it does not call it.
  const documentation = ['apps/freellm/src/']

  for (const rootName of SCAN_ROOTS) {
    for (const file of walk(path.join(root, rootName))) {
      const relative = path.relative(root, file).split(path.sep).join('/')
      if (relative === 'src/lib/ai/client.ts') continue
      if (ALLOWED_PREFIXES.some((prefix) => relative.startsWith(prefix))) continue
      if (documentation.some((prefix) => relative.startsWith(prefix))) continue
      const source = readFileSync(file, 'utf8')
      if (/\/chat\/completions/.test(source)) callers.push(relative)
    }
  }

  // Quizify's browser transport posts to the Worker's own `/api/chat`.
  assert.deepEqual(callers, [])
})
