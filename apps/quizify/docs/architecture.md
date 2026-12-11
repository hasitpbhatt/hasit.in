# Quizify Architecture

> Current-system reference for AI agents and contributors.
> Product strategy lives in [`docs/roadmap.md`](./roadmap.md).

## What the product is today

Quizify is a **guided study notebook**, not a graph canvas. A learner pastes a URL or topic; the app fetches or generates source material, builds a short concept outline, expands each concept with explanations and quizzes, and presents a linear, progressive notebook experience with optional narration.

Public positioning and Year-1 sequencing are defined in the roadmap. The public brand name is expected to change; treat **Quizify** as the internal codename until the naming sprint completes.

## Stack

- **Runtime:** Vite 5 + React 18 + TypeScript (`"type": "module"`)
- **State:** Zustand (`settingsStore`, `sessionStore`, `notebookStore`, toast/latency helpers)
- **Persistence:** IndexedDB via `idb` — DB `quizify` v2, stores `source_cache` and `sessions`
- **UI:** Linear notebook / card journey in `src/features/canvas/` (desktop + `MobileFocusView`)
- **LLM:** `/api/chat` in the unified `hasit.in` Worker forwards to the Hasit AI gateway (`ai.hasit.in/v1`) with the app's `fl_` token (`src/lib/llm/providers.ts`, `chat.ts`)
- **Fetch:** Server-side URL proxy `/api/fetch` (Vite dev proxies `/api` to the Worker)
- **Tests:** Vitest + jsdom + Testing Library; Playwright e2e under `tests/e2e/`

## App flow

`src/app/App.tsx` orchestrates three pages:

1. **welcome** → `WelcomeModal`
2. **progress** → `Toolbar` + `ProgressScreen` (optional generated-content preview)
3. **canvas** → `Toolbar` + `CanvasPage` (notebook / mobile focus)

`handleGenerate(url)`:

```
fetchSourceContent(url)
  → outline via chat() + parseOutline()
  → createSession + select
  → setPage('canvas')
  → runPipeline(...)   // concept shells → parallel content → chain → summary
  → select(session.id) // re-pin after concurrent store updates
```

Non-abort errors return the user to welcome with a surfaced message.

## Pipeline (`src/lib/pipeline.ts`)

1. Phase 0 — push concept shells, persist once
2. Phase 1 — bounded concurrency (default 3) for content + quizzes; mutex around `persist()`
3. Phase 2 — inter-concept progression edges / ordering
4. Phase 3 — summary + final quiz (non-fatal)

Failed concepts can be skipped or retried; abort propagates.

## Fetch strategy

1. **IndexedDB cache** — `source_cache`, 24h TTL
2. **Server proxy** — `/api/fetch` on the unified Worker (Vite proxies `/api` in dev), CORS-safe server fetch
3. **LLM subject fallback** — `extractSubjectFromUrl()` + `fetchSubjectFromLlm()` when proxy fails or input is a topic

Generated fallback content must be labeled and confirmed before continuing.

## Data model (high level)

- `Session` — id, name, url, hostname, persona, timestamps, nodes, edges, scores
- `CanvasNode` / `NodeData` — concept | quiz | note | summary
- Quiz formats — multipleChoice, trueFalse, shortAnswer, freeText, fillBlank, ordering
- Attempts live on quiz data; progression/review helpers in `progression.ts` and `learningProgress.ts`

## Store gotchas (do not regress)

1. Always `await createSession` and `await select` before and after `runPipeline`.
2. `sessionStore` uses updater-form `set((state) => ...)` and IDB-fresh reads in `updateCurrent`.
3. Pipeline concurrent writes must stay mutex-serialized.
4. Summary failure is intentionally non-fatal.
5. Empty canvas usually means a store race or missing `updateCurrent`, not a render bug.
6. Mobile uses `MobileFocusView` — debug that path on small viewports.

## Backend surfaces

| Endpoint | Role | Known gap |
|----------|------|-----------|
| `src/apps/quizify/index.ts` `POST /api/chat` | Requires a Google session scoped to Quizify and forwards its bearer token to the AI gateway; ignores the client model | Learner's Hasit AI balance and quotas |
| `GET /api/fetch` | Server-side URL fetch through the shared SSRF guard | Account-scoped quotas |
| `GET /api/book-summary` | Blinkist/Wikipedia fetch with an Exa fallback | Account-scoped quotas |

## Analytics

`src/lib/analytics/events.ts` currently stores a small local ring buffer. Roadmap Phase 0 requires full funnel, cost, quality, and retention telemetry.

## Docs map

| Doc | Purpose |
|-----|---------|
| [`docs/roadmap.md`](./roadmap.md) | Canonical strategy, metrics, sprints, gates |
| [`docs/architecture.md`](./architecture.md) | Current system wiring (this file) |
| [`AGENTS.md`](../AGENTS.md) | Short agent cheat sheet |
