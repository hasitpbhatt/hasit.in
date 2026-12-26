# hasit.in — Unified Monorepo

One Cloudflare Worker serves the portfolio and application subdomains of `hasit.in`. The
Worker handles hostname routing, API endpoints, and server-rendered pages; static assets for
the SPAs are served from the same deployment through the `ASSETS` binding. The blog source
also lives in this repository at `apps/blog`, but `blog.hasit.in` is built and deployed
separately as a Cloudflare Pages project. The Worker and Pages site share a code repository,
not a deployment. The Worker uses a single D1 database (`hasit-in`) for app data behind
per-app table prefixes.

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│                     hasit-in (Worker)                          │
├──────────────────────────────────────────────────────────────┤
│  Host router (src/lib/host-routing.ts) resolves the app from  │
│  the request hostname:                                        │
│    hasit.in, www.hasit.in  → portfolio (server-rendered)      │
│    trx.hasit.in            → TRX faucet (server-rendered)     │
│    trx2.hasit.in           → 308 to trx.hasit.in              │
│    ai.hasit.in             → Hasit AI (SPA + Worker API)       │
│    freellm.hasit.in        → 308 to ai.hasit.in               │
│    validate-llm.hasit.in   → 308 to ai.hasit.in/validate      │
│    interview.hasit.in      → Interview (SPA + Worker API)     │
│    auth.hasit.in           → shared OAuth / JWT broker (API)  │
├──────────────────────────────────────────────────────────────┤
│  Static assets (public/, public/_spa/) served by ASSETS       │
├──────────────────────────────────────────────────────────────┤
│  D1 (hasit-in) with prefixes: core_, trx_, freellm_, fitness_,│
│  blog_, analytics_                                            │
├──────────────────────────────────────────────────────────────┤
│  Durable Objects: AuthState (sessions), RateLimiter           │
└──────────────────────────────────────────────────────────────┘
blog.hasit.in → separate Cloudflare Pages project (source: apps/blog/)
```

The application deployment is a Worker, configured in root `wrangler.toml` and released with
`wrangler deploy`. The blog is the exception: its Pages project uses `apps/blog/wrangler.toml`
and `apps/blog` as its build root. Deploying the Worker does not deploy the blog, and deploying
the blog does not deploy the Worker.

> **Deploy hazard.** `wrangler deploy` reconciles Worker custom domains and route patterns from
> the root `routes` array. `blog.hasit.in` must remain attached to the separate Pages project
> and must not be added to the Worker routes. After a Worker deployment, verify configured
> Worker hosts; after a Pages deployment, verify the Pages custom domain and DNS.

## Quick Start

```bash
npm ci
npm run check:config      # validate public config and ads.txt
npm run dev:keys          # generate local ES256 keys into .dev.vars
npm run dev               # http://localhost:8787

npm run deploy            # check:config → typecheck → test → build:apps → wrangler deploy
npm run deploy:dry        # same checks, bundle only
```

## Project Structure

```
hasit.in/
├── apps/ai/                     # Hasit AI source (AGPL-3.0)
├── src/
│   ├── index.ts                 # Worker entry: host routing, security headers
│   ├── env.ts                   # Environment bindings and vars
│   ├── apps/
│   │   ├── portfolio/           # hasit.in and www.hasit.in
│   │   ├── trx/                 # TRX faucet (claim, admin, api, user page, templates)
│   │   ├── ai/                  # Hasit AI API mount
│   │   ├── fitness/             # Fitness tracker (SPA + Worker API)
│   │   ├── quizify/             # Quizify (SPA + chat/fetch/book-summary API)
│   │   ├── interview/           # Interview auth, JD import, LLM tasks
│   ├── lib/
│   │   ├── auth/                # JWT, Google OAuth, sessions, auth broker routes
│   │   ├── db/                  # queries.ts (non-TRX), trx-queries.ts
│   │   ├── host-routing.ts      # Hostname → app key, SPA asset roots
│   │   ├── trx-host.ts          # Faucet host resolution (trx2 today, trx later)
│   │   ├── theme.ts             # Theme bootstrap and toggle markup
│   │   ├── site-config.ts       # GA4, AdSense, Turnstile config
│   │   ├── ui-components.ts     # Shared page chrome
│   │   ├── quotes.ts            # Author page nav and quote-of-day
│   │   ├── cmc-widget.ts        # Coinmarketcap widget and footer links
│   │   ├── coingecko.ts         # CoinGecko client (Cache API backing)
│   │   ├── faucetpay.ts         # FaucetPay payouts
│   │   ├── trx-recipient.ts     # Email normalization and public masking
│   │   ├── trx-referrals.ts     # Opaque referral tokens and legacy resolution
│   │   ├── streak.ts            # Daily claim streaks
│   │   ├── validator.ts         # Address validation, Turnstile, bans
│   │   └── html.ts              # Escaping helper
│   └── middleware/
│       ├── rate-limit.ts        # Per-key fixed-window limiting (Durable Object)
│       ├── security.ts          # IP/country/ASN bans, VPN/proxy detection
│       ├── security-headers.ts  # CSP, HSTS, Permissions-Policy
│       └── session.ts           # Claim/admin sessions, CSRF, flash
├── migrations/                  # Numbered SQL migrations
├── public/                      # Static assets (theme.css, theme.js, og.png, …)
│   └── _spa/                    # Built SPA bundles
├── scripts/
│   ├── build-apps.js            # Builds SPAs, copies shared theme, writes sitemap
│   ├── generate-sitemap.js      # Standalone sitemap generator (keep in sync)
│   ├── check-config.js          # Validates public vars and ads.txt
│   ├── dev-keys.js              # Writes local ES256 keys to .dev.vars
│   ├── migrate.js               # Migration runner (--local / --remote)
│   └── smoke.js                 # Endpoint matrix against a running dev server
├── tests/                       # node --test suites
├── apps/blog/                   # Static blog source and Pages deployment config
└── wrangler.toml
```

## Subdomains

| Hostname | App | Served by |
|----------|-----|-----------|
| `hasit.in`, `www.hasit.in` | Portfolio | Worker (server-rendered) |
| `trx.hasit.in` | TRX Faucet | Worker (server-rendered) |
| `trx2.hasit.in` | Temporary alias | Worker redirects with `308` to `trx.hasit.in` |
| `ai.hasit.in` | Hasit AI | Worker API + SPA in `public/_spa/ai/` |
| `freellm.hasit.in` | Legacy alias | Worker redirects with `308` to `ai.hasit.in` |
| `fitness.hasit.in` | Fitness | Fitness app mounted directly in the unified Worker |
| `quiz.hasit.in` | Legacy quiz alias | Worker redirects with `308` to `quizify.hasit.in` |
| `quizify.hasit.in` | Quizify | Worker (SPA in `public/_spa/quizify/` + `/api` routes) |
| `validate-llm.hasit.in` | Legacy alias | Worker redirects with `308` to `ai.hasit.in/validate` |
| `interview.hasit.in` | Interview | Worker (SPA in `public/_spa/interview/` + `/api` routes) |
| `auth.hasit.in` | Auth broker | Worker, **API only** (no browsable UI) |
| `blog.hasit.in` | Static blog | Separate Cloudflare Pages project built from `apps/blog` |

The blog hostname is intentionally not in the root Worker's `routes` array. Keep its custom
domain attached to the `blog-hasit-in` Pages project. See [`apps/blog/README.md`](apps/blog/README.md)
for build, DNS, preview, and deployment instructions.

## Hostname-resolution rule

Never hardcode a hostname literal in a template. Derive it from the request so the app keeps
working when a hostname moves:

```ts
import { resolveTrxHost, resolveTrxOrigin } from './lib/trx-host';

const host = resolveTrxHost(request);    // allowlisted, falls back to trx.hasit.in
const origin = resolveTrxOrigin(request); // `https://${host}`
```

`TRX_PUBLIC_ORIGIN` is the single accepted literal, used only by the static portfolio page.
`tests/trx-host.test.ts` covers the allowlist, port stripping, and spoofed `X-Hasit-Host`.

## Static Assets and the Shared Theme

`npm run build:apps` builds Hasit AI with Vite and stages it under `public/_spa/ai/`. It also
copies the shared design system into each SPA output and regenerates `public/sitemap.xml`.

Every app shares one visual language from `public/theme.css`:

- Light and dark token sets selected by `html.light-theme` / `html.dark-theme`, with a
  `prefers-color-scheme` fallback.
- The same font stack (Inter for UI, JetBrains Mono for code) and the same accent
  (`#5B5BD6` light, `#7C7CE6` dark).
- One toggle contract: `<button class="theme-toggle" data-theme-toggle>` containing exactly two
  `<svg>` children, `.icon-sun` and `.icon-moon`.

`public/theme.js` handles clicks through a single document-level delegated listener. Do not add
an `onClick` to a `[data-theme-toggle]` element — a second handler cancels the toggle out.

`public/_headers` controls cache and response headers for static files.

## Database (single D1: `hasit-in`)

| Prefix | Tables | Purpose |
|--------|--------|---------|
| `core_` | `users`, `user_apps`, `sessions` | Shared identity and auth |
| `trx_` | `settings`, `claimlog`, `ips`, `addresses`, `refs`, `referral_tokens`, `pages`, `locks`, `ProxyCheck`, `NH_Log`, `streaks` | Faucet state, private referral links, and security checks |
| `freellm_` | User, auth, usage, key, and service tables; `runtime_state` | Hasit AI API and expiring runtime state (legacy schema prefix) |
| `fitness_` | `workouts`, `goals`, `streaks` | Fitness tracker |
| `blog_` | `posts`, `tags`, `post_tags` | Blog |
| `analytics_` | `events` | Cross-app analytics |
| `hasit_hp_` | `wallets`, `ledger`, `redemptions` | Anonymous shared HP wallet and AI conversion receipts |

Table names above are suffixes of their prefix (`core_users`, `analytics_events`, …).
`trx_claimlog` intentionally has **no** shortlink column; shortlinks were removed.

### Migrations

| Migration | Contents |
|-----------|----------|
| `001_core_auth.sql` | Core authentication tables |
| `002_freellm.sql` | Legacy Hasit AI tables |
| `003_fitness.sql` | Fitness tables |
| `006_blog.sql` | Blog tables |
| `009_analytics.sql` | Cross-app analytics |
| `010_trx_faucet.sql` | Faucet tables (idempotent; includes `ProxyCheck` and `NH_Log`) |
| `011_trx_streaks.sql` | Daily claim streaks |
| `012_freellm_runtime_state.sql` | D1-backed Hasit AI sessions and rate-limit counters |
| `013_freellm_remove_user_credentials.sql` | Deletes personal vault rows and token bindings |
| `020_shared_hp_wallet.sql` | Shared HP wallet, ledger, and idempotent HP→AI conversion |
| `021_hp_wallet_links.sql` | Explicit AI-account links for recovering HP wallets |
| `022_trx_private_referrals.sql` | Hashed opaque tokens for private FaucetPay-email referral links |

```bash
npm run db:migrate:local    # local D1
npm run db:migrate:remote   # remote D1
```

Applying a migration runs the whole numbered chain, so review new files before running it.
Migrations are not applied automatically on deploy.

## Authentication

`auth.hasit.in` is the shared broker and exposes only JSON endpoints: `/login/:app`,
`/callback`, `/exchange`, `/refresh/:app`, `/revoke/:app`, `/me`, and `/health`. It issues scoped
ES256 JWTs (15-minute access tokens, 30-day refresh tokens) that apps validate locally, with a
per-app revocation path. There is no sign-in page on that host.

The TRX faucet is unauthenticated by design and does not use Google sign-in; it relies on
Turnstile plus its own claim session. Hasit AI uses the shared broker for every login and maps
the verified Google identity to a Hasit AI account. Only admins provision upstream pool keys;
users spend credits and never supply provider credentials.

### TRX Faucet recipients and referrals

New TRX claims use the email registered with the claimant's FaucetPay account. The existing FaucetPay v1 client passes that normalized email as the `/send` `to` recipient; no v2 migration or reward-rate change is involved. Legacy `?r=<TRON address>` links still resolve for referral attribution and commission.

New referral links are created by `POST /api/referral` with the claim page's CSRF session. The email stays in the POST body and private database rows; the public URL contains only a random token. D1 stores the token's SHA-256 hash and referral row ID, never the raw token. Public payout history and public referral/claim API responses mask email recipients. The old `disallow_email_claiming` setting is retired because it belonged to the TRON-only flow.

Apply `migrations/022_trx_private_referrals.sql` before deploying this referral flow. Migrations are not applied automatically on deploy.

## Interview

`interview.hasit.in` is a Vite SPA in `apps/interview/` with its API in
`src/apps/interview/`. Auth is Google-only through `auth.hasit.in`: any verified
Google account can sign in, and the Worker issues the same ES256 session cookie.
Sessions, stories and cheatsheets stay in the browser, so the same-origin
cutover keeps existing data.

## One AI backend

All first-party model calls go through `src/lib/ai/client.ts`. The client
imports `v1App` from `apps/ai/functions/v1/[[route]].ts` and dispatches to
it in-process: the same router, auth, rate limit, metering and provider pool
that `https://ai.hasit.in/v1` serves. Apps hold only an `fl_…` token
(`AI_KEY_*`) and the pool alias comes from `AI_APP_MODEL`; there are no
per-app provider clients or provider keys.

## Configuration

Public values in `wrangler.toml` under `[vars]`:

| Variable | Purpose |
|----------|---------|
| `ENVIRONMENT` | Runtime environment name |
| `GA_ID` | GA4 measurement ID |
| `ADSENSE_CLIENT` | AdSense publisher ID |
| `TURNSTILE_SITE_KEY` | Turnstile site key |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID |
| `GOOGLE_REDIRECT_URI` | OAuth callback (`https://auth.hasit.in/callback`) |

`npm run check:config` asserts these are well-formed and that `public/ads.txt` matches
`ADSENSE_CLIENT`. GA4 and AdSense IDs are read through `getSiteConfig(env)` and are never
hardcoded in templates.

### Secrets (`wrangler secret put`)

| Secret | Purpose |
|--------|---------|
| `TURNSTILE_SECRET` | Turnstile verification |
| `FAUCETPAY_API_KEY` | Payouts |
| `JWT_PRIVATE_KEY` / `JWT_PUBLIC_KEY` | ES256 signing (public key derived if absent) |
| `GOOGLE_CLIENT_SECRET` | Google OAuth |
| `FREELLM_API_KEY` / `FREELLM_MODEL` | Default Hasit AI upstream (legacy variable names) |
| `ENCRYPTION_KEY` | Hasit AI admin pool-key encryption |
| `ADMIN_PASSWORD` | Bootstraps the first faucet admin login only |

```bash
openssl ecparam -name prime256v1 -genkey -noout -out private.pem
openssl ec -in private.pem -pubout -out public.pem
```

## Local Development

`npm run dev` starts Wrangler at `http://localhost:8787`. Miniflare rewrites local request URLs to
the first `custom_domain` route, so `Host` is unreliable locally; select an app with the
development-only `X-Hasit-Dev-App` header (empty value selects the portfolio). The header is
ignored unless `ENVIRONMENT` is `development`.

```bash
curl -H "X-Hasit-Dev-App: ai" http://localhost:8787/health
curl -H "X-Hasit-Dev-App:" http://localhost:8787/          # portfolio
node scripts/smoke.js                                      # full endpoint matrix
```

## npm Scripts

| Script | Purpose |
|--------|---------|
| `npm run dev` | Local Worker (`predev` runs check:config and build:apps) |
| `npm run dev:keys` | Generate local JWT keys into `.dev.vars` |
| `npm run typecheck` | Strict `tsc --noEmit` |
| `npm test` | `node --test tests/*.test.ts` |
| `npm run lint` | ESLint over `src/` |
| `npm run check` | typecheck + test + deploy:dry |
| `npm run deploy` | Full gate then `wrangler deploy` |
| `npm run deploy:dry` | check:config + build:apps + bundle only |
| `npm run build:apps` | Build SPAs, copy theme, write sitemap |
| `npm run db:migrate:local` / `:remote` | Apply migrations |
| `npm run check:config` | Validate config and ads.txt |

## CI/CD

`.github/workflows/deploy.yml` deploys on push to `main`; `.github/workflows/pr-gate.yml` runs
typecheck, tests, and `deploy:dry` on pull requests. Migrations need a manual
`workflow_dispatch` with `run_migrations=true`.

## Adding a New App

1. Create `src/apps/<app>/index.ts` exporting a Hono router.
2. Add tables under a new prefix in a numbered migration.
3. Add query helpers in `src/lib/db/queries.ts`.
4. Register the app in `APP_ROUTES` (`src/index.ts`) and `SUBDOMAIN_APPS`
   (`src/lib/host-routing.ts`).
5. Add the hostname to `routes` in `wrangler.toml` — omitting it will not 404, it will delete the
   domain on the next deploy.
6. Configure rate limits in `src/middleware/rate-limit.ts`.
7. For an SPA, add a build step to `scripts/build-apps.js`, call `copySharedTheme(output)`, and
   extend both sitemap generators.
8. Add tests in `tests/`.

## License

`apps/ai/` is licensed AGPL-3.0; keep its notices and `apps/ai/LICENSE` when
distributing or operating it. Everything else is MIT.
