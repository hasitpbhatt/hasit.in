import type { Theme } from '@/shared/types';

/**
 * Quizify theme adapter.
 *
 * The app renders from `data-theme` attributes, while the rest of hasit.in uses
 * the shared `/theme.js` runtime (localStorage key `theme`, `dark-theme` /
 * `light-theme` classes). Keep both in step so one choice carries across apps.
 */
const THEME_KEY = 'theme';

export function getPreferredTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    /* private mode */
  }
  return 'auto';
}

export function setThemeOnDocument(theme: Theme) {
  const root = document.documentElement;
  const resolved =
    theme === 'auto'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : theme;

  root.classList.toggle('dark-theme', resolved === 'dark');
  root.classList.toggle('light-theme', resolved === 'light');
  root.style.colorScheme = resolved;
  root.setAttribute('data-theme', resolved);
}
