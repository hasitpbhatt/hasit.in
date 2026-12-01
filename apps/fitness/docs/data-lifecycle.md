# Fitness Data Lifecycle

This note describes behavior implemented in this repository. It is not a public privacy notice or legal-compliance claim.

## Data Stored

Fitness stores member-owned records in shared D1 tables:

- Activity logs, goals, streaks, check-ins, badges
- Profile settings, confirmed timezone, onboarding answers, macro/staple targets
- Habits, measurements, food logs, meal-plan data
- Entitlement, notification, reward, and privacy-safe analytics records
- Encrypted member FreeLLM token material required for AI calls

Raw coach transcripts remain in the browser and are not stored by Fitness. Meal photos are accepted for an upstream request but are not persisted by Fitness. Analytics excludes photos, meal descriptions, and chat content.

## Member Controls

- `GET /api/fitness/data/export` exports Fitness-owned records as JSON and excludes shared FreeLLM identity and credential fields.
- `POST /api/fitness/data/delete` requires the exact confirmation phrase `DELETE MY FITNESS DATA`, deletes Fitness-owned records, and invalidates the Fitness session.
- Fitness deletion does not delete shared `freellm_users` identity, OAuth records, FreeLLM credentials, referrals, or external-provider data.
- Leaderboard participation is opt-in. Opted-in members expose username, optional profile image, and current-week workout minutes to signed-in members.
- Members can edit or forget learned food preferences through the preferences controls.

## Retention

No scheduled Fitness purge job exists. Records remain until member deletion or operational database deletion. Database backups, logs, OAuth provider records, and AI-provider records follow separate retention policies and are outside these routes.

OAuth rate-limit buckets are HMAC-derived rather than raw IP addresses. Old buckets are removed during rate-limit checks; no independent cleanup schedule exists.

## AI and Third Parties

AI requests route through `https://freellm.hasit.in/v1` using each member's own token and credits. Fitness sends bounded prompts and meal inputs required for the requested feature. `FITNESS_DATA_KEY` encrypts stored token material; `GOOGLE_CLIENT_SECRET` is fallback when that secret is absent.

Fitness does not claim control over FreeLLM upstream retention, billing records, model-provider logs, Google OAuth records, Cloudflare logs, or backups. Those terms require separate verification with service owners before publication as a privacy promise.

## Business Model Boundary

The current product direction is ad-supported and reward-funded, with no cash payments. Reward tokens are non-transferable, have no cash value, and redeem only for app access. Ad network choice, consent management, SDK data flows, and legal review remain open items. Do not describe contextual ads or reward flows as fully implemented unless code and policy support that claim.

## Open Decisions

- Verify Cloudflare, FreeLLM, model-provider, OAuth, logging, and backup retention periods.
- Publish user-facing privacy notice only after those terms are verified.
- Decide whether deletion should remove shared FreeLLM identity and referral records; current behavior preserves them.
- Configure reward expiry/retention job if reward issuance becomes production-active.
- Configure Web Push VAPID keys if push notifications become production-active.
- Expand automated browser and accessibility coverage beyond current critical screens.
- Validate AI nutrition estimates with qualified domain experts.
