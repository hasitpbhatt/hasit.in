/*
 * hasit.in — shared theme runtime.
 *
 * Kept dependency-free and tiny because every app loads it. The anti-flicker
 * bootstrap is NOT here: each document inlines it in <head> (generated from
 * src/lib/theme.ts by scripts/gen-theme-head.js) so the correct theme is on
 * <html> before first paint. This file only handles clicks and OS-following.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'theme';
  var root = document.documentElement;

  function stored() {
    try {
      var v = localStorage.getItem(STORAGE_KEY);
      return v === 'dark' || v === 'light' ? v : null;
    } catch (e) {
      return null;
    }
  }

  function systemTheme() {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }

  function current() {
    if (root.classList.contains('dark-theme')) return 'dark';
    if (root.classList.contains('light-theme')) return 'light';
    return systemTheme();
  }

  function apply(theme, persist) {
    root.classList.toggle('dark-theme', theme === 'dark');
    root.classList.toggle('light-theme', theme === 'light');
    root.style.colorScheme = theme;
    // `data-theme` is what Quizify's notebook stylesheets key off; keep it in
    // step here so no app needs a MutationObserver to mirror the class.
    root.setAttribute('data-theme', theme);

    if (persist) {
      try {
        localStorage.setItem(STORAGE_KEY, theme);
      } catch (e) {
        /* private mode — the class still applies for this page view */
      }
    }

    root.dispatchEvent(
      new CustomEvent('hasit:themechange', { detail: { theme: theme }, bubbles: true })
    );
  }

  function toggle() {
    apply(current() === 'dark' ? 'light' : 'dark', true);
  }

  /*
   * Keep the browser UI (address bar, status bar) matching the page.
   *
   * The documents ship two `theme-color` metas scoped by media query, which
   * follows the OS but not an explicit choice: a visitor on a light OS who
   * picks dark got a light status bar around a dark page. The event already
   * existed with no listeners; this is the one that needed it.
   */
  var THEME_COLORS = { light: '#FBFAF7', dark: '#14130F' };

  function syncThemeColor(theme) {
    var color = THEME_COLORS[theme] || THEME_COLORS.light;
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    // Keep one meta and drop the media-scoped siblings: with an explicit
    // choice made, the media queries are what would override it.
    for (var i = 0; i < metas.length; i++) {
      if (i === 0) {
        metas[i].removeAttribute('media');
        metas[i].setAttribute('content', color);
      } else if (metas[i].parentNode) {
        metas[i].parentNode.removeChild(metas[i]);
      }
    }
  }

  function init() {
    // One delegated listener instead of binding each button. React (and any
    // other client renderer) mounts its own toggles after this script runs, and
    // a per-button pass would race with a component that also handles the click
    // — the two handlers would cancel each other out. Delegation covers buttons
    // that appear at any time and guarantees exactly one handler.
    document.addEventListener('click', function (event) {
      var target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      if (!target.closest('[data-theme-toggle]')) return;
      event.preventDefault();
      toggle();
    });

    // Mirror the resolved theme onto the browser chrome, including the very
    // first paint (the bootstrap already resolved the theme by now).
    syncThemeColor(current());
    root.addEventListener('hasit:themechange', function (event) {
      syncThemeColor(event.detail.theme);
    });

    // Follow the OS only while the visitor has not chosen a theme themselves.
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () {
        if (!stored()) apply(systemTheme(), false);
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  }

  init();

  window.HasitTheme = { apply: apply, toggle: toggle, current: current };
})();
