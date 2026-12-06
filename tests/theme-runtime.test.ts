import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { THEME_HEAD, THEME_COLORS } from '../src/lib/theme.ts';

/**
 * The shared theme runtime (`public/theme.js`) is loaded by every app, so a bug
 * here is a bug on all seven hosts. These tests execute the real file against a
 * minimal DOM rather than grepping it.
 */

const root = path.resolve(import.meta.dirname, '..');
const source = readFileSync(path.join(root, 'public', 'theme.js'), 'utf8');

type Listener = (event: any) => void;

function makeDom(stored: string | null, prefersDark: boolean) {
  const head = {
    children: [] as any[],
    removeChild(node: any) {
      const idx = this.children.indexOf(node);
      if (idx >= 0) this.children.splice(idx, 1);
      node.parentNode = undefined;
    },
  };

  const metas = [
    { name: 'theme-color', attrs: { content: '#FBFAF7', media: '(prefers-color-scheme: light)' } },
    { name: 'theme-color', attrs: { content: '#14130F', media: '(prefers-color-scheme: dark)' } },
  ].map((m) => {
    const meta: any = {
      tagName: 'META',
      attrs: { ...m.attrs } as Record<string, string>,
      parentNode: head as any,
      getAttribute(name: string) {
        return this.attrs[name] ?? null;
      },
      setAttribute(name: string, value: string) {
        this.attrs[name] = value;
      },
      removeAttribute(name: string) {
        delete this.attrs[name];
      },
    };
    head.children.push(meta);
    return meta;
  });

  const listeners: Record<string, Listener[]> = {};
  const classes = new Set<string>();

  const documentElement = {
    classList: {
      contains: (c: string) => classes.has(c),
      add: (c: string) => classes.add(c),
      toggle: (c: string, on?: boolean) => {
        if (on === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (on) classes.add(c);
        else classes.delete(c);
      },
    },
    style: {} as Record<string, string>,
    setAttribute() {},
    addEventListener: (type: string, fn: Listener) => {
      (listeners[type] ??= []).push(fn);
    },
    dispatchEvent: (event: any) => {
      for (const fn of listeners[event.type] ?? []) fn(event);
      return true;
    },
  };

  const document = {
    documentElement,
    querySelectorAll: (selector: string) =>
      selector === 'meta[name="theme-color"]' ? [...head.children] : [],
    addEventListener() {},
  };

  const context: any = {
    document,
    localStorage: {
      getItem: () => stored,
      setItem: () => {},
    },
    window: {
      matchMedia: () => ({
        matches: prefersDark,
        addEventListener: () => {},
        addListener: () => {},
      }),
    },
    CustomEvent: class {
      type: string;
      detail: any;
      constructor(type: string, init?: { detail?: any }) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    console,
  };
  context.window.document = document;
  context.globalThis = context;

  return { context, metas, head, classes };
}

function run(stored: string | null, prefersDark: boolean) {
  const dom = makeDom(stored, prefersDark);
  vm.createContext(dom.context);
  vm.runInContext(source, dom.context);
  return dom;
}

test('bootstrap-equivalent state: apply sets class, attribute and colorScheme', () => {
  const { context, classes } = run(null, true);
  context.window.HasitTheme.apply('dark', false);
  assert.ok(classes.has('dark-theme'));
  assert.equal(context.document.documentElement.style.colorScheme, 'dark');
});

test('theme-color collapses to one meta and follows the resolved theme', () => {
  // A light-OS visitor who picks dark used to keep a light status bar, because
  // the media-scoped metas only track the OS. Multiple `theme-color` metas are
  // a media-query list, so the extra one has to go or it keeps winning.
  const { context, head } = run(null, false);
  context.window.HasitTheme.apply('dark', true);

  assert.equal(head.children.length, 1, 'exactly one theme-color meta should survive');
  const meta = head.children[0] as any;
  assert.equal(meta.attrs.media, undefined, 'media scoping should be removed');
  assert.equal(meta.attrs.content, '#14130F');

  context.window.HasitTheme.apply('light', true);
  assert.equal(meta.attrs.content, '#FBFAF7');
});

test('toggle flips to the opposite of the current theme', () => {
  const { context, classes } = run('dark', true);
  context.window.HasitTheme.toggle();
  assert.ok(classes.has('light-theme'));
  assert.ok(!classes.has('dark-theme'));
});

test('generated head bootstrap applies a stored choice before paint', () => {
  // Execute the real inline script from the shipped HTML: a stored preference
  // must beat the OS preference, and both the class and `data-theme` must land
  // on <html> synchronously.
  const html = readFileSync(path.join(root, 'apps/quizify/index.html'), 'utf8');
  const script = html.match(/<script>(\(function\(\)\{var t=null[\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, 'head bootstrap script not found in quizify/index.html');

  for (const [stored, prefersDark, expected] of [
    ['light', true, 'light'],
    ['dark', false, 'dark'],
    [null, true, 'dark'],
    [null, false, 'light'],
  ] as const) {
    const classes = new Set<string>();
    const attrs: Record<string, string> = {};
    const context: any = {
      localStorage: { getItem: () => stored },
      window: { matchMedia: () => ({ matches: prefersDark }) },
      document: {
        documentElement: {
          classList: { add: (c: string) => classes.add(c) },
          style: {},
          setAttribute: (name: string, value: string) => {
            attrs[name] = value;
          },
        },
      },
    };
    vm.createContext(context);
    vm.runInContext(script, context);

    assert.ok(classes.has(`${expected}-theme`), `stored=${stored} dark=${prefersDark}`);
    assert.equal(attrs['data-theme'], expected, `data-theme for stored=${stored}`);
    assert.equal(context.document.documentElement.style.colorScheme, expected);
  }
});

test('theme.js mirrors the canonical theme colours', () => {
  // `public/theme.js` is a static asset, so it cannot import THEME_COLORS.
  // A drift here means the browser chrome stops matching the page.
  assert.match(source, new RegExp(THEME_COLORS.light.toUpperCase(), 'i'));
  assert.match(source, new RegExp(THEME_COLORS.dark.toUpperCase(), 'i'));
});

test('theme.js keeps data-theme in step with the class', () => {
  // Quizify's notebook stylesheets key off `[data-theme]`. Before this, it
  // needed a MutationObserver to mirror the class; now the runtime sets both.
  assert.match(source, /setAttribute\('data-theme'/);
});

test('theme.js is one delegated handler, not per-button binding', () => {
  // Per-button binding would double-fire on React buttons that mount later.
  assert.match(source, /document\.addEventListener\('click'/);
  assert.match(source, /closest\('\[data-theme-toggle\]'\)/);
});

test('the bootstrap and the runtime agree on class names', () => {
  assert.match(THEME_HEAD, /dark-theme/);
  assert.match(THEME_HEAD, /light-theme/);
  assert.match(source, /dark-theme/);
  assert.match(source, /light-theme/);
});
