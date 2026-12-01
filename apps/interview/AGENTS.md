# AGENTS.md — interview.hasit.in

## Project Ethos
Private Candidate OS for 2 users: hasit / monika.
Goal: Type + Read + Browser STT/TTS, adaptive Q&A, memory, PDF cheatsheet.
Domain: interview.hasit.in on Cloudflare Pages + D1 c9337b7b-c8f9-4e79-a59c-403807207bdd

## Hard Constraints
- Dev-first testing. All changes in dev branch / local preview. No production push without explicit ask.
- Zero commits or PRs without asking. No auto-commit, no auto-push.
- Auth: D1-backed (interview_users) with bcrypt passwords for hasit/monika, httpOnly session cookie. LLM/JD fetch routes gated server-side — protects MISTRAL_API_KEY from drain.
- Storage: D1 is auth-only. Sessions/stories/cheatsheets remain browser memory (localStorage / IndexedDB) per plan.md:10 — no R2, no shared server data.
- Data isolation: each user's data lives only in their own browser. Nothing shared server-side (except auth).
- Plan mode first. No file edits, commits, PRs without explicit user approval.

## Non-Goals
No Google OAuth, no public portfolio, no job board, no payments, no video, no analytics.

## LLM (approved 2026-08-22)
Mistral only (`mistral-small-latest` default). Key = MISTRAL_API_KEY in .env.local / .dev.vars (reused from finance-hasit-in). Calls only from server-side route handlers / Pages Functions — key never ships to browser. Every LLM path must have a local fallback (never dead-end).
- Strict: LLM must never read, log, or receive any environment keys. No env vars may be interpolated into prompts, logs, or responses. API keys are used only for the HTTP client to Mistral, never exposed to model context.

## UX Rules
- Type & Read always available. Chat view open by default, even if voice works. STT/TTS is additive, not replacement.
- Voice UX: Auto-play default after Start Interview unlock. Always show text field, transcript, replay/mute/pause controls.
- No voice failure = no chat hide. Keep chat view open.
- User identity is private. Do not display usernames `hasit`/`monika` in UI. Data isolation enforced server-side only, session is implicit after login.

## Tech Stack
Next.js 15 App Router static + Tailwind + TS
Cloudflare Workers via OpenNext + D1
Browser: Web Speech API, localStorage/IndexedDB
PDF: jsPDF + html2canvas

## Auth
2 static users: hasit / monika. D1 + bcrypt passwords (12-char random, hashed), httpOnly session cookie via POST /api/auth/login. LLM routes require session. Prod and local are same: same D1 `c9337b7b…`, same `AUTH_SECRET`, same hashes (not committed, placeholder in `scripts/init-d1.sql`/`lib/auth.ts`; real hashes in `.env.local`/`.dev.vars` + D1).

## Routes P0
/login, /prep, /prep/[id], /memory, /stories, /cheatsheet/[id], /debrief/[id]

## Change Control
Any scope change → update plan.md + get explicit approval. No silent deviation.
