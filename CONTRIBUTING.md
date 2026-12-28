# Contributing

Read `AGENTS.md` first — it documents the architecture, the app map, and the
repo conventions.

## Setup

```bash
npm ci
npm --prefix apps/ai ci
npm run dev:keys   # local ES256 keys into .dev.vars
npm run dev        # http://localhost:8787
```

## Before opening a PR

The PR gate runs exactly this:

```bash
npm run lint        # eslint (src)
npm run typecheck
npm test            # root suites; Hasit AI has its own: npm --prefix apps/ai test
npm run build:apps
npm run deploy:dry
```

## Notes

- Migrations are applied manually through the deploy workflow
  (workflow_dispatch with run_migrations). Do not run `scripts/migrate.js`
  against remote: it replays the full directory and is not idempotent.
- `blog.hasit.in` is a separate Pages deployment — never add it to the Worker
  `routes` in `wrangler.toml` (`tests/worker-routes.test.ts` enforces this).
- The new-subdomain-app checklist lives in `AGENTS.md`.
