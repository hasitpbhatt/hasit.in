/**
 * Search-engine directives for the TRX faucet.
 *
 * Google Search Console reports `/?r=<address>` and `/?address=<address>` as
 * "Alternate page with proper canonical tag". Those URLs are real (referral
 * links are shared all over the web) and every one of them is a distinct URL,
 * so the report never empties while they stay indexable-but-alternate.
 *
 * The root page declares itself canonical. Marking the parameterised variants
 * `noindex` makes crawlers drop them instead of filing them as alternates.
 * `follow` is deliberate: the variant still has to pass link equity through to
 * the pages it links to, and the page itself must stay fully functional —
 * referral attribution happens server-side, not in the crawler.
 */

/** Robots directive for the claim page, given its query string. */
export function trxClaimRobotsTag(search: string): string | null {
  return search ? 'noindex, follow' : null;
}

/** Admin pages are never content: keep them out of the index entirely. */
export const TRX_ADMIN_ROBOTS_TAG = 'noindex, nofollow';

/**
 * Canonical URL for a `/p/:slug` page.
 *
 * Always the clean path, so `?r=...` and other parameters collapse onto it.
 */
export function trxPageCanonical(origin: string, slug: string): string {
  return `${origin.replace(/\/$/, '')}/p/${encodeURIComponent(slug)}`;
}
