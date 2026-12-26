# Hasit AI runtime

The AI app served at `ai.hasit.in`. Google sign-in comes from `auth.hasit.in`; users spend credits against the admin-managed shared model pool. Users cannot add provider keys or connect third-party OAuth accounts.

`freellm.hasit.in` is a permanent 308 alias for Hasit AI. The standalone `hasitpbhatt/freellm` repository is frozen upstream source; this directory plus the root Worker is the source of truth.

## License

[AGPL-3.0](LICENSE) — network use counts as distribution, so hosted variants stay open.

## Layout

```
functions/api/[[route]].ts   Hono API (me, chat, metering, economy, admin, /v1)
functions/v1/[[route]].ts    OpenAI-compatible mount at /v1
functions/routes/            one router per surface
functions/lib/               state store, metering, provider routing, crypto
migrations/                  historical standalone D1 schema (reference only)
public/                      static assets from the standalone app
src/                         React SPA
tests/                       unit + D1-backed integration tests (node --test)
```

## Public Validate and operations

- `https://ai.hasit.in/validate` is a public, unmetered OpenAI-compatible endpoint check. It requires no login, Hasit API token, or credits. The API is `POST /api/validate`; credentials are request-memory only and never persisted. The diagnostic includes the raw request/response exchange for debugging (including endpoint, prompt and completion); the UI masks `Authorization` / `x-api-key` values until the caller explicitly reveals them.
- `validate-llm.hasit.in` is a 308 alias for `/validate`; its old `/api/*` BYOK proxy is retired.
- Validation has an 8 KiB streaming request-body cap, a 10/minute per-client Durable Object limit, a 12-second outbound timeout, a 64 KiB response cap, HTTPS-only targets, redirect revalidation, and private-address blocking via the shared `src/lib/outbound.ts` helper. As documented in that helper, DNS rebinding cannot be guaranteed against by this runtime-level hostname check.
- Provider attempts are stored in `freellm_provider_attempts`, with a 7-day rolling cleanup trigger. Stored fields are random internal row IDs, provider/model/key row IDs, attempt number, outcome, HTTP status, normalized error category, latency, stream/fallback flags, and timestamp; no prompts, completions, provider credentials, headers, email, or caller-provided IDs are recorded. Accepted upstream attempts receive one initial attempt record; post-acceptance stream completion does not add a duplicate success, while client aborts and stream failures add a separate lifecycle failure record. Admin-only `GET /api/admin/provider-monitoring?hours=24` powers the Admin → Monitoring view; `hours` is clamped to 1–720.

The provider-attempt schema is root-owned migration `migrations/017_ai_provider_attempts.sql`. Review/apply it through the normal migration process before deploying code that enables telemetry.

Root-owned runtime code lives in `src/apps/ai/` and `migrations/` at the repository root. Root `migrations/013_freellm_remove_user_credentials.sql` retires personal vault rows.

## Tool calling

Caller-defined function tools are supported on `/api/chat`, `/v1/chat/completions`,
`/v1/responses` (non-streaming), and `/v1/messages`, plus the Chat UI's local
browser tool registry. The gateway validates and forwards tools but never executes
them; callers run tools and send results back. Tool requests require the existing
`tools` capability on a serving upstream model, and the public catalogs advertise
`tools` only when such a config is available. See
[`docs/tool-calling-contract.md`](../../docs/tool-calling-contract.md) for exact
shapes, limits, and billing behavior.

## Local development

From repository root:

```bash
npm ci
npm --prefix apps/ai ci
npm run db:migrate:local
npm run build:apps
npm run dev
```

The Worker routes `ai.hasit.in` and `freellm.hasit.in` to this app. The legacy host only redirects in production so local debugging still works on either host.

## Tests

```bash
npm test                   # root Worker tests
npm --prefix apps/ai test  # app tests
npm --prefix apps/ai run test:browser  # mobile Chromium smoke against built dist (needs Playwright + Chromium)
npm run typecheck          # root Worker typecheck
npm --prefix apps/ai run typecheck
npm run deploy:dry
```

Migrations run before code. Schema changes belong in root `migrations/`; do not edit historical files under `apps/ai/migrations/`. Never `DROP TABLE` a parent with live children: back up the child, drop it, rebuild the parent, restore the child.

## Data model

- `core_users` / `core_user_apps`: shared Google identity and refresh tokens, owned by `auth.hasit.in`.
- `freellm_auth_identities`: maps a central JWT `sub` to `freellm_users.id`.
- `freellm_users`, `freellm_credit_ledger`, `freellm_usage_events`: credits and metering. Root migration `migrations/018_ai_usage_attribution.sql` adds the `freellm_usage_attribution` side table (`request_id`, nullable `token_id`, `surface` in `chat`/`responses`/`anthropic`/`decisions`); `GET /api/usage` and `GET /api/usage/export` expose per-key/per-surface totals and accept `token_id` / `surface` filters.
- `freellm_upstream_providers` / `freellm_upstream_keys`: admin-managed encrypted pool keys.
- `freellm_api_tokens`: `fl_…` API credentials for `/v1`. Not provider keys.

## Access tiers

Aliases carry `access_tier` (`free` | `pro` | `enterprise`, default `free`); users carry `tier` (default `free`, admins bypass gates). Denied calls are rejected before any reserve or hold is placed. Catalogs expose `access_tier` so clients show locked state up front. Grant a tier with `UPDATE freellm_users SET tier = 'pro' WHERE email = '…'`.

`scoped_only` aliases spend only alias-scoped grants. Provider retry cooldown is per config (`cooldown_ms`, default 30m, max 7 days), doubling per consecutive failure up to 8x the base.

## Shared HP pilot

Root migrations `migrations/020_shared_hp_wallet.sql` and
`migrations/021_hp_wallet_links.sql` add the anonymous Hasit Points wallet, its
ledger, idempotent HP→AI redemption receipts, and explicit account links. Apply
these files explicitly before deploying the HP routes; do not use the root
full-chain replay as a shortcut because historical migrations include
non-idempotent statements. The HP-specific harness covers their fresh and repeated
application, but the full historical chain and remote schema still need a separate
migration review. No remote migration or deployment is performed by the app build.

- TRX claims remain anonymous and keep their existing FaucetPay payout. A
  successful claim can additionally earn HP in the browser's shared HttpOnly
  wallet; the raw wallet token is never stored in D1 or put in a URL.
- Pilot ratios are **10 faucet reward units = 1 HP** and **1 HP = 1 AI credit**.
  `HP_TRX_UNITS_PER_HP` and `HP_AI_CREDITS_PER_HP` are integer-string environment
  overrides in `wrangler.toml`.
- `GET /api/hp/conversion` is a read-only wallet preview and does not require an
  AI session. `GET /api/hp/activity` returns the wallet-scoped local receipt
  timeline. `POST /api/hp/convert` requires a verified central Hasit AI JWT and
  the same wallet cookie. Conversion is explicit, never automatic after login.
- `POST /api/hp/wallet/link` explicitly links the current cookie wallet after
  verified sign-in. Authenticated `GET /api/hp/wallet` and
  `GET /api/hp/linked/activity?wallet_id=...` support recovery on another device;
  conversion can select an owned linked wallet without its original cookie.
- Redemption uses a client retry key and one atomic D1 batch. Replaying a
  completed key returns its receipt without crediting again; insufficient HP
  cannot mint AI credits. The success receipt links to the existing `/chat`
  flow, and the Earn page refreshes the AI balance after conversion.
- Fitness reward scrip and fitness entitlements remain separate balances. HP does
  not silently replace or merge those balances.

## Support

Need help? Email `help@hasit.in`. We usually respond within 2 hours.
