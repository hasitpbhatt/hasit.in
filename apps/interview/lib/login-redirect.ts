const DEFAULT_NEXT_PATH = '/prep'
export const PENDING_NEXT_KEY = 'interview:auth:next'

type StorageLike = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/**
 * Only allow same-origin relative application paths (single leading `/`,
 * no protocol-relative `//`, no backslashes, no control characters, and never
 * back into `/login` to avoid redirect loops).
 */
export function validateNextPath(raw: string | null | undefined): string {
  if (!raw) return DEFAULT_NEXT_PATH
  const value = raw.trim()
  if (!value.startsWith('/') || value.startsWith('//')) return DEFAULT_NEXT_PATH
  if (value.includes('\\') || /[\u0000-\u001f\u007f]/.test(value)) return DEFAULT_NEXT_PATH
  if (value === '/login' || value.startsWith('/login?') || value.startsWith('/login/')) {
    return DEFAULT_NEXT_PATH
  }
  return value
}

/** Builds a `/login?next=...` URL preserving the interrupted path, query, and hash. */
export function loginHref(pathname: string, search = '', hash = ''): string {
  const target = validateNextPath(`${pathname}${search}${hash}`)
  if (target === DEFAULT_NEXT_PATH) return `/login?next=${encodeURIComponent(DEFAULT_NEXT_PATH)}`
  return `/login?next=${encodeURIComponent(target)}`
}

/** Persist the validated destination across the external auth.hasit.in OAuth round-trip. */
export function savePendingNextPath(
  storage: Pick<StorageLike, 'setItem' | 'removeItem'> | null | undefined,
  raw: string | null | undefined,
): string {
  const target = validateNextPath(raw)
  try {
    if (target === DEFAULT_NEXT_PATH) storage?.removeItem(PENDING_NEXT_KEY)
    else storage?.setItem(PENDING_NEXT_KEY, target)
  } catch {
    // Storage may be blocked; fall back to /prep.
  }
  return target
}

/** Read and clear the saved post-login destination, preferring an explicit valid query param. */
export function consumePendingNextPath(
  storage: Pick<StorageLike, 'getItem' | 'removeItem'> | null | undefined,
  queryNext?: string | null,
): string {
  let stored: string | null = null
  try {
    stored = storage?.getItem(PENDING_NEXT_KEY) ?? null
    storage?.removeItem(PENDING_NEXT_KEY)
  } catch {
    // Storage may be blocked.
  }
  if (queryNext) return validateNextPath(queryNext)
  return validateNextPath(stored)
}
