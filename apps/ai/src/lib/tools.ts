// Browser-side tool registry for the Chat UI.
//
// Tools run only in the visitor's browser, with arguments validated by Zod
// before execution. Every schema below is also the source of the JSON Schema
// sent to the gateway, so the model and the executor can never drift apart.
// There is deliberately no arbitrary-code or network-access tool here.

import { z } from 'zod'

export type ClientToolDefinition = {
  type: 'function'
  function: {
    name: string
    description?: string
    parameters: Record<string, unknown>
    strict?: boolean
  }
}

export type ClientTool = {
  definition: ClientToolDefinition
  execute: (args: unknown) => Promise<string>
}

/** Keep tool output small: it is sent back to the model on the next turn. */
export const MAX_CLIENT_TOOL_OUTPUT_CHARS = 8_000

function defineTool<S extends z.ZodObject<z.ZodRawShape>>(config: {
  name: string
  description: string
  schema: S
  run: (args: z.infer<S>) => string | Promise<string>
}): ClientTool {
  const jsonSchema = z.toJSONSchema(config.schema, { io: 'input' }) as Record<string, unknown>
  delete jsonSchema.$schema
  return {
    definition: {
      type: 'function',
      function: {
        name: config.name,
        description: config.description,
        parameters: jsonSchema,
      },
    },
    execute: async (args: unknown) => {
      const parsed = config.schema.safeParse(args ?? {})
      if (!parsed.success) {
        const issues = parsed.error.issues
          .map((issue) => `${issue.path.length > 0 ? issue.path.join('.') : 'arguments'}: ${issue.message}`)
          .join('; ')
        throw new Error(`Invalid arguments: ${issues}`)
      }
      const output = await config.run(parsed.data)
      return output.length > MAX_CLIENT_TOOL_OUTPUT_CHARS
        ? `${output.slice(0, MAX_CLIENT_TOOL_OUTPUT_CHARS)}…`
        : output
    },
  }
}

function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

const getCurrentTime = defineTool({
  name: 'get_current_time',
  description: 'Get the current date and time, optionally in a specific IANA timezone.',
  schema: z.object({
    timezone: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe('IANA timezone such as "UTC" or "America/New_York". Defaults to the browser timezone.'),
  }),
  run: ({ timezone }) => {
    const now = new Date()
    let timeZone = timezone
    if (timeZone) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone })
      } catch {
        throw new Error(`Unknown timezone "${timeZone}". Use an IANA timezone like "UTC" or "Europe/London".`)
      }
    } else {
      timeZone = localTimeZone()
    }
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone,
      dateStyle: 'full',
      timeStyle: 'long',
    }).format(now)
    return JSON.stringify({ iso: now.toISOString(), timezone: timeZone, formatted })
  },
})

const getCurrentPage = defineTool({
  name: 'get_current_page',
  description: 'Get the current page origin, path, and title. Useful when the user refers to "this page".',
  schema: z.object({}),
  run: () => {
    if (typeof window === 'undefined') {
      return JSON.stringify({ origin: '', pathname: '', title: '' })
    }
    return JSON.stringify({
      origin: window.location.origin,
      pathname: window.location.pathname,
      title: typeof document !== 'undefined' ? document.title : '',
    })
  },
})

const CLIENT_TOOLS: ClientTool[] = [getCurrentTime, getCurrentPage]

export function getClientToolDefinitions(): ClientToolDefinition[] {
  return CLIENT_TOOLS.map((tool) => tool.definition)
}

export type ToolExecutionResult = {
  ok: boolean
  name: string
  output: string
}

export function parseToolArguments(
  argumentsText: string,
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (argumentsText.trim().length === 0) return { ok: true, value: {} }
  try {
    const value: unknown = JSON.parse(argumentsText)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { ok: false, error: 'Tool arguments must be a JSON object.' }
    }
    return { ok: true, value: value as Record<string, unknown> }
  } catch {
    return { ok: false, error: 'Tool arguments were not valid JSON.' }
  }
}

export async function executeClientTool(name: string, argumentsText: string): Promise<ToolExecutionResult> {
  const tool = CLIENT_TOOLS.find((candidate) => candidate.definition.function.name === name)
  if (!tool) {
    return { ok: false, name, output: JSON.stringify({ error: `Unknown tool "${name}".` }) }
  }
  const parsed = parseToolArguments(argumentsText)
  if (parsed.ok === false) {
    return { ok: false, name, output: JSON.stringify({ error: parsed.error }) }
  }
  try {
    const output = await tool.execute(parsed.value)
    return { ok: true, name, output }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Tool execution failed.'
    return { ok: false, name, output: JSON.stringify({ error: message }) }
  }
}

export type ClientToolCall = {
  id: string
  function: { name: string; arguments: string }
}

export type ClientToolRunResult = {
  id: string
  name: string
  arguments: string
  status: 'done' | 'error'
  output: string
}

/**
 * Runs a batch of tool calls sequentially (never concurrently), reporting each
 * result as it finishes. `shouldStop` is checked before every call so an
 * aborted request stops promptly.
 */
export async function runClientToolCalls(
  calls: readonly ClientToolCall[],
  options: {
    shouldStop?: () => boolean
    onResult?: (result: ClientToolRunResult) => void
  } = {},
): Promise<ClientToolRunResult[]> {
  const results: ClientToolRunResult[] = []
  for (const call of calls) {
    if (options.shouldStop?.()) break
    const execution = await executeClientTool(call.function.name, call.function.arguments)
    const result: ClientToolRunResult = {
      id: call.id,
      name: call.function.name,
      arguments: call.function.arguments,
      status: execution.ok ? 'done' : 'error',
      output: execution.output,
    }
    results.push(result)
    options.onResult?.(result)
  }
  return results
}
