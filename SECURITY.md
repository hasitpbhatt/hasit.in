# Security Policy

## Scope

The unified Worker (hasit.in plus the application subdomains: ai, trx, fitness,
quizify, interview, auth) and the blog Pages project (`apps/blog/`).

## Reporting a vulnerability

Use GitHub private security advisories (Security → Report a vulnerability)
instead of a public issue. Include the affected hostname, a minimal
reproduction, and the request/response if relevant.

Please do not run automated scanners against production endpoints.

## Handling secrets

Secrets are set with `wrangler secret put` and never committed. `[vars]` in
`wrangler.toml` holds public values only (site keys, client IDs). Local
development uses `.dev.vars`, which is gitignored.
