import bcrypt from 'bcryptjs'

const COOKIE_NAME = 'session'
const SESSION_DAYS = 30

function getSecret(): string {
  // Pages env vars are available via process.env in edge (next-on-pages) and via .dev.vars locally
  return (typeof process !== 'undefined' ? (process.env.AUTH_SECRET as string) : undefined) || 'dev-secret-change-me'
}

// --- base64url helpers (edge compatible, no Buffer) ---
function toBase64Url(str: string): string {
  // btoa works with binary strings; TextEncoder not needed for ASCII payload (our payload is ASCII)
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}
function fromBase64Url(b64url: string): string {
  let b64 = b64url.replace(/-/g, '+').replace(/_/g, '/')
  while (b64.length % 4) b64 += '='
  return atob(b64)
}
async function hmacHex(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  return Array.from(new Uint8Array(sigBuf)).map(b => b.toString(16).padStart(2, '0')).join('')
}

export async function signSession(userId: string, username: string): Promise<string> {
  const secret = getSecret()
  const exp = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000
  const payload = `${userId}|${username}|${exp}`
  const sig = await hmacHex(payload, secret)
  const token = toBase64Url(`${payload}|${sig}`)
  return token
}

export async function verifySession(token: string | undefined | null): Promise<{ userId: string; username: string } | null> {
  if (!token) return null
  try {
    const secret = getSecret()
    const decoded = fromBase64Url(token)
    const parts = decoded.split('|')
    if (parts.length !== 4) return null
    const [userId, username, expStr, sig] = parts
    const exp = Number(expStr)
    if (!exp || Date.now() > exp) return null
    const payload = `${userId}|${username}|${exp}`
    const expected = await hmacHex(payload, secret)
    if (sig !== expected) return null
    if (username !== 'hasit' && username !== 'monika') return null
    return { userId, username }
  } catch { return null }
}

export async function getSessionFromRequest(req: Request): Promise<{ userId: string; username: string } | null> {
  const cookie = req.headers.get('cookie') || ''
  const match = cookie.split(';').map(s => s.trim()).find(c => c.startsWith(COOKIE_NAME + '='))
  if (!match) return null
  const token = decodeURIComponent(match.split('=').slice(1).join('='))
  return verifySession(token)
}

export function createSessionCookie(token: string): string {
  const isProd = typeof process !== 'undefined' ? process.env.NODE_ENV === 'production' : false
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 24 * 60 * 60}${isProd ? '; Secure' : ''}`
}

export function clearSessionCookie(): string {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
}

async function getD1(): Promise<any | null> {
  // Try OpenNext Cloudflare context (kept for compat, not required on Pages; webpackIgnore avoids build warning when package not installed)
  try {
    const mod: any = await import(/* webpackIgnore: true */ '@opennextjs/cloudflare').catch(() => null)
    if (mod?.getCloudflareContext) {
      const ctx = mod.getCloudflareContext()
      if (ctx?.env?.DB) return ctx.env.DB
    }
  } catch {}
  // Fallback to globalThis injected by Pages (some runtimes)
  try {
    const ctx: any = (globalThis as any).__cloudflare_context || null
    if (ctx?.env?.DB) return ctx.env.DB
  } catch {}
  // Fallback to process.env.DB (wrangler local)
  try {
    const db = (typeof process !== 'undefined' ? (process as any).env?.DB : null) || (process as any).DB
    if (db) return db
  } catch {}
  return null
}

export async function verifyPassword(username: string, password: string): Promise<{ userId: string; username: string } | null> {
  const u = username.toLowerCase().trim()
  if (u !== 'hasit' && u !== 'monika') return null
  // Try D1 first
  try {
    const db = await getD1()
    if (db) {
      const row: any = await db.prepare('SELECT id, username, password_hash FROM interview_users WHERE username = ?').bind(u).first()
      if (row && row.password_hash) {
        const ok = await bcrypt.compare(password, row.password_hash)
        if (ok) return { userId: String(row.id), username: row.username }
      }
      return null
    }
  } catch {}
  // Fallback to env hashes for local Next dev (hashes are private, never committed)
  const hash = typeof process !== 'undefined' ? (u === 'hasit' ? (process.env.AUTH_HASIT_HASH as string) : (process.env.AUTH_MONIKA_HASH as string)) : undefined
  if (!hash) return null
  const ok = await bcrypt.compare(password, hash)
  if (ok) return { userId: u === 'hasit' ? 'u_hasit' : 'u_monika', username: u }
  return null
}

// Simple in-memory rate limiter for LLM routes (per IP, per minute)
const rateMap = new Map<string, { count: number; reset: number }>()
export function checkRateLimit(req: Request, limit = 20, windowMs = 60_000): boolean {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown'
  const now = Date.now()
  const entry = rateMap.get(ip)
  if (!entry || now > entry.reset) {
    rateMap.set(ip, { count: 1, reset: now + windowMs })
    return true
  }
  if (entry.count >= limit) return false
  entry.count++
  return true
}
