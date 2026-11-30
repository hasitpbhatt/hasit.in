export const VALID_APPS = ['ai', 'freellm', 'fitness', 'blog', 'trx', 'quizify'] as const;

export type ValidApp = typeof VALID_APPS[number];

const APP_ALIASES: Partial<Record<ValidApp, ValidApp>> = { ai: 'freellm' };

export function canonicalApp(app: ValidApp): ValidApp {
  return APP_ALIASES[app] ?? app;
}

export function isValidApp(app: string): app is ValidApp {
  return (VALID_APPS as readonly string[]).includes(app);
}

function appOrigin(app: ValidApp): string {
  return `https://${app}.hasit.in`;
}

const AI_LOGIN_URL = `${appOrigin('ai')}/login`;

export const ALLOWED_ORIGINS = new Set([
  'https://hasit.in',
  'https://www.hasit.in',
  'https://auth.hasit.in',
  'https://trx2.hasit.in',
  ...VALID_APPS.map((app) => appOrigin(app)),
]);

export function trustedReturnUrl(value: string | undefined, app: ValidApp): string {
  const fallback = canonicalApp(app) === 'freellm' ? AI_LOGIN_URL : `${appOrigin(app)}/login`;
  if (!value) return fallback;

  const appBase = canonicalApp(app) === 'freellm' ? appOrigin('ai') : appOrigin(app);
  try {
    const url = value.startsWith('/') && !value.startsWith('//')
      ? new URL(value, appBase)
      : new URL(value);
    if (url.protocol !== 'https:' || !ALLOWED_ORIGINS.has(url.origin)) return fallback;
    if (canonicalApp(app) === 'freellm' && url.origin === appBase && url.pathname !== '/login') {
      const next = `${url.pathname}${url.search}`;
      const loginUrl = new URL(AI_LOGIN_URL);
      loginUrl.searchParams.set('next', next);
      return loginUrl.toString();
    }
    return url.toString();
  } catch {
    return fallback;
  }
}
