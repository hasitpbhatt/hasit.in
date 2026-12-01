# AGENTS.md

## Deployment

- NEVER deploy (`npm run deploy`, `wrangler pages deploy`, `wrangler deploy`, or any command publishing to Cloudflare) without explicit user permission for that specific deploy.
- Building, typechecking, linting, local dev server, and local D1 migrations need no approval.
- Never commit or create branches unless requested.

## Project

Fitness tracker: React 19 + TypeScript 6 + Vite 8 frontend; Hono 4 Cloudflare Pages Functions backend; D1 SQLite; Tailwind CSS 3; React Router 7. Production origin: `https://fitness.hasit.in`.

Members log workouts, nutrition, sleep, water, and custom activities. Features include timezone-aware streaks, goals, badges, macro targets, habits, measurements, food database, meal plans, notifications, leaderboard, admin analytics, entitlements, rewards, offline mutation queue, and AI scan/coach tools.

## Important Paths

- `src/pages/` — Dashboard, Log, Coach, Foods, MealPlan, Measurements, Achievements, Leaderboard, admin pages
- `src/components/log/` — Dashboard logging widget
- `src/components/food/ScanFoodModal.tsx` — Photo/text meal scan UI
- `src/components/EditLogModal.tsx` — Log editing
- `src/lib/api.ts` — API wrapper, idempotency, IndexedDB offline queue
- `src/lib/timezone.ts` — Local dates and timezone helpers
- `src/lib/types.ts` — Shared frontend types
- `functions/app.ts` — Hono route composition
- `functions/routes/` — Auth, fitness, scan, coach, foods, meal plans, habits, measurements, profile, preferences, notifications, analytics, entitlements, rewards, privacy, admin
- `functions/lib/` — Session, crypto, validation, D1 helpers, profile, preferences, quotas, rewards
- `migrations/` — D1 migrations `0001` through `0022`
- `docs/business-model.md` — Revenue/reward assumptions
- `docs/data-lifecycle.md` — Storage, export, deletion, retention limits

## AI Routing

All AI requests proxy through `https://freellm.hasit.in/v1`. Each member uses a provisioned member token; no shared service key.

| Feature | Model variable | Current model |
|---|---|---|
| Coach and preference extraction | `FREELLM_TEXT_MODEL` | `nemotron-3-ultra-550b-a55b` |
| Photo scan | `FREELLM_VL_MODEL` | `nemotron-3-5-super-vl` |
| Text estimate, food search, refine | `FREELLM_FOOD_TEXT_MODEL` | `nemotron-3-5-lightning` |

Tokens are encrypted at rest in `fitness_profiles`; `FITNESS_DATA_KEY` is preferred, `GOOGLE_CLIENT_SECRET` is fallback.

## Product Rules

- Free tier: manual logging, food DB, meal plans, habits, measurements.
- Plus/Coach: AI scan, text estimate, refine, food search, coach.
- Admins retain AI access.
- AI quotas: 20 scans and 20 coach messages per member per confirmed local day.
- Store dates as `YYYY-MM-DD` in confirmed member timezone. First confirmation backfills prior logs.
- Never store raw coach transcript in D1. Preferences store only bounded structured values.
- Never store meal photos in this repository/database path.
- Keep input validation, auth, admin checks, idempotency, optimistic rollback, and security headers intact.

## Database Areas

- Core: `fitness_logs`, `fitness_profiles`, `fitness_goals`, `daily_streaks`, `daily_checkins`, `user_badges`, `fitness_badges`
- AI: `fitness_scan_usage`, `fitness_scan_ledger`, `fitness_coach_usage`, `fitness_preferences`, `fitness_preference_updates`
- Product: `foods`, `meal_plan_foods`, `habits`, `fitness_measurements`
- Access: `fitness_entitlements`, `fitness_reward_config`, `fitness_reward_ledger`
- Operations: `fitness_events`, `app_notifications`
- Shared FreeLLM table: `freellm_api_tokens`

## Commands

```bash
npm run dev
npm run dev:pages
npm run typecheck
npm run lint
npm run build
npm run verify
npm run test:e2e
wrangler dev
npm run db:migrate:local
npm run db:migrate:remote
```

`npm run verify` currently passes 207 checks. `npm run lint` passes with warnings; do not claim warning-free lint until warnings are removed.

## Current Known Follow-ups

- P2 Log UX: field transitions, type selector layout, LogForm extraction.
- Web Push VAPID configuration is not set.
- Reward expiry scheduler is not implemented; lazy entitlement expiry exists.
- Public privacy notice and third-party retention terms need verified policy decisions.
- E2E coverage remains limited compared with backend verification coverage.

## Environment

Production vars live in `wrangler.toml`. Local secrets live in ignored `.dev.vars`, based on `.dev.vars.example`. Never commit secrets, `.dev.vars`, `.wrangler/`, or generated `dist/`.
