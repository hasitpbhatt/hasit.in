# Fitness Tracker

React + TypeScript fitness tracker with Cloudflare Pages Functions, Hono, D1 SQLite, and timezone-aware daily logging.

Production: `https://fitness.hasit.in`

## Features

- Workout, nutrition, sleep, water, and custom activity logging
- Edit/delete logs within seven-day correction window
- Macro targets, quick-add macros, food database, manual food logging
- AI meal estimates from photo or text, clarification questions, refine flow, and food search
- Grounded AI coach using recent logs, targets, streak, and saved food preferences
- Seven-day vegetarian/non-vegetarian meal plans scaled to member targets
- Habits: water, protein, sleep, stretch
- Weight, waist, hips, and arms measurements
- Timezone onboarding, local-day streaks, badges, leaderboard
- Offline mutation queue with IndexedDB persistence and idempotency keys
- Hindi, Gujarati, and English translations
- Admin member directory, access tiers, notifications, analytics, and reward ledger
- Data export and confirmed deletion controls

## Stack

- React `19.2.8`, React Router `7.18.4`
- TypeScript `6.0.2`, Vite `8.3.0`, Tailwind CSS `3.4.19`
- Hono `4.13.13`, Cloudflare Workers Types, Wrangler `4.86.0`
- D1 SQLite and KV sessions
- Playwright E2E, oxlint

## Architecture

```text
Browser
  └─ React app (/src)
       └─ /api/* same-origin requests
            └─ Hono Pages Functions (/functions)
                 ├─ D1: fitness data and quotas
                 ├─ KV: sessions, OAuth state, rate limits
                 └─ freellm.hasit.in: member-token AI calls
```

Frontend routes are in `src/pages`. Backend route modules are in `functions/routes`. Shared backend helpers are in `functions/lib`. D1 migrations are in `migrations`.

## AI Access

AI uses per-member FreeLLM tokens. Fitness has no shared FreeLLM service key.

| Feature | Environment variable | Model |
|---|---|---|
| Coach and preference extraction | `FREELLM_TEXT_MODEL` | `nemotron-3-ultra-550b-a55b` |
| Photo scan | `FREELLM_VL_MODEL` | `nemotron-3-5-super-vl` |
| Text estimates, food search, refine | `FREELLM_FOOD_TEXT_MODEL` | `nemotron-3-5-lightning` |

AI limits: 20 meal estimates and 20 coach messages per member per confirmed local day. Plus/Coach access is required; admins retain access.

Meal estimates are ranges and remain editable before logging. Raw photos and coach transcripts are not stored by Fitness. Structured preferences are bounded and user-editable.

## Local Setup

Requirements: Node.js, npm, Wrangler, Google OAuth credentials for full auth testing.

```bash
npm install
Copy-Item .dev.vars.example .dev.vars
npm run dev
```

Frontend-only Vite runs on its default port. Full local Pages + Functions stack:

```bash
npm run dev:pages
```

Configure local secrets in `.dev.vars`. Do not commit that file. Production variables are in `wrangler.toml`; production secrets use Wrangler secret storage.

## Database

Apply local D1 migrations:

```bash
npm run db:migrate:local
```

Apply remote migrations only during an approved migration window:

```bash
npm run db:migrate:remote
```

Current migration set: `0001_initial_fitness.sql` through `0022_staple_lock.sql`.

## Verification

```bash
npm run typecheck
npm run lint
npm run build
npm run verify
npm run test:e2e
```

`npm run verify` currently passes 207 backend/integration checks. `npm run lint` passes with existing warnings. E2E tests use Playwright and may need a running local app.

## Deployment

Deployment is intentionally not documented as an executable workflow here. Never run `npm run deploy` or any Cloudflare publishing command without explicit user permission for that specific deploy.

## Documentation

- `AGENTS.md` — Repository instructions and architecture notes for coding agents
- `docs/business-model.md` — Ad-supported/reward-funded model and legal open items
- `docs/data-lifecycle.md` — Data export, deletion, storage, and retention behavior
- `PLAN.md` — Historical/living product plan; verify operational claims against current code before relying on them
- `TRUST_AUDIT.md` — Trust/security audit findings
- `UX_AUDIT_REPORT.md` — UX audit findings

## Known Follow-ups

- P2 Log UX: field transitions, type selector layout, LogForm extraction
- Web Push VAPID keys are not configured
- Reward expiry scheduler is not implemented; lazy entitlement expiry exists
- Public privacy notice and external-provider retention terms need verified policy decisions
- E2E coverage is narrower than backend verification coverage
