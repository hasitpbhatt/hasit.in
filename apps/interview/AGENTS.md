# AGENTS.md — interview.hasit.in

## Project Ethos
Candidate prep OS with Google-only sign-in.
Goal: type + read, browser STT/TTS, adaptive Q&A, memory, printable cheatsheet.
Host: `interview.hasit.in`, mounted in the unified Worker (no Pages origin).

## Hard Constraints
- Dev-first testing. No production push without explicit ask.
- Zero commits or PRs without asking. No auto-commit, no auto-push.
- Auth: "Continue with Google" through `auth.hasit.in` (any verified Google
  account). The Worker mints an ES256 JWT in an httpOnly `interview_session`
  cookie. `/api/llm` and `/api/jd/fetch` are session-gated. There is no password
  form and no email allowlist.
- Storage: sessions, stories, cheatsheets and debriefs stay in the browser
  (localStorage) so they survive the same-origin cutover. No server-side
  profile or transcript table is required.
- Data isolation: each user's data lives only in their own browser. Nothing is
  shared server-side.

## Non-Goals
No public portfolio, no job board, no payments, no video, no analytics.
Google sign-in is open to any verified account; the AI gateway enforces the
token/credit budget.

## LLM
All model work goes through the in-process `ai.hasit.in/v1` gateway using the
`AI_KEY_INTERVIEW` `fl_…` token and the pool alias in `AI_APP_MODEL`. There is
no provider key in this app and no vendor-specific client.
Prompts never receive, log, or echo environment values.

## UX Rules
- Type & Read always available. The chat view stays open even if voice works.
- Voice is additive: auto-play after the Start unlock, always show the
  textarea, transcript, replay/mute/pause controls.
- No voice failure hides the chat. Typing always works.
- Usernames are private: never show the signed-in email or derived username in the UI.

## Tech Stack
Vite + React + react-router-dom + Tailwind + TS.
Worker API in `src/apps/interview/`; static shell in `apps/interview/`.
Browser: Web Speech API, localStorage.
PDF: the browser print dialog (print stylesheet), no PDF library.

## Auth
Google-only. `auth.hasit.in` verifies the address; the Worker derives a stable
username from the email local part and issues the session cookie. Any verified
Google account is accepted — the AI gateway enforces the token/credit budget.
There is no password store and no allowlist.

## Routes
`/login`, `/prep`, `/prep/:id`, `/memory`, `/stories`, `/cheatsheet/:id`,
`/debrief/:id`

## Change Control
Any scope change → update `plan.md` + get explicit approval. No silent deviation.
