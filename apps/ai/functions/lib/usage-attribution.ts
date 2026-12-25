// Per-key / per-surface usage attribution helpers.
//
// Compatibility surfaces (`/v1/responses`, `/v1/messages`, `/v1/decisions`)
// dispatch in-process through `/v1/chat/completions`, so the inner route must
// know the real public surface. A per-isolate random nonce keeps external
// callers from selecting their own attribution with a guessed header.

import type { Context } from 'hono'
import type { Bindings, Variables } from './types'

export const USAGE_SURFACES = ['chat', 'responses', 'anthropic', 'decisions'] as const
export type UsageSurface = (typeof USAGE_SURFACES)[number]

export function parseUsageSurface(value: unknown): UsageSurface | null {
  return typeof value === 'string' && (USAGE_SURFACES as readonly string[]).includes(value)
    ? (value as UsageSurface)
    : null
}

const INTERNAL_SURFACE_HEADER = 'x-hasit-internal-surface'
const INTERNAL_SURFACE_TOKEN_HEADER = 'x-hasit-internal-surface-token'

// Lazily created inside request handling: Workers forbids generating random
// values in the global scope (Cloudflare error 10021).
let internalSurfaceToken: string | null = null

function getInternalSurfaceToken(): string {
  if (internalSurfaceToken === null) {
    internalSurfaceToken = crypto.randomUUID()
  }
  return internalSurfaceToken
}

export function internalSurfaceHeaders(surface: UsageSurface): Record<string, string> {
  return {
    [INTERNAL_SURFACE_HEADER]: surface,
    [INTERNAL_SURFACE_TOKEN_HEADER]: getInternalSurfaceToken(),
  }
}

export function surfaceForRequest(
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  fallback: UsageSurface = 'chat',
): UsageSurface {
  if (c.req.header(INTERNAL_SURFACE_TOKEN_HEADER) !== getInternalSurfaceToken()) return fallback
  return parseUsageSurface(c.req.header(INTERNAL_SURFACE_HEADER)) ?? fallback
}
