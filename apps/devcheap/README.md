# DevCheap integration handoff

The current DevCheap working-tree snapshot is preserved in `site/` (excluding its
Git metadata, CNAME, dependency lockfile, CI configuration, and local validation
scratch files). Static pages are staged into the monorepo asset bundle; API
functions still use the Pages origin until their KV and secrets are migrated.

## Remaining runtime integration

1. `scripts/build-apps.js` runs the site's
   `scripts/build.js` and `scripts/generate-llmstxt.js` with `apps/devcheap/site`
   as the working directory, then copies the complete publish tree into
   `public/_spa/devcheap/`. It must include root-level files and directories
   (`.well-known`, `api` static data, category/deal pages, `css`, `data`, `js`,
   `images`, `r`, etc.), not just `index.html`. Use collision checks rather than
   overwriting existing output.
2. `devcheap` is in the private SPA asset mapping in
   `src/lib/host-routing.ts`, and remove it from the Pages-proxy classification
   set. Keep the external host mapping for `devcheap.click`.
3. The Pages Functions endpoints `/api/track-click`,
   `/api/subscribe`, `/api/unsubscribe`, and `/auth.md`. Static paths (including
   `/.well-known/*`) can be served by the asset binding. Subscription requires
   `SUBSCRIBERS` KV, `RESEND_API_KEY`, `RESEND_FROM`, `RESEND_SEGMENT_ID` (or
   `RESEND_AUDIENCE_ID`), and `TURNSTILE_SECRET_KEY`; add/bind these explicitly
   before enabling the newsletter. Click tracking also uses `SUBSCRIBERS` KV.
4. Add checks that build output contains the root page and representative nested
   paths, test the local app-route behavior, and assert the DevCheap host no
   longer calls the Pages origin.

The Pages `_middleware.js` also negotiates HTML-to-Markdown for `Accept:
text/markdown` and has Pages-specific request handling. It is not automatically
executed by Cloudflare Worker Assets; port that behavior only if it is still a
required contract. `_headers` is also a Pages deployment file and is not
automatically applied to Worker Assets.

## Checks

Run site checks from `apps/devcheap/site` after
installing its dev dependencies:

```sh
npm test
npm run validate:jsonl
npm run build
```

Then integration checks in the monorepo should include:

```sh
npm run typecheck
npm test
npm run build:apps
```
