// Input validation for auth + admin surfaces. Returns null when valid,
// or a human-readable reason (which doubles as the error message).

// The SSRF host classifier is shared with the apps that proxy user URLs
// (validator, Quizify, Interview); keep one implementation of the blocklist.
import { isPrivateHost } from '../../../../src/lib/outbound.ts'
export { isPrivateHost } from '../../../../src/lib/outbound.ts'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const USERNAME_RE = /^[a-z0-9_]{3,24}$/

// Domains commonly used for throwaway signups — blocked to keep the
// no-upfront-tokens economy from being farmed.
const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  '10minutemail.com',
  'guerrillamail.com',
  'tempmail.com',
  'throwaway.email',
  'yopmail.com',
  'trashmail.com',
  'getnada.com',
  'maildrop.cc',
  'dispostable.com',
  'fakeinbox.com',
  'sharklasers.com',
])

export function validateEmail(email: unknown): string | null {
  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) return 'Enter a valid email address.'
  const domain = email.trim().toLowerCase().split('@')[1]
  if (DISPOSABLE_DOMAINS.has(domain)) return 'Disposable email domains are not allowed.'
  if (email.length > 254) return 'Email is too long.'
  return null
}

export function validateUsername(username: unknown): string | null {
  if (typeof username !== 'string') return 'Username is required.'
  const value = username.trim().toLowerCase()
  if (!USERNAME_RE.test(value)) {
    return 'Username must be 3–24 characters: lowercase letters, numbers, underscores.'
  }
  return null
}

export function validatePassword(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password must be at least 8 characters.'
  }
  if (password.length > 200) return 'Password is too long.'
  return null
}

/** Normalizes to the canonical stored form (lowercased/trimmed). */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase()
}

/** "Poolside Laguna" -> "poolside-laguna" (collapses runs, strips unsafe chars). */
export function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

/** Absolute http(s) URL. https required outside local development. */
export function validateBaseUrl(baseUrl: unknown, allowHttp: boolean): string | null {
  if (typeof baseUrl !== 'string' || baseUrl.trim() === '') return 'Base URL is required.'
  let parsed: URL
  try {
    parsed = new URL(baseUrl.trim())
  } catch {
    return 'Base URL must be an absolute URL (e.g. https://api.example.com/v1).'
  }
  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    return 'Base URL must use https.'
  }
  // SSRF guard: the base URL is fetched server-side (probe + chat proxy) with
  // the caller/admin-supplied bearer. Reject hosts that resolve to loopback,
  // private, link-local, or metadata space. Skipped when http is allowed (dev)
  // so local Ollama/vLLM endpoints keep working during development.
  if (!allowHttp && isPrivateHost(parsed.hostname)) {
    return 'Base URL must not point at a private or internal address.'
  }
  return null
}

// ---------------------------------------------------------------- SSRF guard

/**
 * Fetch-time guard: re-checks a stored/configured base URL against the SSRF
 * blocklist immediately before the server fetches it. Config-time validation
 * (validateBaseUrl) is the first line; this closes the gap where a URL was
 * stored before the guard existed, or slipped in through another write path.
 *
 * Throws with a human-readable reason when the URL is disallowed. Callers
 * (ping.ts, providers.ts) surface the message as a 400/502 rather than fetch.
 */
export function assertSafeBaseUrl(rawUrl: string): void {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error('Base URL is not a valid absolute URL.')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Base URL must use http(s).')
  }
  if (isPrivateHost(parsed.hostname)) {
    throw new Error('Base URL points at a private or internal address.')
  }
}

export function validateUpstreamModel(model: unknown): string | null {
  if (typeof model !== 'string' || model.trim() === '') return 'Upstream model name is required.'
  if (model.length > 120) return 'Upstream model name is too long.'
  return null
}

export function validateBearer(key: unknown): string | null {
  if (typeof key !== 'string' || key.trim() === '') return 'Bearer key is required.'
  if (key.length > 500) return 'Bearer key is too long.'
  return null
}

const CAPABILITY_RE = /^[a-z0-9-]{2,24}$/

export function validateCapabilities(capabilities: unknown): string | null {
  if (capabilities === undefined) return null
  if (!Array.isArray(capabilities)) return 'Capabilities must be an array of tags.'
  if (capabilities.length > 8) return 'At most 8 capability tags.'
  for (const tag of capabilities) {
    if (typeof tag !== 'string' || !CAPABILITY_RE.test(tag)) {
      return 'Capability tags must be 2–24 chars: lowercase letters, numbers, hyphens.'
    }
  }
  return null
}

/** 8-char referral code from an unambiguous alphabet. */
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
const CODE_ALPHABET_SIZE = CODE_ALPHABET.length
// 256 % CODE_ALPHABET_SIZE !== 0, so a naive `byte % size` maps the first few
// characters more often than the rest. Rejection sampling drops the tail of
// the byte range so every character is exactly equiprobable.
const CODE_MAX_UNBIASED = Math.floor(256 / CODE_ALPHABET_SIZE) * CODE_ALPHABET_SIZE

export function generateReferralCode(): string {
  let code = ''
  while (code.length < 8) {
    const bytes = crypto.getRandomValues(new Uint8Array(8))
    for (const byte of bytes) {
      if (byte >= CODE_MAX_UNBIASED) continue // reject the biased tail
      code += CODE_ALPHABET[byte % CODE_ALPHABET_SIZE]
      if (code.length === 8) break
    }
  }
  return code
}
