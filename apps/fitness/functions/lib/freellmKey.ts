// Per-member freellm API key (BYOK), provisioned automatically.
//
// Every fitness member gets their own freellm API token, created on demand and
// stored encrypted at rest. The token is registered in the shared
// `freellm_api_tokens` table (same D1 as freellm), so calls made with it are
// metered against that member's own freellm balance instead of the shared
// service account. Members never copy or paste a key.
//
// There is no shared service key and no fallback: if a member's own token is
// rejected (no credits, tier gate), the call surfaces that error to the member
// instead of silently spending someone else's credits.

import { decryptSecret, encryptSecret, sha256Hex } from './crypto'
import type { Bindings } from './types'

const KEY_PREFIX = 'fl_'
const TOKEN_LABEL = 'fitness'
const MIN_KEY_LENGTH = 32
const MAX_KEY_LENGTH = 200

export function isValidFreellmKey(key: string): boolean {
  if (!key.startsWith(KEY_PREFIX)) return false
  if (key.length < KEY_PREFIX.length + MIN_KEY_LENGTH) return false
  if (key.length > MAX_KEY_LENGTH) return false
  return /^[A-Za-z0-9_-]+$/.test(key.slice(KEY_PREFIX.length))
}

/**
 * The passphrase used to encrypt member keys at rest. `FITNESS_DATA_KEY` is
 * preferred; the Google OAuth secret is a stable fallback so no extra
 * deployment step is required. Losing the passphrase only forces a re-issue.
 */
function encryptionPassphrase(env: Bindings): string | null {
  return env.FITNESS_DATA_KEY ?? env.GOOGLE_CLIENT_SECRET ?? null
}

function newFreellmToken(): string {
  return `${KEY_PREFIX}${crypto.randomUUID().replace(/-/g, '')}`
}

export async function clearFreellmKey(env: Bindings, userId: string): Promise<void> {
  const now = Date.now()
  await env.DB.prepare(
    `UPDATE fitness_profiles
     SET freellm_key_hash = NULL, freellm_key_updated_at = NULL, updated_at = ?
     WHERE user_id = ?`,
  )
    .bind(now, userId)
    .run()
  await env.DB.prepare(
    `DELETE FROM freellm_api_tokens WHERE user_id = ? AND label = ?`,
  )
    .bind(userId, TOKEN_LABEL)
    .run()
}

/** Decrypts and returns the member's stored key, or null when there is none. */
export async function getMemberFreellmKey(
  env: Bindings,
  userId: string,
): Promise<string | null> {
  const row = await env.DB.prepare(
    'SELECT freellm_key_hash FROM fitness_profiles WHERE user_id = ?',
  )
    .bind(userId)
    .first<{ freellm_key_hash: string | null }>()
  const stored = row?.freellm_key_hash
  if (!stored) return null
  const passphrase = encryptionPassphrase(env)
  if (!passphrase) return null
  const decrypted = await decryptSecret(stored, passphrase)
  return decrypted && isValidFreellmKey(decrypted) ? decrypted : null
}

/**
 * Returns the member's freellm key, provisioning one on first use.
 * The plaintext is only ever held in memory for the request that needs it.
 */
export async function ensureMemberFreellmKey(
  env: Bindings,
  userId: string,
  revocationGeneration: string | null,
): Promise<string | null> {
  const existing = await getMemberFreellmKey(env, userId)
  if (existing) {
    const revoked = await env.DB.prepare(
      'SELECT 1 AS revoked FROM fitness_session_revocations WHERE user_id = ? AND generation IS NOT ?',
    )
      .bind(userId, revocationGeneration)
      .first<{ revoked: number }>()
    if (revoked) return null
    const deleting = await env.DB.prepare(
      'SELECT 1 AS deleting FROM fitness_session_fences WHERE user_id = ? AND deleting = 1',
    )
      .bind(userId)
      .first<{ deleting: number }>()
    return deleting ? null : existing
  }

  const passphrase = encryptionPassphrase(env)
  if (!passphrase) return null

  const token = newFreellmToken()
  const tokenHash = await sha256Hex(token)
  const prefix = `${token.slice(0, 6)}…${token.slice(-4)}`
  const now = Date.now()
  const encrypted = await encryptSecret(token, passphrase)

  // D1 batch runs both statements transactionally: a winning token and its
  // encrypted copy become visible together. A losing concurrent request cannot
  // overwrite the profile with an unregistered candidate.
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO freellm_api_tokens
         (id, user_id, label, token_prefix, token_hash, connection_id, created_at)
       SELECT ?, ?, ?, ?, ?, NULL, ?
       WHERE NOT EXISTS (
          SELECT 1 FROM fitness_session_revocations
          WHERE user_id = ? AND generation IS NOT ?
        )
        AND NOT EXISTS (
          SELECT 1 FROM fitness_session_fences
          WHERE user_id = ? AND deleting = 1
        )
        ON CONFLICT DO NOTHING`,
    ).bind(crypto.randomUUID(), userId, TOKEN_LABEL, prefix, tokenHash, now, userId, revocationGeneration, userId),
    env.DB.prepare(
      `INSERT INTO fitness_profiles
         (user_id, created_at, updated_at, freellm_key_hash, freellm_key_updated_at)
       SELECT ?, ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM freellm_api_tokens WHERE user_id = ? AND label = ? AND token_hash = ?
        )
        AND NOT EXISTS (
          SELECT 1 FROM fitness_session_revocations
          WHERE user_id = ? AND generation IS NOT ?
        )
        AND NOT EXISTS (
          SELECT 1 FROM fitness_session_fences
          WHERE user_id = ? AND deleting = 1
        )
        ON CONFLICT(user_id) DO UPDATE SET
         freellm_key_hash = excluded.freellm_key_hash,
         freellm_key_updated_at = excluded.freellm_key_updated_at,
         updated_at = excluded.updated_at`,
    ).bind(userId, now, now, encrypted, now, userId, TOKEN_LABEL, tokenHash, userId, revocationGeneration, userId),
  ])

  // Verify the token was registered (either by us or a concurrent request)
  const registered = await env.DB.prepare(
    `SELECT token_prefix, token_hash FROM freellm_api_tokens WHERE user_id = ? AND label = ?`,
  )
    .bind(userId, TOKEN_LABEL)
    .first<{ token_prefix: string; token_hash: string }>()

  // A fresh session may have won registration while this older request was
  // paused. Do not hand that winner's key to a session revoked by deletion.
  const revoked = await env.DB.prepare(
    'SELECT 1 AS revoked FROM fitness_session_revocations WHERE user_id = ? AND generation IS NOT ?',
  )
    .bind(userId, revocationGeneration)
    .first<{ revoked: number }>()
  if (revoked) return null
  const deleting = await env.DB.prepare(
    'SELECT 1 AS deleting FROM fitness_session_fences WHERE user_id = ? AND deleting = 1',
  )
    .bind(userId)
    .first<{ deleting: number }>()
  if (deleting) return null

  if (!registered) {
    console.error('[freellm-key] token registration failed - no row after insert')
    return null
  }
  if (registered.token_hash !== tokenHash) {
    // A concurrent request won registration. Its token is not recoverable from
    // the hash alone, so the winner's encrypted profile copy is the only safe
    // source; never return our unregistered candidate.
    return findRegisteredFitnessToken(env, userId, registered.token_hash, passphrase)
  }
  return token
}

async function findRegisteredFitnessToken(
  env: Bindings,
  userId: string,
  tokenHash: string,
  passphrase: string,
): Promise<string | null> {
  const profile = await env.DB.prepare('SELECT freellm_key_hash FROM fitness_profiles WHERE user_id = ?')
    .bind(userId)
    .first<{ freellm_key_hash: string | null }>()
  if (!profile?.freellm_key_hash) return null
  const candidate = await decryptSecret(profile.freellm_key_hash, passphrase)
  if (!candidate || !isValidFreellmKey(candidate)) return null
  return await sha256Hex(candidate) === tokenHash ? candidate : null
}

/**
 * Returns the key to call freellm with. Fitness never uses a shared service
 * key: every member spends their own freellm credits through their own token.
 */
export async function resolveFreellmKey(
  env: Bindings,
  userId: string,
  revocationGeneration: string | null,
): Promise<string | null> {
  return ensureMemberFreellmKey(env, userId, revocationGeneration)
}
