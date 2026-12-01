# Business Model — Ad-Supported + Reward-Funded

Status: living direction. This document records product intent, not a claim that every revenue feature is currently deployed.

## Model

- No cash checkout or payment integration exists in Fitness.
- Intended revenue: contextual advertising.
- Intended engagement funding: members earn non-transferable reward tokens from eligible ads or in-app tasks and redeem them for app access such as AI support days or extra scans.
- Fitness entitlements and reward ledger are the enforcement boundary for access and accounting.

## Guardrails

- Tokens have no cash value, no transfer, no exchange, and no cash-out.
- Reward redemption only grants defined Fitness access; it must not represent wages or remuneration for labor.
- Daily earn caps and throttling belong in `fitness_reward_config`.
- Health data must not be sold, shared, or used for personalized ad targeting without explicit consent and verified policy.
- Ad SDK data flows require privacy-notice disclosure and separate review.

## Existing Cost Controls

- AI access is tier-gated.
- Meal estimates and coach replies have per-member local-day quotas.
- FreeLLM calls use each member's own token and credits; Fitness has no shared AI service key.
- Analytics records coarse request outcome, latency, quota, and cost metadata without photos, meal descriptions, or chat text.
- Scan input and model output are size/count bounded.

## Current Boundary

The codebase contains entitlement and reward-ledger primitives, but contextual ad delivery, consent management, production reward earning, and reward expiry are not documented as complete features. Treat them as planned until route and UI behavior exists and policy is approved.

## Open Items

- Choose ad network and consent-management platform.
- Define contextual versus personalized ad behavior.
- Add privacy notice language after SDK data sinks and retention are verified.
- Implement and test reward earn events, caps, redemption, replay protection, and expiry if product launches the flow.
- Add scheduler or equivalent retention process for expired rewards if needed.
- Obtain legal review for India and other target markets.
- Keep unit economics tied to real FreeLLM usage, quota, entitlement, and reward data.
