/**
 * Resolve the public faucet host from an incoming request.
 *
 * Deriving the host from each request keeps referral and share links on the
 * canonical faucet host while the temporary `trx2` host redirects to `trx`.
 */

/** Hosts the faucet may legitimately be served from. */
const TRX_HOSTS = new Set(['trx.hasit.in', 'trx2.hasit.in']);

/** Used when a request arrives without a usable Host header. */
export const DEFAULT_TRX_HOST = 'trx.hasit.in';

/**
 * Canonical faucet origin used by pages outside the faucet host, such as the
 * portfolio and marketing copy.
 */
export const TRX_PUBLIC_ORIGIN = `https://${DEFAULT_TRX_HOST}`;

/** Resolve the public faucet host from the request, rejecting unknown hosts. */
export function resolveTrxHost(request: Request): string {
  const raw = request.headers.get('Host') || request.headers.get('X-Hasit-Host') || '';
  const hostname = raw.split(':')[0].trim().toLowerCase();
  return TRX_HOSTS.has(hostname) ? hostname : DEFAULT_TRX_HOST;
}

/** Absolute origin of the faucet as seen by this request. */
export function resolveTrxOrigin(request: Request): string {
  return `https://${resolveTrxHost(request)}`;
}
