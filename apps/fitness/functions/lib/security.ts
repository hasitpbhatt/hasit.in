import type { Context, Next } from 'hono'

export async function securityHeaders(c: Context, next: Next): Promise<void> {
  await next()
  c.header('Cache-Control', 'private, no-store')
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'")
  c.header('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()')
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('X-Frame-Options', 'DENY')
}
