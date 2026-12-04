# interview.hasit.in — Design Spec (Locked)

Committee: Cooper (personas/journey), Zhuo (trust/first-run), Norman (affordances/error recovery), Spool (friction/magic moment), Au (visual language/calm).

## Personas
"The Practicing Candidate" — walks in warm not scripted, remembers own stories, knows gaps. Fears rambling/blanking. Anti-goal: AI slop, gamification. Emotional arc: Anxious → Relieved → Self-conscious → Focused → Honest → Confident.

## Journey Stages & Interventions
| Stage | Screen | Emotion Target | Design Intervention |
|---|---|---|---|
| Return | / | Neutral | Single CTA, continue-prep |
| Enter | /login | Wary→safe | Two quiet fields, zero marketing |
| Intake | /prep | Relieved | One paste-friendly textarea, pre-emptive CORS warning |
| Unlock | Start Interview click | Anticipation | Full-width accent button; this click unlocks audio |
| Practice | /prep/[id] | Self-conscious→focused | Serif question owns screen; answer box ALWAYS open; live editable transcript |
| Feedback | under answer | Honest | One line: `1:42 · 87 words · 💡 add a number?` No scores/shame |
| Memory | /memory | Curious | Session History cards; link to Stories Library |
| Cheatsheet | /cheatsheet/[id] | Confident (magic moment) | A4 preview first; Download PDF / Copy MD / Print / Read-aloud |
| Debrief | /debrief/[id] | Reflective | 3-act studio: Reflect → Analyze → Improve. Stories captured are persisted to Stories Library. |
| Stories | /stories | Curious/Confident | Collated, searchable library of STAR stories. Edit/delete/copy. Backlinks to source session/debrief. |

Spool target: JD pasted → cheatsheet PDF in <6 minutes including 8-Q practice.

## Design Principles
1. Text is ground truth. Voice is garnish. Spoken words appear editable ≤200ms; transcript never collapses.
2. One question owns the screen. No peeking ahead.
3. Never dead-end. Mic denied / TTS blocked / fetch failed → inline typed path forward, same screen.
4. Calm studio, not arcade. No confetti/streaks/scoreboards.
5. Privacy is felt: no names/avatars/email anywhere in chrome. "local session · synced" line does trust work.

## Visual Tokens (Apple pass, 2026-08-22)
| Token | Value |
|---|---|
| Background | #F5F5F7 (apple.com gray) |
| Ink / secondary | #1D1D1F / #6E6E73 |
| Accent | #0071E3 Apple blue (CTAs, live pulse) |
| Status amber/red | #B25000 / #E30000 |
| Type | SF-style sans everywhere (-apple-system stack); large-title 40/700/-0.02em; question 26–34px semibold; body 17px |
| Buttons | Pill (980px radius): accent fill / secondary #E8E8ED / plain text; press scale .97 |
| Surfaces | Cards 18px radius, shadow 0 4px 24px rgba(0,0,0,.06), no borders; frosted sticky bars (blur 20px + saturate 180%) |
| Inputs | White field, hairline #D2D2D7, focus glow rgba(0,113,227,.15) |
| Controls | SVG line icons (Icons.tsx) — zero emoji in UI chrome; rounds = iOS segmented control |
| Motion | rise 450ms cubic-bezier(.25,.1,.25,1); waveform thin bars; breathing dot |

Note: earlier warm-paper/green tokens and serif question type are superseded by this pass.

## Practice Room Layout (/prep/[id])
Sticky header: `Q x/10 · progress bar · count-up timer · 🔊 ⏸ 🎤 ✎`
Main: serif question + waveform/breathing-dot states; ALWAYS-open editable textarea labeled "Your answer"; one-line metric feedback; [Save & Next] [Skip].
Error paths inline same screen: mic blocked banner w/ retry; TTS blocked → question displays; both fail → identical flow text-only.

## Debrief Layout (/debrief/[id])
Three-act studio with a visible state signifier: Reflect → Analyze → Improve.
- **Reflect:** 3 journaling prompts (what was asked / stumped / change) + hardest-round select. After save, collapses to a summary card with "Edit" — never lost.
- **Analyze:** score card (band color-coded, calm — no confetti), Strengths, What to improve.
- **Improve:** "Stories captured" cards (STAR + tags) with count + link to Session History. "Improved answers" cards, each with a lazy **Refine with AI ▸** disclosure — answer stays read-only until expanded; chat refines in place and persists per-question via `refinements:<id>`, so re-analyze never overwrites a manual refinement.
- Terminology: a completed practice = **Session**; an extracted experience = **Story**. /memory is titled **Session History**; /stories is the Stories Library. Stories are a first-class object, editable and searchable.

## Microcopy Tone
Coach not app. "Save & Analyze" not "Submit". "Refine with AI" not "Chatbot". Numbers over adjectives. No emoji praise.

## Microcopy Tone
Coach not app. "Save & Next" not "Submit". "Mic blocked — typing works perfectly" not "Error". Numbers over adjectives. No emoji praise.

## Locked Decisions
- Accent deep green #2F6B4F
- Serif questions, sans UI
- Feedback = metrics-only line (+ gentle hint), no 👍👎 in v1
