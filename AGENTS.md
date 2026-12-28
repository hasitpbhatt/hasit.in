# AGENTS.md - Agent Guidance for hasit.in

This document provides guidance for AI agents working on the hasit.in codebase.

## Project Overview

hasit.in uses a unified Cloudflare Worker for application subdomains, with the static blog
maintained in this repository and deployed separately to Cloudflare Pages:
- Frozen TRX legacy app - isolated on its own subdomain (crypto rewards, admin, user pages); it is not part of the hasit.in brand surface
- **ai.hasit.in** - Hasit AI (AI chat interface with shared model pool, models, providers; `freellm.hasit.in` is a 308 alias)
- **fitness.hasit.in** - Fitness tracker mounted directly in the unified Worker
- **quizify.hasit.in** - Quizify study notebook (SPA + `/api/chat`, `/api/fetch`, `/api/book-summary`; `quiz.hasit.in` is a 308 alias)
- **validate-llm.hasit.in** - Legacy alias; Worker redirects with 308 to `ai.hasit.in/validate`
- **interview.hasit.in** - Interview app (Vite SPA + Worker API)
- **auth.hasit.in** - Authentication (Google OAuth, session management)
- **blog.hasit.in** - Static blog (`apps/blog/`), separate Cloudflare Pages deployment
- **hasit.in** / **www.hasit.in** - Portfolio (main landing page)

## Architecture

- **Worker + Pages**: Worker-backed apps are served by one Worker (`src/index.ts`); the blog is a separate Pages deployment from the same repository
- **Hono Framework**: Each app is a Hono router mounted by hostname
- **Static Assets**: Served via Cloudflare Assets binding from `public/` and `public/_spa/`
- **D1 Database**: SQLite database for persistent data (users, claims, keys, etc.)
- **Durable Objects**: AuthState (sessions), RateLimiter (per-key rate limiting)

## Key Files

### Core
- `src/index.ts` - Main Worker entry point, hostname routing, security headers
- `src/env.ts` - Environment type definitions
- `wrangler.toml` - Cloudflare Worker configuration (routes, bindings, vars)

### Apps (src/apps/)
- `trx/` - isolated TRX legacy routes (claim, admin, api, user pages)
- `ai/` - Hasit AI chat, model pool, and API
- `fitness/` - Fitness tracker (SPA + Worker API)
- `quizify/` - Quizify (SPA + chat/fetch/book-summary API)
- `apps/blog/` - Static blog source/export and Pages config (not mounted in the Worker)
- `portfolio/` - Main landing page

### Middleware (src/middleware/)
- `security.ts` - IP/Country/ASN bans, VPN/proxy detection
- `security-headers.ts` - CSP, HSTS, frame-ancestors, Permissions-Policy
- `session.ts` - JWT sessions, CSRF, flash messages

### Auth (src/lib/auth/)
- `jwt.ts` - ES256 JWT signing/verification with key derivation
- `routes.ts` - OAuth routes (Google, callback, logout)
- `auth-state.ts` - Durable Object for session state

### Database (src/lib/db/)
- `queries.ts` - Type-safe query helpers (non-TRX domains)
- `trx-queries.ts` - isolated TRX legacy query helpers

## Build & Deploy

```bash
# Install dependencies
npm ci

# Type check
npm run typecheck

# Run tests
npm test

# Build all SPA apps (copies to public/_spa/)
npm run build:apps

# Dry-run deploy (config check + SPA build + wrangler deploy --dry-run; typecheck and tests run separately in CI)
npm run deploy:dry

# Full deploy
npm run deploy
```

## Testing

- Tests are in `tests/*.test.ts`
- Run with `npm test` (uses Node.js native test runner)
- Tests cover: host routing, JWT, rate limiting, the AI gateway, SSRF guard, security
- `validator-proxy.ts` is exercised by the Hasit AI suite (`npm --prefix apps/ai test`), not the root runner
- `apps/blog/` has no test suite; `tests/worker-routes.test.ts` guards its deploy hazard (blog host stays off Worker routes)

## Security

- All responses include security headers (CSP, HSTS, frame-ancestors: none, Permissions-Policy)
- IP/Country/ASN ban lists loaded from D1 (trx_settings table)
- VPN/proxy detection via NastyHosts (cached 7 days)
- Rate limiting via Durable Object (fixed window)
- JWT ES256 with derived public key fallback
- CSRF protection on state-changing operations

## Adding a New Subdomain App

1. Create `src/apps/<name>/index.ts` exporting a Hono app
2. Add to `APP_ROUTES` in `src/index.ts`
3. Add route to `wrangler.toml` routes array
4. If SPA: add build step to `scripts/build-apps.js`
5. Update sitemap generation in `scripts/build-apps.js`
6. Add tests in `tests/`

## Environment Variables (wrangler.toml [vars])

- `ENVIRONMENT` - "production" or "development"
- `GA_ID` - Google Analytics measurement ID
- `ADSENSE_CLIENT` - AdSense publisher ID
- `TURNSTILE_SITE_KEY` - Turnstile site key for bot protection
- `GOOGLE_CLIENT_ID` - Google OAuth client ID
- `GOOGLE_REDIRECT_URI` - OAuth redirect URI

## Secrets (set via `wrangler secret put`)

- `TURNSTILE_SECRET` - Turnstile secret key
- `FAUCETPAY_API_KEY` - FaucetPay API key for payouts
- `JWT_PRIVATE_KEY` - ES256 PEM private key
- `JWT_PUBLIC_KEY` - ES256 PEM public key (optional, derived if missing)
- `GOOGLE_CLIENT_SECRET` - Google OAuth secret
- `FREELLM_API_KEY` - Default upstream API key for Hasit AI (Gemini)
- `FREELLM_MODEL` - Default model (gemini-2.5-flash)
- `ENCRYPTION_KEY` - Hasit AI admin pool-key encryption key

## Common Patterns

### AI backend (one implementation)

Every app calls models through `src/lib/ai/client.ts`. The client dispatches
into `apps/ai/functions/v1/[[route]].ts` — the exact `v1App` that serves
`https://ai.hasit.in/v1` — in-process, so auth, rate limiting, metering and the
provider pool are the same code everywhere. No app may call a provider endpoint
or hold a provider key; `tests/ai-client-only.test.ts` enforces this. The
gateway's own `apps/ai/functions/` provider layer is the only exception.


### Database Queries
Use the query helpers in `src/lib/db/queries.ts` (non-TRX) and `src/lib/db/trx-queries.ts` (TRX faucet) for type-safe database access.

### Adding Routes
Each app uses Hono. Mount at root in `src/apps/<name>/index.ts`.

### Static Assets
Place in `public/` for root domain or `public/_spa/<app>/` for subdomain SPAs.

### Authentication
Use `authMiddleware(appName)` from `src/lib/auth` to protect routes.

## CI/CD

- `.github/workflows/deploy.yml` - Deploys on push to main
- `.github/workflows/pr-gate.yml` - Runs lint, typecheck, test, deploy:dry on PRs
- Migrations are manual (workflow_dispatch with run_migrations=true). `scripts/migrate.js` replays the full migration directory and is not idempotent — do not run it against remote; the deploy workflow applies versioned migrations individually.

## Troubleshooting

### Type Errors
Run `npm run typecheck` to see full TypeScript errors.

### Build Failures
Check `scripts/build-apps.js` for app-specific build commands.

### Deploy Issues
Run `npm run deploy:dry` to validate before deploying.

### Local Development
```bash
npm run dev:keys  # Generate local JWT keys
npm run dev       # Start wrangler dev server
```

## Code Style

- TypeScript strict mode
- ESLint with @typescript-eslint
- No unused variables (warning)
- Prefer explicit types over `any`

## Agent Skills (pragmaplaybook)

This repo should use the discipline from `hasitpbhatt/pragmaplaybook` for agent work. Before acting, load the relevant skill:

- PR review: read `skills/pr-review/SKILL.md` first.
- Debugging: read `skills/debug/SKILL.md` first.
- TDD development: read `skills/tdd/SKILL.md` first.
- System design: read `skills/system-design/SKILL.md` first.
- Incident response: read `skills/incident-response/SKILL.md` first.

Prefer `.github/github-app.yml` with an `instructions:` block so agents auto-load these skills. Skills are read-only guidance; nothing here executes code.

## Performance Notes

- Static assets served free via Cloudflare Assets (no Worker invocation)
- SPA apps in `public/_spa/`; `run_worker_first` is an array keeping `/_spa/*`, `/assets/*` and `/apps*` behind the Worker, while root static assets are served directly from `public/_headers`
- D1 queries use prepared statements
- Rate limiter uses Durable Object for distributed counting
- Security settings cached 5 minutes

---

*This file helps AI agents understand the codebase structure and conventions.*
