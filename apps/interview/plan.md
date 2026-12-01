# interview.hasit.in — Plan MD (Locked P0)

## 1. Goal
Private Candidate OS for 2 users (hasit, monika) — `Text + JD Link + Browser STT/TTS (auto-play) + Type & Read + Memory + Cheatsheet PDF` on free Cloudflare Pages + D1.

## 2. Non-Goals (Do NOT Build)
- No Google OAuth, no R2, no multi-tenant beyond 2, no payments, no public portfolio, no video, no job board, no analytics. LLM = Mistral approved. Any addition needs explicit approval.

## 3. Stack
- Next.js 15 App Router (static) + Tailwind + TS
- Cloudflare Pages + Functions + D1 `c9337b7b-c8f9-4e79-a59c-403807207bdd` (reuse hasit-in-games, new tables `interview_*`)
- Browser: Web Speech API (STT: SpeechRecognition, TTS: speechSynthesis), IndexedDB cache
- PDF: jsPDF + html2canvas, Markdown via react-markdown

## 4. Auth (Static 2 Users)
- Users: `hasit`, `monika` — random 12-char passwords generated at build, bcrypt hashed in `interview_users`, plain shown once.
- Flow: POST /api/auth/login -> bcrypt.compare -> httpOnly cookie (D1 session) -> /api/auth/me guards all. All queries `WHERE user_id = ?`.
- User identity is private. Do NOT display usernames in UI. Session is implicit after login.
- Prod and local are same: same D1 `c9337b7b-c8f9-4e79-a59c-403807207bdd`, same `AUTH_SECRET` (`23539e...`), same `interview_users` hashes. Seed both via `wrangler d1 execute interview --local --file=scripts/init-d1.sql` and `--remote` with same real hashes (hashes not committed, only placeholder in repo; real hashes in `.env.local`/`.dev.vars` gitignored and D1).

## 5. Data Model (D1)
- interview_users(id, username UNIQUE, password_hash, display_name)
- interview_profiles(user_id, facts JSON)
- interview_stories(id, user_id, title, star JSON, tags JSON)
- interview_sessions(id, user_id, jd_text, jd_url, coverage JSON, cheatsheet_json, created_at)
- interview_transcripts(id, session_id, user_id, question, answer, duration)

## 6. Core Capabilities (Must Not Deviate)
### A. Type & Read (Explicit)
- **Type:** Every Q has editable textarea (STT fills it, user can type/edit before Save). Cheatsheet editable before PDF.
- **Read:** Every Q has 🔊 TTS auto-play on load + Replay + Mute. Cheatsheet has 🔊 Read Aloud. Transcript readable at /prep/[id] + /memory.
- Fallback: If STT/TTS unsupported -> text-only still fully functional.

### B. JD Intake
- Input: Paste JD text OR Paste career URL -> Function fetch (bypass CORS) -> editable textarea. Keyword parser (regex) extracts skills. No LLM.

### C. Voice UX (Human Practice)
- Unlock: `▶ Start Interview` click enables autoplay.
- Loop: Q loads -> TTS auto-speaks (rate 0.95) -> auto-listen 0.8s later -> STT interim -> silence 2s -> ready to Save. Barge-in cancels TTS. Controls: Pause, Mute persisted, Replay, Push-to-Talk.
- Chat view always open. Type & Read always available.

### D. Adaptive Q&A
- Bank: 12 common + JD keyword-mapped + gaps from Memory. 8-10 Qs/session, one at a time, progress bar, timer 2:00, 1-line feedback (time, filler, metric missing).

### E. Memory
- Per-user, visible/editable at /memory. Promote answer -> Story (STAR template). No black-box auto.

### F. Cheatsheet
- Template: Header, Pitch, Coverage Map, Top 8 Q->STAR bullets, Gaps, Questions to ask. Export: PDF + Markdown + Print. Per-user isolated.

### G. Debrief
- /debrief/[id]: What was asked? What stumped? Updates gaps.

## 7. IA & Routes
- /login, /, /prep, /prep/[id], /memory, /stories, /cheatsheet/[id], /debrief/[id]

## 8. Phases & Acceptance
- P1 (Day1-2): D1 CREATE + seed hasit/monika + login + guard -> PASS: login as hasit != monika data
- P2 (Day3-5): JD + text Q&A + Memory -> PASS: paste JD -> 8 Qs -> save answers -> memory shows stories
- P3 (Day6-7): STT/TTS auto-play + type fallback -> PASS: Start Interview speaks Q, mic fills textarea, mute persists
- P4 (Day8-10): Cheatsheet PDF + debrief -> PASS: Generate PDF downloads, per-user isolation verified

## 9. Risks & Guards
- CORS fail -> paste fallback. STT fail -> editable text. Autoplay block -> Start click unlock. D1 limit -> TEXT JSON, no R2.
- Dev-first only. No commits/PRs without explicit ask.

## 10. Change Log
- Any scope change must update this MD + get hasit approval. No silent deviation.
- 2026-08-23 (Prod parity, approved): Prod and local are same — same D1 `c9337b7b…`, same `AUTH_SECRET`, same `AUTH_HASIT_HASH`/`AUTH_MONIKA_HASH` (rotated to `MFpDEZWqGStP`/`niPGbLUEtLkr` `b33eh...`/`Ck53...` after old hashes were public in `d65e56e`). Hashes not committed; placeholder in `scripts/init-d1.sql` and `lib/auth.ts` env fallback only; seed via `wrangler d1 execute --local/--remote`.
- 2026-08-23: D1 re-enabled for auth (protect MISTRAL_API_KEY). `interview_users(id, username UNIQUE, password_hash)` + `interview_sessions` for httpOnly cookie. Passwords for hasit/monika (12-char, bcrypt). `POST /api/auth/*` guards `/api/llm` + `/api/jd/fetch`. Browser localStorage still holds sessions/stories — D1 is auth-only, no R2.
- 2026-08-22: LLM approved — Mistral (`mistral-small-latest`) via server-side routes only; tasks = JD-tailored questions + cheatsheet generation; mandatory local fallbacks; old prep sessions purged (schema v2).
- 2026-08-22: D1 removed entirely (tables dropped, binding removed). Storage = browser memory only (localStorage). Mock login client-side. Schema v3: multi-round sessions.
- 2026-08-22 (P0, approved): Don Norman journey revisit. Login clarified as username-only mock (password field removed, "no password stored" signifier). `/prep` dashboard-ified — Recent sessions list above the requirement/candidate form. `/memory` repurposed as Session History (lists `session:*` with Practice/Cheatsheet/Debrief actions; old `stories` key was dead — nothing wrote it). Cheatsheet gained Debrief CTA + shows saved debrief; Debrief gained post-save links to cheatsheet/history. Debrief data (`debrief:<id>`) now visible in History via "debriefed" badge. Shared `lib/sessions.ts` added.
- 2026-08-22 (Debrief UX, approved): Debrief rebuilt as a 3-act reflective studio (Reflect → Analyze → Improve) with a visible state signifier. LLM `review` task returns score/band/strengths/improvements/stories/improvedAnswers; `refine` task powers a per-answer lazy "Refine with AI" chat, scoped strictly to debrief (never mid-interview). Manual refinements persist via `refinements:<id>` so re-analyze never overwrites them. Memory extracted to `stories` key (per-session). Terminology unified: Session vs Story; /memory = Session History. design.md + plan.md updated.
- 2026-08-22 (Stories Library, approved): New route `/stories` added. Collated, searchable Stories Library with edit/delete/copy and backlinks to source session/debrief. /memory renamed to Session History and links to Stories Library. plan.md routes updated.
- 2026-08-23 (D1 schema restore, approved): D1 binding re-added to wrangler.toml and `schema.sql` created for interview_* tables. Prod schema can be applied via `npx wrangler d1 execute c9337b7b-c8f9-4e79-a59c-403807207bdd --remote --file schema.sql`. Note: app runtime remains browser-storage for sessions/stories; D1 is currently auth-only per design.
- 2026-08-23 (Auth hardening): `lib/auth.verifyPassword` now D1-only, no env fallback. Login requires D1 `interview_users` table and seeded users.
- 2026-08-23 (Jobs+Norman agreed, approved): Feedforward samples — `/prep` + `/memory` + `/stories` empty states now show sample session/story cards + `Try sample — 2 min` (creates `s_sample_*` with `SAMPLE_JD`); header humanized `Round 1 of 4` / `1 answered` (was `R1/4`/`Q3`), login adds `Show` toggle + forgiving `Forgot? Ask Hasit`, single primary enforced — `cheatsheet` only `PDF` is `btn-glow` (debrief→`btn-glass`), `prep/[id]` only `Save & Next` is `btn-glow` (`Finish`→`btn-glass`).
