export const VALID_APPS = ['freellm', 'fitness', 'blog', 'trx', 'quizify', 'study', 'interview'] as const;

export type ValidApp = typeof VALID_APPS[number];

const AI_ORIGIN = 'https://ai.hasit.in';
const FREELLM_ORIGIN = 'https://freellm.hasit.in';
const STUDY_ORIGIN = 'https://study.hasit.in';
const AI_LOGIN_URL = `${AI_ORIGIN}/login`;

const APP_ORIGINS: Record<ValidApp, readonly string[]> = {
  freellm: [AI_ORIGIN, FREELLM_ORIGIN],
  fitness: ['https://fitness.hasit.in'],
  blog: ['https://blog.hasit.in'],
  trx: ['https://trx.hasit.in', 'https://trx2.hasit.in'],
  quizify: ['https://quizify.hasit.in'],
  study: [STUDY_ORIGIN],
  interview: ['https://interview.hasit.in'],
};

export function isValidApp(app: string): app is ValidApp {
  return (VALID_APPS as readonly string[]).includes(app);
}

/** Browser auth requests may use only the origin belonging to their app. */
export function isAppOrigin(origin: string | undefined, app: string): boolean {
  if (!isValidApp(app)) return false;
  if (!origin) return true;
  return APP_ORIGINS[app].includes(origin);
}

export const ALLOWED_ORIGINS = new Set([
  'https://hasit.in',
  'https://www.hasit.in',
  'https://auth.hasit.in',
  AI_ORIGIN,
  STUDY_ORIGIN,
  'https://trx2.hasit.in',
  ...VALID_APPS.map((app) => `https://${app}.hasit.in`),
]);

/** Same-site path the user was trying to reach before a FreeLLM OAuth attempt. */
function freellmNextPath(returnUrl: string | undefined): string | null {
  if (!returnUrl) return null;
  try {
    const url = new URL(returnUrl);
    const nested = url.searchParams.get('next');
    if (nested && nested.startsWith('/') && !nested.startsWith('//')) return nested;
    if (url.pathname !== '/' && url.pathname !== '/login') {
      return `${url.pathname}${url.search}`;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Where to send a failed Google callback. Hasit AI failures return to its
 * login route with the attempted path as `next`; other apps keep their
 * existing landing pages.
 */
export function oauthFailureUrl(app: ValidApp, error: string, returnUrl?: string): string {
  const message = error || 'auth_failed';
  if (app === 'freellm') {
    const url = new URL(AI_LOGIN_URL);
    url.searchParams.set('error', message);
    const next = freellmNextPath(returnUrl);
    if (next) url.searchParams.set('next', next);
    return url.toString();
  }
  const url = new URL(app === 'quizify' ? 'https://quizify.hasit.in/' : 'https://hasit.in/');
  url.searchParams.set('error', message);
  return url.toString();
}

export function trustedReturnUrl(value: string | undefined, app: ValidApp): string {
  const isFreeLlm = app === 'freellm';
  const fallback = isFreeLlm ? AI_LOGIN_URL : `https://${app}.hasit.in`;
  if (!value) return fallback;

  try {
    const appOrigin = isFreeLlm ? AI_ORIGIN : `https://${app}.hasit.in`;
    const url = value.startsWith('/') && !value.startsWith('//')
      ? new URL(value, appOrigin)
      : new URL(value);
    if (url.protocol !== 'https:' || !ALLOWED_ORIGINS.has(url.origin)) return fallback;
    if (app === 'study' && url.origin !== appOrigin) return fallback;

    if (isFreeLlm) {
      if (url.origin !== AI_ORIGIN && url.origin !== FREELLM_ORIGIN) return fallback;
      if (url.origin === FREELLM_ORIGIN) url.hostname = 'ai.hasit.in';
      if (url.pathname !== '/login') {
        const loginUrl = new URL(AI_LOGIN_URL);
        const next = `${url.pathname}${url.search}`;
        if (next !== '/') loginUrl.searchParams.set('next', next);
        return loginUrl.toString();
      }
    }

    return url.toString();
  } catch {
    return fallback;
  }
}
