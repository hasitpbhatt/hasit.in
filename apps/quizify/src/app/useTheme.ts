import { useEffect } from 'react';
import { getPreferredTheme, setThemeOnDocument } from './theme';

/**
 * Keep Quizify's `data-theme` in sync with the shared theme runtime.
 *
 * `/theme.js` toggles the `dark-theme` / `light-theme` classes when the shared
 * toggle is clicked. `data-theme` is still what Quizify's notebook stylesheet
 * reads, so mirror class changes onto the attribute.
 */
export function useTheme() {
  useEffect(() => {
    setThemeOnDocument(getPreferredTheme());

    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      const resolved = root.classList.contains('dark-theme') ? 'dark' : 'light';
      root.setAttribute('data-theme', resolved);
    });
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });

    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => {
      if (getPreferredTheme() === 'auto') setThemeOnDocument('auto');
    };
    mq.addEventListener('change', handler);
    return () => {
      observer.disconnect();
      mq.removeEventListener('change', handler);
    };
  }, []);
}
