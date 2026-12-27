// Shared runtime types.

export interface FreellmStateStore {
  get(key: string): Promise<string | null>
  get(key: string, type: 'text'): Promise<string | null>
  get(key: string, type: 'json'): Promise<unknown | null>
  put(
    key: string,
    value: string,
    options?: { expiration?: number; expirationTtl?: number },
  ): Promise<void>
  delete(key: string): Promise<void>
}

export type Bindings = {
  DB: D1Database
  freellm_sessions: FreellmStateStore
  RATE_LIMITER: DurableObjectNamespace
  ENVIRONMENT: string
  ENCRYPTION_KEY: string
  ADMIN_EMAIL?: string
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  PUBLIC_ORIGIN?: string
  APP_BASE_PATH?: string
  // JWT keys for centralized auth middleware
  JWT_PRIVATE_KEY: string
  JWT_PUBLIC_KEY: string
  HP_TRX_UNITS_PER_HP?: string
  HP_AI_CREDITS_PER_HP?: string
}

import type { ModelTier } from './tiers'

export type UserRow = {
  id: string
  email: string
  username: string
  display_name: string | null
  avatar_url: string | null
  password_hash: string | null
  referral_code: string
  balance_credits: number
  role: 'user' | 'admin'
  tier: ModelTier
  email_verified: number
  referred_by: string | null
  created_at: number
  updated_at: number
}

export type PublicUser = Omit<UserRow, 'password_hash'>

export type ModelRow = {
  id: string
  slug: string
  label: string
  description: string | null
  capabilities: string
  context_window: number | null
  max_output_tokens: number
  flat_rate_credits: number
  routing: 'round_robin' | 'random' | 'failover' | 'latency_weighted'
  access_tier: ModelTier
  scoped_only: number
  active: number
  sort_order: number
  created_at: number
  updated_at: number
}

/** Upstream provider (Poolside, OpenAI, etc.) — the shared endpoint.
 *
 *  A provider owns N bearer keys in `freellm_upstream_keys` (one base_url can
 *  be served by several keys, e.g. one per team seat or quota bucket). The
 *  health columns here are the *endpoint rollup* across its keys; per-key
 *  health lives on UpstreamKeyRow and is what actually rotates keys. */
export type UpstreamProviderRow = {
  id: string
  label: string
  base_url: string
  status: 'unknown' | 'live' | 'slow' | 'down' | 'disabled'
  last_checked_at: number | null
  last_error: string | null
  avg_latency_ms: number | null
  consecutive_failures: number
  cooldown_until: number | null
  cooldown_base_ms: number | null
  created_at: number
  updated_at: number
}

/** One bearer key in an upstream provider's pool. Rotated by health: a key
 *  that hits a quota (429) cools down on its own without sidelining the rest. */
export type UpstreamKeyRow = {
  id: string
  upstream_provider_id: string
  label: string
  api_key_ciphertext: string
  api_key_iv: string
  status: 'unknown' | 'live' | 'slow' | 'down' | 'disabled'
  consecutive_failures: number
  cooldown_until: number | null
  last_used_at: number | null
  last_error: string | null
  priority: number
  created_at: number
  updated_at: number
}

/** Upstream model catalog entry with capabilities. */
export type UpstreamModelRow = {
  upstream_provider_id: string
  upstream_model: string
  capabilities: string | null
  context_window: number | null
  max_output_tokens: number | null
  supports_streaming: number
}

/** Upstream provider with its model capabilities and key pool (for routing). */
export type UpstreamProviderWithModel = UpstreamProviderRow & {
  model_capabilities: string[]
  keys: UpstreamKeyRow[]
  supports_streaming: number
  /** Catalogued limits from freellm_upstream_models; null/undefined = unknown. */
  model_context_window?: number | null
  model_max_output_tokens?: number | null
}

/** Model provider mapping: alias -> upstream provider + upstream_model. */
export type ModelProviderRow = {
  id: string
  model_id: string
  upstream_provider_id: string
  upstream_model: string
  priority: number
  active: number
  messages_served: number
  created_at: number
  updated_at: number
}

export type Variables = {
  user: UserRow
  /** Calling `fl_…` API token, or null for web sessions / app JWTs. */
  tokenId: string | null
}
export type ProxyRow = {
  id: string
  label: string
  url: string
  username: string | null
  password_ciphertext: string | null
  password_iv: string | null
  status: string
  cooldown_until: number | null
  last_checked_at: number | null
  last_error: string | null
  enabled: number
  created_at: number
  updated_at: number
}
