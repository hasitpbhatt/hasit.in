/**
 * Hostname -> app routing.
 *
 * Pure on purpose: no Worker globals, no I/O. The router is the one piece of
 * logic that decides which app owns a request, so it is the seam we test.
 */

export type AppKey =
  | ''
  | 'trx'
  | 'ai'
  | 'fitness'
  | 'quizify'
  | 'interview'
  | 'auth';

/** Subdomains that map to an app key. Everything else falls back to portfolio. */
const SUBDOMAIN_APPS: Record<string, AppKey> = {
  trx: 'trx',
  trx2: 'trx',
  ai: 'ai',
  freellm: 'ai',
  fitness: 'fitness',
  quiz: 'quizify',
  quizify: 'quizify',
  interview: 'interview',
  auth: 'auth',
};

const EXTERNAL_HOST_APPS: Record<string, AppKey> = {};

const ROOT_DOMAIN = 'hasit.in';

export const AI_CANONICAL_HOST = 'ai.hasit.in';
export const AI_LEGACY_HOST = 'freellm.hasit.in';
export const TRX_CANONICAL_HOST = 'trx.hasit.in';
export const TRX_LEGACY_HOST = 'trx2.hasit.in';
export const QUIZ_CANONICAL_HOST = 'quizify.hasit.in';
export const QUIZ_LEGACY_HOST = 'quiz.hasit.in';
export const VALIDATOR_HOST = 'validate-llm.hasit.in';

/**
 * Canonicalise the legacy AI host in production. `308` preserves method and
 * body, so API clients keep working after the rename. Development keeps the
 * legacy host bound so local smoke tests can address it directly.
 */
export function legacyAiHostRedirect(
  url: URL,
  hostname: string,
  environment: string | undefined
): string | null {
  const h = hostname.toLowerCase().replace(/:\d+$/, '');
  if (environment === 'development' || h !== AI_LEGACY_HOST) return null;

  const target = new URL(url.toString());
  target.protocol = 'https:';
  target.host = AI_CANONICAL_HOST;
  return target.toString();
}

/**
 * Production sends the legacy AI hostname to the canonical Hasit AI host.
 * Local dev keeps the legacy host usable so existing dev flows and smoke
 * checks can exercise the mounted app without following a cross-origin 308.
 */
export function resolveAiRedirectHost(
  hostname: string,
  environment: string | undefined
): string | null {
  const h = hostname.toLowerCase().replace(/:\d+$/, '');
  if (h !== AI_LEGACY_HOST || environment === 'development') return null;
  return AI_CANONICAL_HOST;
}

/** Redirect the temporary TRX hostname to the canonical faucet host. */
export function legacyTrxHostRedirect(
  url: URL,
  hostname: string,
  environment: string | undefined
): string | null {
  const h = hostname.toLowerCase().replace(/:\d+$/, '');
  if (environment === 'development' || h !== TRX_LEGACY_HOST) return null;

  const target = new URL(url.toString());
  target.protocol = 'https:';
  target.host = TRX_CANONICAL_HOST;
  return target.toString();
}

/** Redirect the historical quiz hostname to Quizify in production. */
export function legacyQuizHostRedirect(
  url: URL,
  hostname: string,
  environment: string | undefined
): string | null {
  const h = hostname.toLowerCase().replace(/:\d+$/, '');
  if (environment === 'development' || h !== QUIZ_LEGACY_HOST) return null;

  const target = new URL(url.toString());
  target.protocol = 'https:';
  target.host = QUIZ_CANONICAL_HOST;
  return target.toString();
}

/**
 * The old validator hostname has no app of its own: every request goes to the
 * one public Validate page. The `/api/*` BYOK proxy was retired, so API callers
 * are redirected too (`308` preserves method and body). Applies in every
 * environment because there is no app left to exercise locally.
 */
export function legacyValidatorHostRedirect(url: URL, hostname: string): string | null {
  const h = hostname.toLowerCase().replace(/:\d+$/, '')
  if (h !== VALIDATOR_HOST) return null
  const target = new URL(url.toString())
  target.protocol = 'https:'
  target.host = AI_CANONICAL_HOST
  target.pathname = '/validate'
  return target.toString()
}

// Build output is staged under a private prefix. Clean browser URLs are
// rewritten to these paths by the Worker so /apps/... is never public.
const SPA_ASSET_ROOTS: Partial<Record<AppKey, string>> = {
  ai: '/_spa/ai/',
  fitness: '/_spa/fitness/',
  quizify: '/_spa/quizify/',
  interview: '/_spa/interview/',
};

export function getSpaAssetRoot(appKey: AppKey): string | null {
  return SPA_ASSET_ROOTS[appKey] ?? null;
}

function normalizePath(pathname: string): string {
  const clean = pathname.split('?')[0].replace(/\/+$/, '');
  return clean.startsWith('/') ? clean : `/${clean}`;
}

function isStaticAssetPath(pathname: string): boolean {
  return pathname.startsWith('/_next/')
    || pathname.startsWith('/assets/')
    || /\.[a-z0-9]+$/i.test(pathname);
}

/** Internal asset paths to try for a clean browser URL, in priority order. */
export function resolveSpaAssetPaths(appKey: AppKey, pathname: string): string[] {
  const root = getSpaAssetRoot(appKey);
  if (!root) return [];

  const path = normalizePath(pathname);
  if (isStaticAssetPath(path)) return [`${root}${path.slice(1)}`];

  return [`${root}index.html`];
}

/**
 * Client routes each SPA understands. Only known routes answer with the app
 * shell at HTTP 200; unknown paths still render the app's NotFound screen,
 * but keep a real HTTP 404 for crawlers and monitoring. Apps without an
 * explicit list preserve the existing permissive fallback.
 */
const SPA_CLIENT_ROUTES: Partial<Record<AppKey, { exact: readonly string[]; prefixes: readonly string[] }>> = {
  ai: {
    exact: [
      '/', '/providers', '/validate', '/trust', '/dashboard', '/chat', '/earn',
      '/models', '/developers', '/usage', '/keys', '/admin', '/register', '/login',
    ],
    prefixes: ['/r/'],
  },
};

export function isKnownSpaRoute(appKey: AppKey, pathname: string): boolean {
  const routes = SPA_CLIENT_ROUTES[appKey];
  if (!routes) return true;
  const path = normalizePath(pathname || '/');
  if (path === '' || path === '/') return routes.exact.includes('/');
  if (routes.exact.includes(path)) return true;
  return routes.prefixes.some((prefix) => path.startsWith(prefix) && path.length > prefix.length);
}

/** True for localhost / loopback hostnames. */
export function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/:\d+$/, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
}

/**
 * Checks if a hostname is a known subdomain of hasit.in
 * that should be routed to a specific app.
 */
export function isKnownSubdomain(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/:\d+$/, '');
  if (EXTERNAL_HOST_APPS[h]) return true;
  if (h.endsWith(`.${ROOT_DOMAIN}`)) {
    const sub = h.slice(0, -1 * (`.${ROOT_DOMAIN}`.length));
    return sub in SUBDOMAIN_APPS;
  }
  return false;
}

/**
 * Resolve a hostname to an app key.
 *
 * In production only real subdomains resolve; unknown hosts fall back to the
 * portfolio. On localhost we default to the TRX faucet so a single origin can
 * exercise the whole surface (plan.md Phase 4 endpoint table).
 *
 * However, if the Host header indicates a known subdomain (e.g., freellm.hasit.in),
 * we route to that app regardless of local vs production.
 */
export function resolveAppKey(hostname: string, local = isLocalHostname(hostname)): AppKey {
  const h = hostname.toLowerCase().replace(/:\d+$/, '');

  if (h === ROOT_DOMAIN || h === `www.${ROOT_DOMAIN}`) return '';
  if (EXTERNAL_HOST_APPS[h]) return EXTERNAL_HOST_APPS[h];

  if (h.endsWith(`.${ROOT_DOMAIN}`)) {
    const sub = h.slice(0, -1 * (`.${ROOT_DOMAIN}`.length));
    return SUBDOMAIN_APPS[sub] ?? '';
  }

  // For local development with explicit Host header pointing to a known subdomain,
  // route to that subdomain instead of defaulting to TRX
  if (local && isKnownSubdomain(hostname)) {
    const h2 = hostname.toLowerCase().replace(/:\d+$/, '');
    const sub = h2.slice(0, -1 * (`.${ROOT_DOMAIN}`.length));
    return SUBDOMAIN_APPS[sub] ?? 'trx';
  }

  if (local) return 'trx';

  return '';
}
