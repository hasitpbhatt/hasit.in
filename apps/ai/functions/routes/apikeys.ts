// Personal API tokens — Bearer auth for the /v1 surface.
//
//   GET    /api/tokens        list the caller's tokens (prefix + usage only)
//   POST   /api/tokens        create one; the raw fl_… token is returned ONCE
//   DELETE /api/tokens/:id    revoke
//
// Tokens spend from the caller's credit balance (the same metering as the
// web chat), so creation is gated behind a verified email — the same
// anti-farming gate the earning surface uses.

import { Hono } from 'hono'
import { centralAuthMiddleware, getCentralUser } from '../lib/middleware'
import { newApiToken, newId, sha256Hex } from '../lib/crypto'
import { tokenCreationRateLimited } from '../lib/api-token-rate-limit'
import type { Bindings, Variables } from '../lib/types'

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()

const now = () => Date.now()

const VERIFIED_REQUIRED = {
  error: 'verification_required',
  message: 'Your Google account email must be verified before creating API tokens. Sign in again with a verified Google account.',
}

app.use('/api/tokens', centralAuthMiddleware)
app.use('/api/tokens/*', centralAuthMiddleware)

app.get('/api/tokens', async (c) => {
  const user = getCentralUser(c)
  const rows = await c.env.DB.prepare(
    'SELECT id, label, token_prefix, last_used_at, created_at FROM freellm_api_tokens WHERE user_id = ? ORDER BY created_at DESC',
  )
    .bind(user.id)
    .all<{ id: string; label: string; token_prefix: string; last_used_at: number | null; created_at: number }>()
  return c.json({ tokens: rows.results })
})

app.post('/api/tokens', centralAuthMiddleware, async (c) => {
  const user = getCentralUser(c)
  if (user.email_verified !== 1) {
    return c.json(VERIFIED_REQUIRED, 403)
  }
  if (await tokenCreationRateLimited(c.env.DB, user.id)) {
    return c.json({ error: 'rate_limited', message: 'Too many tokens created. Try again in an hour.' }, 429)
  }

  const body = await c.req.json<{ label?: unknown }>().catch(() => null)
  const label = typeof body?.label === 'string' ? body.label.trim() : ''
  if (label.length < 1 || label.length > 80) {
    return c.json({ error: 'invalid_input', message: 'A label (1–80 chars) is required.' }, 400)
  }
  if (label.toLowerCase() === 'fitness') {
    return c.json(
      { error: 'reserved_label', message: 'The label "fitness" is reserved for Fitness-managed tokens.' },
      400,
    )
  }

  const token = newApiToken()
  const id = newId()
  const prefix = `${token.slice(0, 6)}…${token.slice(-4)}`
  const timestamp = now()

  await c.env.DB.prepare(
    'INSERT INTO freellm_api_tokens (id, user_id, label, token_prefix, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(id, user.id, label, prefix, await sha256Hex(token), timestamp)
    .run()

  return c.json(
    {
      token, // shown once — we keep only the hash after this response
      record: { id, label, token_prefix: prefix, last_used_at: null, created_at: timestamp },
    },
    201,
  )
})

app.delete('/api/tokens/:id', centralAuthMiddleware, async (c) => {
  const user = getCentralUser(c)
  const id = c.req.param('id')
  const row = await c.env.DB.prepare('SELECT id FROM freellm_api_tokens WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first<{ id: string }>()
  if (!row) return c.json({ error: 'not_found', message: 'Token not found.' }, 404)
  await c.env.DB.prepare('DELETE FROM freellm_api_tokens WHERE id = ? AND user_id = ?').bind(id, user.id).run()
  return c.json({ ok: true })
})

export default app
