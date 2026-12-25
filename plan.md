# hasit.in Monorepo - Implementation Plan

> **Status**: The Worker serves the portfolio and application subdomains; `blog.hasit.in` is a separate Cloudflare Pages deployment whose source lives in this repository under `apps/blog`. The Worker and Pages project deploy independently. Production D1 changes and any pending DNS cutover remain gated.
> **Target**: Serve Worker-backed package applications through one Worker and Assets pipeline, sharing one AI client, auth layer, rate limiter, and build path; keep the static blog on its separately deployed Pages project.
> Interview now lives in `apps/interview/` (Vite SPA) with its API in `src/apps/interview/`, using Google-only sign-in, ES256 JWT sessions, and the shared browser storage for prep data. Hasit AI source lives in `apps/ai/` with its AGPL-3.0 license; its schema history still conflicts with the root migration history and is gated.

---

## 🎯 Goal

Consolidate Worker-backed first-party applications behind one Cloudflare Worker and Assets binding, with one D1 database using app prefixes. Interview runs from this Worker; the static blog is the explicit exception and deploys separately to Cloudflare Pages from this repository.

---

## 📁 Complete File Structure

```
hasit.in/
├── apps/                               # Imported application sources
│   ├── ai/                             # Hasit AI source (AGPL-3.0)
│   └── blog/                           # Static blog source and separate Pages config
├── .github/workflows/deploy.yml        # Worker CI/CD and opt-in migration job
├── .nvmrc                              # Node 22
├── package.json                        # Root package and scripts
├── package-lock.json                   # Locked dependencies
├── tsconfig.json                       # Strict TypeScript config
├── wrangler.toml                       # Cloudflare Worker config
├── plan.md                             # This file
├── README.md                           # Project documentation
├── public/                             # Static assets served by Cloudflare
│   ├── styles.css
│   ├── styles-trx.css
│   ├── memory-game.js
│   ├── interactions.js
│   └── ...
├── scripts/
│   ├── build-apps.js                   # Builds/stages available SPAs
│   ├── check-config.js                 # Configuration guard
│   ├── dev-keys.js                     # Local development keys
│   └── migrate.js                      # Sequential D1 migration runner
├── migrations/
│   ├── 001_core_auth.sql               # Core users, apps, sessions
│   ├── 002_freellm.sql                 # Legacy Hasit AI tables; schema conflict gated
│   ├── 003_fitness.sql                 # Fitness tables
│   ├── 006_blog.sql                    # Blog tables
│   ├── 009_analytics.sql               # Cross-app analytics
│   ├── 010_trx_faucet.sql              # Idempotent TRX faucet tables
│   ├── 011_trx_streaks.sql             # TRX daily claim streaks
│   ├── 012_freellm_runtime_state.sql   # D1-backed Hasit AI expiring state
│   └── 013_freellm_remove_user_credentials.sql  # Drop per-user provider keys
├── src/
│   ├── env.d.ts                        # Worker environment and binding types
│   ├── index.ts                        # Host router and Worker entry point
│   ├── apps/
│   │   ├── trx/                        # TRX Faucet - complete
│   │   │   ├── index.ts
│   │   │   └── routes/
│   │   ├── portfolio/                  # Portfolio - complete
│   │   ├── ai/                         # Hasit AI API mount and D1-backed state adapter
│   │   ├── fitness/                    # Fitness tracker (SPA + Worker API)
│   ├── lib/
│   │   ├── auth/                       # JWT, Google OAuth, sessions, auth DO
│   │   ├── db/trx-queries.ts           # TRX queries
│   │   ├── site-config.ts              # Environment-driven site identifiers
│   │   ├── faucetpay.ts                # FaucetPay client
│   │   ├── coingecko.ts                # CoinGecko edge cache (no KV)
│   │   ├── host-routing.ts             # Hostname-to-app routing
│   │   └── validator.ts                # Address validation, Turnstile
│   ├── middleware/
│   │   ├── rate-limit.ts               # Per-app rate limiting (Durable Object)
│   │   ├── security.ts                 # Cloudflare country/ASN/IP/hostname bans, NastyHosts check
│   │   └── session.ts                  # Claim/admin sessions and CSRF
│   └── types/context.d.ts              # Shared context types
├── tests/                              # Node built-in test suite
└── types/                              # Shared types, if needed
```

---

## 🔧 Phase 1: TypeScript Compilation (RESOLVED)

The compile errors listed in the old error table are already resolved. `npm run typecheck` now completes with 0 errors. The old plan's detailed fix list is no longer an implementation task.

Two instructions in the old plan were factually wrong and were deliberately **not** followed:

1. **Hono generic:** `new Hono<Env>()` is malformed Hono usage. The correct generic is `Hono<{ Bindings: Env }>`, which is what the code uses. The application registry is typed as `Record<string, Hono<AppEnv>>` with `AppEnv = { Bindings: Env }`.
2. **Migration 010:** `migrations/010_trx_faucet.sql` **is kept**. The code queries `trx_ProxyCheck` and `trx_NH_Log`, but the old "already exists" TRX table list omitted both tables. Migration 010 creates those tables and is safe to apply to the existing database.

The `googleapis` npm package has also been removed; the Worker bundle is now tiny.

---

## 🗄️ Phase 2: Database Migrations

### Run Order

Migrations run sequentially in filename order:

```bash
# Local development
npm run db:migrate

# Production (remote; gated pending schema inventory and explicit approval)
npm run db:migrate:remote
```

### Migration Files

| File | Tables | Dependencies |
|------|--------|--------------|
| `001_core_auth.sql` | `core_users`, `core_user_apps`, `core_sessions` | None |
| `002_freellm.sql` | Legacy `freellm_validations`, `freellm_api_keys` | `core_users`; conflicts with imported Hasit AI schema |
| `003_fitness.sql` | `fitness_workouts`, `fitness_goals`, `fitness_streaks` | `core_users` |
| `006_blog.sql` | `blog_posts`, `blog_tags`, `blog_post_tags` | `core_users` |
| `009_analytics.sql` | `analytics_events` | `core_users` |
| `010_trx_faucet.sql` | TRX settings, claims, IPs, referrals, pages, locks, `trx_ProxyCheck`, `trx_NH_Log` | None |
| `011_trx_streaks.sql` | TRX daily claim streaks | None |
| `012_freellm_runtime_state.sql` | D1-backed Hasit AI session and rate-limit state | None |
| `013_freellm_remove_user_credentials.sql` | Deletes personal vault rows and unbinds API tokens | Pool keys and usage history preserved |
| `014_freellm_responses_cache.sql` | Short-lived, user-scoped idempotency/result cache for `/v1/responses` | `freellm_users` |
| `018_ai_usage_attribution.sql` | `freellm_usage_attribution` side table for per-key/per-surface usage attribution | `freellm_usage_events`, `freellm_api_tokens` |

Hasit AI's schema is maintained under `apps/ai/migrations/` as the historical source; root migrations own the deployed chain. Forward changes belong under root `migrations/`; never edit historical migrations.

Migrations 004 (Finance), 005 (Quiz), and 007 (Games) were deleted with their apps; those hosts are no longer part of this Worker. Migration 010 is idempotent: it uses `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, and `INSERT OR IGNORE`, so it can safely run against a database where some TRX tables already exist.

### Verify Remote Migrations

```bash
npx wrangler d1 execute hasit-in --remote --command "SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'core_%' OR name LIKE 'freellm_%' OR name LIKE 'fitness_%' OR name LIKE 'blog_%' OR name LIKE 'trx_%' OR name LIKE 'analytics_%') ORDER BY name;"
```

Do not run the remote command until the Hasit AI schema conflict is resolved through a read-only D1 inventory and an explicitly approved data-preserving migration plan.

---

## 🚀 Phase 3: Deployment Configuration

### Deployment Target: Cloudflare Worker

This project is a **Cloudflare Worker**, not Cloudflare Pages. `wrangler.toml` has `main = "src/index.ts"`, and the Worker owns the D1, Durable Object, route, and asset configuration.

Using `cloudflare/pages-action@v1` would have published the repository root as a static site with no Worker behind it. The deployment must use `wrangler deploy` or `cloudflare/wrangler-action@v3`.

The Worker configuration includes:

- One D1 binding (`DB`)
- The `AUTH_STATE` Durable Object binding and its `[[migrations]]` block
- The `RATE_LIMITER` Durable Object binding
- An `[assets]` block with `directory = "./public"` and `binding = "ASSETS"`
- `routes` entries for Worker-owned `hasit.in` hostnames using `custom_domain = true`; `blog.hasit.in` is intentionally excluded because it belongs to the separate Pages project. Do not detach the blog from Pages when deploying the Worker.
- A `[vars]` block for public environment configuration
- No request-path KV binding: the CoinGecko price cache uses the Cache API and isolate-level request coalescing.

### App Hosting

The Worker serves the portfolio, TRX, Hasit AI, Fitness, Quizify, Interview, and
the auth broker directly. Airgap, Finance, and Games are retired and no longer bound to this
Worker. The static blog source and Pages config are in `apps/blog/`; its Pages project is
independent of the Worker deployment, and `blog.hasit.in` must not be included in Worker routes.
See `apps/blog/README.md` for Pages build, DNS, and deploy status/instructions.

### Environment-Driven Identifiers

`GA_ID` and `ADSENSE_CLIENT` live in `wrangler.toml` under `[vars]` and are read through `src/lib/site-config.ts`. Templates no longer hardcode those identifiers.

The old hardcoded template values included a typo'd GA4 ID, `G-NNFPYD7CWQ` instead of `G-NNFPYD7CWG`. That typo meant GA4 was receiving data for a non-existent property. `GOOGLE_CLIENT_SECRET` is a secret and must never be placed in `[vars]`.

### Required Worker Secrets

Set these with `wrangler secret put` before the first deploy:

```bash
npx wrangler secret put TURNSTILE_SECRET
npx wrangler secret put FAUCETPAY_API_KEY
npx wrangler secret put JWT_PRIVATE_KEY
npx wrangler secret put JWT_PUBLIC_KEY
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put FREELLM_API_KEY
npx wrangler secret put ADMIN_PASSWORD   # Only needed until the first admin login
```

`GOOGLE_CLIENT_SECRET` must remain a Worker secret, not a `[vars]` entry.

`ADMIN_PASSWORD` bootstraps the admin panel on a database that has no admin password yet. The first successful login stores a PBKDF2 hash in `trx_settings`, after which the database is authoritative and the secret can be removed. Without it, a fresh deployment refuses admin logins rather than letting the first visitor claim the panel.

### Generate JWT Keys

```bash
openssl ecparam -name prime256v1 -genkey -noout -out private.pem
openssl ec -in private.pem -pubout -out public.pem

npx wrangler secret put JWT_PRIVATE_KEY < private.pem
npx wrangler secret put JWT_PUBLIC_KEY < public.pem
```

---

## 🧪 Phase 4: Local Development & Testing

### Start the Development Server

```bash
npm ci
npm run dev
```

`predev` runs `npm run check:config` before Wrangler starts.

### Local Routing

- `localhost` defaults to the TRX Faucet.
- The auth app is mounted at `/auth/*`, for example `http://localhost:8787/auth/health`.
- Other apps are reachable with the development-only `X-Hasit-Dev-App` header, for example `curl -H "X-Hasit-Dev-App: ai" http://localhost:8787/`. Miniflare rewrites local request URLs to the first `custom_domain` route, so `Host` headers are not reliable in development; the override is ignored in production. `node scripts/smoke.js` exercises the whole matrix against a running `npm run dev`.

### Test Endpoints

| Endpoint | Method | Expected |
|----------|--------|----------|
| `http://localhost:8787/` | GET | TRX Faucet page |
| `http://localhost:8787/admin` | GET | Admin login |
| `http://localhost:8787/api/price` | GET | `{ usd, btc, usd_24h_change }` |
| `http://localhost:8787/api/stats` | GET | `{ totalClaims, totalUsers, totalPaid }` |
| `http://localhost:8787/health` | GET | `{ status: "ok", app: "trx-faucet" }` |
| `http://localhost:8787/auth/health` | GET | `{ status: "ok", service: "auth" }` |

### Test Claim Flow

1. Visit `/`.
2. Enter a valid TRX address (starts with `T`, 34 characters).
3. Complete the Turnstile captcha.
4. Play the memory game (match 6 pairs) - client-side only; it is not a server-side bot gate.
5. Click "Claim your TRX!".
6. Verify the success toast and redirect.

### Package Scripts

| Command | Behavior |
|---------|----------|
| `npm run dev` | Starts Wrangler; `predev` runs the config check |
| `npm run dev:keys` | Creates local development keys |
| `npm run deploy` | Deploys the Worker; `predeploy` runs config check, typecheck, and tests |
| `npm run deploy:dry` | Runs the config check and a Wrangler dry run |
| `npm run db:migrate` | Runs migrations against local D1 |
| `npm run db:migrate:local` | Runs migrations against local D1 |
| `npm run db:migrate:remote` | Runs migrations against remote D1 |
| `npm run check:config` | Checks configuration invariants |
| `npm run build:apps` | Builds and stages the available SPA assets |
| `npm run typecheck` | Runs TypeScript; `pretypecheck` runs the config check |
| `npm test` | Runs the Node built-in test runner; tests include cache, route, Games, Finance, and Quiz integration checks |
| `npm run lint` | Runs ESLint on `src/` |
| `npm run check` | Runs typecheck, tests, and the deployment dry run |

---

## 📋 Phase 5: CI/CD Pipeline

`.github/workflows/deploy.yml` is a Workers pipeline. It runs on pushes to `main` and on manual `workflow_dispatch` events, with `contents: read` permission.

### `deploy` Job

The deploy job runs on `ubuntu-latest` and executes these steps in order:

1. `actions/checkout@v4`
2. `actions/setup-node@v4` with Node 22 and the npm cache
3. `npm ci`
4. `npm run typecheck`
5. `npm test`
6. `npm run deploy:dry`
7. `cloudflare/wrangler-action` pinned to a commit SHA, with `command: deploy` and `wranglerVersion: 4.166.0`

Wrangler 4.166.0 and `@cloudflare/workers-types` 5.20261121.1 are pinned in `package.json` to the versions tested locally. The action receives `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from GitHub secrets.

### `migrate` Job

Migrations are a separate manual job. The job runs only when the event is `workflow_dispatch` and the `run_migrations` boolean input is `true`; the migration step has the same explicit guard.

A deploy must never be able to mutate the D1 schema, so a normal push to `main` can never run migrations.

### Required GitHub Secrets

| Secret | Description |
|--------|-------------|
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token with Workers, D1, and Durable Objects permissions |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |

---

## ✅ Phase 6: Verification Checklist

### Automated Checks

- [x] `npm run check:config` passes
- [x] Root `npm run typecheck` passes after current Worker integrations
- [x] Root `npm test` passes (49 tests after current integrations)
- [x] Root `npm run lint` passes
- [x] Games typecheck and production build pass
- [x] Fitness static export and typecheck pass
- [x] `npm run deploy:dry` succeeds after Finance/Quiz API integrations

### Manual Pre-Deployment Checks

- [ ] Verify Worker custom domains are detached from previous owners before deployment; do not transfer `blog.hasit.in` from Pages
- [x] Keep `blog.hasit.in` attached to the separate `blog-hasit-in` Pages project; live hostname verified
- [ ] All required Worker secrets are set
- [ ] JWT keys are generated and set
- [ ] Google OAuth is configured (redirect URI: `https://auth.hasit.in/callback`)
- [ ] `npm run db:migrate:remote` completes successfully
- [ ] The first Worker deployment succeeds

### Post-Deployment Checks

- [ ] `https://trx.hasit.in` loads the faucet page
- [ ] `https://trx.hasit.in/admin` shows the login page
- [ ] `https://trx2.hasit.in/` redirects to `https://trx.hasit.in/`
- [ ] `https://auth.hasit.in/health` returns OK
- [ ] Claim flow works end-to-end
- [ ] Admin login works
- [ ] Referral links work (`?r=ADDRESS`)
- [ ] Price ticker updates
- [ ] Dark/light theme toggles
- [ ] All configured subdomains resolve

### Subdomain Verification

| Host | Expected Response |
|------|-------------------|
| `hasit.in` | Portfolio HTML |
| `www.hasit.in` | Portfolio HTML |
| `trx.hasit.in` | HTML faucet page |
| `trx2.hasit.in` | 308 redirect to `trx.hasit.in` |
| `ai.hasit.in` | Hasit AI SPA; `/api/*` and `/v1/*` use mounted Worker handlers (`freellm.hasit.in` is a 308 alias) |
| `blog.hasit.in` | Static blog served by the separate Cloudflare Pages project (`apps/blog`) |
| `quiz.hasit.in` | 308 redirect to `quizify.hasit.in` |
| `quizify.hasit.in` | Quizify SPA + Worker `/api` routes |
| `validate-llm.hasit.in` | 308 redirect to `ai.hasit.in/validate` |
| `interview.hasit.in` | Interview SPA + Worker `/api` routes |
| `auth.hasit.in/health` | `{ "status": "ok", "service": "auth" }` |

---

## 🐛 Known Issues & Workarounds

| Issue | Workaround |
|-------|------------|
| D1 100MB limit | Monitor size; archive old claim logs |
| Cloudflare KV limit | No request-path KV reads/writes remain; keep the 1,000 calls/day cap as a constraint for future changes |
| Turnstile localhost | Use `localhost` in the Turnstile dashboard |
| Google OAuth localhost | Add `http://localhost:8787` to authorized redirect URIs |
| ES256 key format | Must be PKCS8 (private) / SPKI (public) PEM |
| Existing Pages custom domains | If the old Pages project still owns any `*.hasit.in` domain, remove or transfer it before deploying Worker routes, or route creation will conflict |

---

## 📝 Remaining Manual Steps

1. Verify Worker custom domains exclude `blog.hasit.in`; verify the Pages project owns the blog custom domain and its DNS CNAME is active.
2. Reconcile the legacy root FreeLLM schema with the imported upstream migration chain; inspect the actual D1 schema read-only and prepare a data-preserving migration plan before any D1 changes.
3. Configure the required Worker secrets, including Hasit AI's `ENCRYPTION_KEY`, `ADMIN_PASSWORD` on a fresh database, and `FREELLM_API_KEY` (legacy variable name).
4. Review and apply production D1 migrations only after an explicit production change window.
5. Perform deployment, DNS cutover, and legacy-service retirement only after explicit approval.

---

## 🎯 Success Criteria

**Definition of Done**:

1. **Automated:** `npm run typecheck` passes with 0 errors, and `npm test` passes.
2. **Manual:** `npm run dev` starts the Worker on `localhost:8787` with the TRX Faucet as the default app.
3. **Manual:** All configured Hasit.in routes respond correctly.
4. **Manual:** The TRX faucet claim flow works end-to-end.
5. **Manual:** The admin panel is functional.
6. **Automated:** CI deploys the Cloudflare Worker on push to `main` after typecheck, tests, and a dry run.
7. **Manual:** Cloudflare secrets are configured, remote migrations are applied, and the first deploy is verified.

---

**Generated**: 2026-11-21
**For**: Implementation and production deployment
**Status**: Code checks pass; production setup remains manual
